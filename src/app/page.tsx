"use client";

import { useState, type FormEvent } from "react";
import ReactMarkdown from "react-markdown";

type ChatMessage = {
  role: "user" | "assistant";
  content: string;
};

export default function Home() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const text = input.trim();
    if (!text || loading) return;

    const updatedMessages: ChatMessage[] = [
      ...messages,
      { role: "user", content: text },
    ];

    setMessages(updatedMessages);
    setInput("");
    setLoading(true);
    setError("");

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: updatedMessages }),
      });

      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error || `Request failed (${response.status}).`);
      }

      if (!response.body) {
        const reply = await response.text();
        setMessages([
          ...updatedMessages,
          { role: "assistant", content: reply },
        ]);
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let reply = "";
      let started = false;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        const chunk = decoder.decode(value, { stream: true });
        if (!chunk) continue;

        reply += chunk;
        started = true;
        setMessages([
          ...updatedMessages,
          { role: "assistant", content: reply },
        ]);
      }

      const trailing = decoder.decode();
      if (trailing) {
        reply += trailing;
        started = true;
      }

      if (!started || trailing) {
        setMessages([
          ...updatedMessages,
          { role: "assistant", content: reply },
        ]);
      }
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Something went wrong. Try again.",
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col p-4">
      <h1 className="mb-4 text-2xl font-bold">AI Chatbot</h1>

      <section
        aria-live="polite"
        className="mb-4 flex-1 space-y-4 overflow-y-auto rounded-lg border p-4"
      >
        {messages.length === 0 && (
          <p className="text-gray-500">Ask me anything to get started.</p>
        )}

        {messages.map((message, index) => (
          <article
            key={index}
            className={`rounded-lg p-3 ${
              message.role === "user"
                ? "ml-8 bg-blue-100 text-gray-900"
                : "mr-8 bg-gray-100 text-gray-900"
            }`}
          >
            <strong>{message.role === "user" ? "You" : "Assistant"}</strong>
            <div className="mt-1">
              <ReactMarkdown>{message.content}</ReactMarkdown>
            </div>
          </article>
        ))}

        {loading && messages[messages.length - 1]?.role !== "assistant" && (
          <p className="text-gray-500">Assistant is thinking…</p>
        )}
      </section>

      {error && (
        <p role="alert" className="mb-3 text-red-600">
          {error}
        </p>
      )}

      <form onSubmit={sendMessage} className="flex gap-2">
        <input
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder="Type your message…"
          aria-label="Your message"
          className="min-w-0 flex-1 rounded-lg border px-3 py-2"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="rounded-lg bg-blue-600 px-4 py-2 text-white disabled:opacity-50"
        >
          Send
        </button>
      </form>
    </main>
  );
}