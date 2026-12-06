import dns from "node:dns";
import { GoogleGenAI, ThinkingLevel } from "@google/genai";

dns.setDefaultResultOrder("ipv4first");

const FAST_MODELS = [
  "gemini-3.6-flash",
  "gemini-3.1-flash-lite",
  "gemini-3.5-flash-lite",
];

const SYSTEM_INSTRUCTION =
  "You are a helpful, friendly general-purpose assistant. Give clear, accurate answers.";

let cachedClient = null;
let cachedApiKey = null;

function getClient(apiKey) {
  if (!cachedClient || cachedApiKey !== apiKey) {
    cachedClient = new GoogleGenAI({ apiKey });
    cachedApiKey = apiKey;
  }
  return cachedClient;
}

function isRetryableStatus(status) {
  return status === 404 || status === 429 || status === 503;
}

function extractGeminiError(error) {
  const status =
    typeof error?.status === "number" && error.status >= 400 && error.status < 600
      ? error.status
      : 500;

  let message =
    error instanceof Error && error.message
      ? error.message
      : "Gemini request failed.";

  if (error?.cause && message === "fetch failed") {
    const causeDetail =
      error.cause?.code || error.cause?.message || String(error.cause);
    if (causeDetail) {
      message = `Network error reaching Gemini API (${causeDetail}).`;
    }
  }

  try {
    const parsed = JSON.parse(message);
    if (parsed?.error?.message) {
      message = parsed.error.message;
    }
  } catch {
    // Keep the raw error message when it is not JSON.
  }

  return { status, message };
}

async function openFastStream(ai, contents) {
  let lastError;

  for (const model of FAST_MODELS) {
    try {
      const stream = await ai.models.generateContentStream({
        model,
        contents,
        config: {
          systemInstruction: SYSTEM_INSTRUCTION,
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
        },
      });

      const iterator = stream[Symbol.asyncIterator]();
      const first = await iterator.next();
      return { iterator, first };
    } catch (error) {
      lastError = error;
      if (!isRetryableStatus(error?.status)) {
        throw error;
      }
      console.warn(`Model ${model} unavailable (${error?.status}), trying fallback.`);
    }
  }

  throw lastError;
}

export async function POST(request) {
  try {
    const apiKey = process.env.GEMINI_API_KEY?.trim();

    if (!apiKey) {
      return Response.json(
        { error: "GEMINI_API_KEY is missing from .env.local." },
        { status: 500 },
      );
    }

    const body = await request.json();
    const messages = body?.messages;

    if (
      !Array.isArray(messages) ||
      messages.length === 0 ||
      messages.some(
        (message) =>
          !message ||
          typeof message.content !== "string" ||
          !message.content.trim(),
      )
    ) {
      return Response.json(
        { error: "Messages must be a non-empty array of text messages." },
        { status: 400 },
      );
    }

    const ai = getClient(apiKey);

    const contents = messages.map((message) => ({
      role: message.role === "assistant" ? "model" : "user",
      parts: [{ text: message.content }],
    }));

    const { iterator, first } = await openFastStream(ai, contents);
    const encoder = new TextEncoder();

    const readable = new ReadableStream({
      async start(controller) {
        try {
          let current = first;
          while (!current.done) {
            const text = current.value?.text;
            if (text) {
              controller.enqueue(encoder.encode(text));
            }
            current = await iterator.next();
          }
          controller.close();
        } catch (streamError) {
          console.error("Gemini stream error:", streamError);
          controller.error(streamError);
        }
      },
      async cancel() {
        if (typeof iterator.return === "function") {
          await iterator.return();
        }
      },
    });

    return new Response(readable, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
      },
    });
  } catch (error) {
    console.error("Gemini API error:", error);

    const { status, message } = extractGeminiError(error);
    return Response.json({ error: message }, { status });
  }
}