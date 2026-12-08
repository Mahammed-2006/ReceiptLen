'use client';

import React, { useState } from 'react';
import { Send, Bot, User, Wrench, Loader2 } from 'lucide-react';

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  stepsUsed?: number;
  tools?: string[];
}

interface ChatPanelProps {
  workspaceId: string;
  onRefresh: () => Promise<void>;
}

const SUGGESTIONS = [
  'Who owes whom?',
  'Why was the hotel flagged?',
  'Split the Uber only between Asha and Ravi',
  'Why was Trader Joe\'s flagged?',
];

export function ChatPanel({ workspaceId, onRefresh }: ChatPanelProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: 'assistant',
      content:
        'Hi! I am the ReceiptLens Agent. Ask me to adjust splits, explain why a receipt was flagged, or summarize who owes whom.',
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);

  const sendMessage = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || loading) return;
    setMessages((prev) => [...prev, { role: 'user', content: trimmed }]);
    setInput('');
    setLoading(true);
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: trimmed }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Chat failed');
      }
      const tools = (data.traces || []).map(
        (t: { toolName: string }) => t.toolName
      );
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: data.reply,
          stepsUsed: data.stepsUsed,
          tools,
        },
      ]);
      await onRefresh();
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: `Error: ${err instanceof Error ? err.message : 'Request failed'}`,
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white shadow-sm flex flex-col h-[560px]">
      <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between">
        <div>
          <h2 className="font-semibold text-slate-900">Agent Chat (Max 8 Tool Steps)</h2>
          <p className="text-xs text-slate-500">
            All changes run through Zod-validated tools and are logged in agent_runs.
          </p>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-5 space-y-4">
        {messages.map((m, idx) => (
          <div
            key={idx}
            className={`flex gap-3 ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
          >
            {m.role === 'assistant' && (
              <div className="h-8 w-8 rounded-full bg-teal-100 text-teal-800 flex items-center justify-center shrink-0">
                <Bot className="h-4 w-4" />
              </div>
            )}
            <div
              className={`max-w-[80%] rounded-xl px-4 py-2.5 text-sm ${
                m.role === 'user'
                  ? 'bg-teal-700 text-white'
                  : 'bg-stone-100 text-stone-900'
              }`}
            >
              <p className="whitespace-pre-wrap">{m.content}</p>
              {m.tools && m.tools.length > 0 && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                  <Wrench className="h-3 w-3" />
                  <span>
                    {m.stepsUsed} step{m.stepsUsed === 1 ? '' : 's'}:{' '}
                    {m.tools.join(', ')}
                  </span>
                </div>
              )}
            </div>
            {m.role === 'user' && (
              <div className="h-8 w-8 rounded-full bg-slate-200 text-slate-700 flex items-center justify-center shrink-0">
                <User className="h-4 w-4" />
              </div>
            )}
          </div>
        ))}
        {loading && (
          <div className="flex items-center gap-2 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            Running agent tools...
          </div>
        )}
      </div>

      <div className="px-5 py-2 border-t border-slate-100 flex flex-wrap gap-2">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => sendMessage(s)}
            className="rounded-full bg-slate-100 hover:bg-slate-200 px-3 py-1 text-xs font-medium text-slate-700"
          >
            {s}
          </button>
        ))}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          sendMessage(input);
        }}
        className="p-4 border-t border-slate-200 flex gap-2"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask the agent (e.g. 'split the Uber only between Asha and Ravi')..."
          className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          aria-label="Send message"
          className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
        >
          <Send className="h-4 w-4" />
          Send
        </button>
      </form>
    </div>
  );
}
