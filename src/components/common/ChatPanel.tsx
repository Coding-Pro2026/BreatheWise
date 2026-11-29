import type React from 'react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Loader2, MessageSquare, RotateCcw, Send, Trash2 } from 'lucide-react';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { cn } from '../../lib/cn';
import { Button } from '../ui/button';
import { Card } from '../ui/card';
import { useConfirm } from '../ui/dialog';
import { Alert } from '../ui/feedback';
import { Skeleton } from '../ui/skeleton';
import { useToast } from '../ui/toast';
import type { ChatMessage, HealthMemoryFact } from '../../types';

const MAX_LEN = 1200;

interface ChatPanelProps {
  title: string;
  description: string;
  prompts: string[];
  placeholder: string;
  onOpenKeys: () => void;
  onRemembered?: (facts: HealthMemoryFact[]) => void;
  className?: string;
}

/** Shared advisor chat used by the Health Advisor and AI Assistant (one conversation history). */
export function ChatPanel({ title, description, prompts, placeholder, onOpenKeys, onRemembered, className }: ChatPanelProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [fallbackReason, setFallbackReason] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const confirm = useConfirm();
  const toast = useToast();
  const titleId = useId();
  const inputId = useId();

  const load = useCallback(async () => {
    setStatus('loading');
    setLoadError(null);
    try {
      const { messages: history } = await api.getChatHistory();
      setMessages(history);
      setStatus('ready');
    } catch (err) {
      setLoadError(errorMessage(err, 'Could not load your conversation.'));
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Keep the newest message in view (scrolls the panel only, never the page)
  // biome-ignore lint/correctness/useExhaustiveDependencies: deliberate triggers — scroll when a message arrives or the typing indicator appears
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, sending]);

  const send = async (text: string) => {
    const content = text.trim();
    if (content.length < 2 || sending) return;
    setSending(true);
    setSendError(null);
    setInput('');
    try {
      const res = await api.sendChatMessage(content);
      setMessages((prev) => [...prev, res.userMessage, res.assistantMessage]);
      setFallbackReason(res.engine === 'offline' ? res.fallbackReason || 'Built-in guidance was used.' : null);
      if (res.newlyRemembered.length > 0) {
        onRemembered?.(res.newlyRemembered);
        toast.success(`Remembered: ${res.newlyRemembered.map((m) => m.fact).join('; ')}`);
      }
    } catch (err) {
      setSendError(errorMessage(err, 'Your message could not be sent.'));
      setInput(content); // never lose what the user typed
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  };

  const clear = async () => {
    const ok = await confirm({
      title: 'Clear conversation?',
      description: 'This permanently deletes your advisor chat history on this device. Remembered health details are kept.',
      confirmLabel: 'Clear conversation',
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.clearChatHistory();
      setMessages([]);
      setFallbackReason(null);
      toast.success('Conversation cleared.');
    } catch (err) {
      toast.error(errorMessage(err, 'Could not clear the conversation.'));
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send(input);
    }
  };

  const remaining = MAX_LEN - input.length;

  return (
    <Card aria-labelledby={titleId} className={cn('flex h-[620px] flex-col', className)}>
      <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4 dark:border-slate-800">
        <div className="min-w-0">
          <h2 id={titleId} className="font-display text-[15px] font-semibold leading-6 tracking-[-0.01em] text-slate-900 dark:text-slate-50">
            {title}
          </h2>
          <p className="mt-0.5 text-[13px] leading-5 text-slate-500 dark:text-slate-400">{description}</p>
        </div>
        {messages.length > 0 && (
          <Button variant="ghost" size="sm" className="w-8 px-0" onClick={clear} aria-label="Clear conversation" title="Clear conversation">
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </Button>
        )}
      </div>

      <div ref={scrollRef} className="flex-1 space-y-4 overflow-y-auto px-5 py-4" aria-live="polite" aria-busy={sending || status === 'loading'}>
        {status === 'loading' && (
          <div className="space-y-3" role="status" aria-label="Loading conversation">
            <Skeleton className="ml-auto h-10 w-2/3" />
            <Skeleton className="h-20 w-5/6" />
          </div>
        )}

        {status === 'error' && (
          <Alert tone="danger" title="Couldn’t load the conversation" action={<Button size="sm" onClick={load}><RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />Retry</Button>}>
            {loadError}
          </Alert>
        )}

        {status === 'ready' && messages.length === 0 && (
          <div>
            <div className="flex items-center gap-2 text-[13px] text-slate-500 dark:text-slate-400">
              <MessageSquare className="h-4 w-4" aria-hidden="true" />
              Try asking:
            </div>
            <ul className="mt-3 space-y-2">
              {prompts.map((p) => (
                <li key={p}>
                  <button
                    type="button"
                    disabled={sending}
                    onClick={() => send(p)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-left text-[13px] leading-5 text-slate-700 transition-[border-color,background-color] duration-150 hover:border-[var(--accent-primary)] hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    {p}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {messages.map((m) => (
          <div key={m.id} className={cn('flex flex-col', m.role === 'user' ? 'items-end' : 'items-start')}>
            <div
              className={cn(
                'max-w-[88%] whitespace-pre-wrap break-words rounded-2xl px-4 py-2.5 text-sm leading-6',
                m.role === 'user'
                  ? 'rounded-br-md bg-[var(--accent-primary)] text-[var(--accent-on)]'
                  : 'rounded-bl-md bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-slate-100'
              )}
            >
              <span className="sr-only">{m.role === 'user' ? 'You said: ' : 'Advisor replied: '}</span>
              {m.content}
            </div>
            <span className="mt-1 px-1 text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
              {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </span>
          </div>
        ))}

        {sending && (
          <div className="flex items-center gap-2 text-[13px] text-slate-500 dark:text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            Checking live air data…
          </div>
        )}
      </div>

      {(fallbackReason || sendError) && (
        <div className="space-y-2 px-5 pb-2">
          {sendError && <Alert tone="danger">{sendError}</Alert>}
          {fallbackReason && !sendError && (
            <p className="text-xs leading-5 text-slate-500 dark:text-slate-400">
              Built-in guidance answered: {fallbackReason}{' '}
              <button type="button" onClick={onOpenKeys} className="font-medium text-[var(--accent-strong)] underline-offset-2 hover:underline">
                API Keys
              </button>
            </p>
          )}
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
        className="border-t border-slate-100 p-3 dark:border-slate-800"
      >
        <label htmlFor={inputId} className="sr-only">
          Message the advisor
        </label>
        <div className="flex items-end gap-2 rounded-xl border border-slate-200 bg-white p-1.5 transition-[border-color,box-shadow] duration-150 focus-within:border-[var(--accent-primary)] focus-within:ring-4 focus-within:ring-[var(--accent-ring)] dark:border-slate-700 dark:bg-slate-950">
          <textarea
            id={inputId}
            ref={inputRef}
            rows={1}
            value={input}
            maxLength={MAX_LEN}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={placeholder}
            aria-describedby={`${inputId}-hint`}
            className="max-h-32 min-h-[36px] flex-1 resize-none bg-transparent px-2 py-1.5 text-sm leading-6 text-slate-900 placeholder:text-slate-500 focus:outline-none dark:text-slate-100"
          />
          <Button type="submit" variant="primary" size="sm" className="h-9 w-9 px-0" disabled={sending || input.trim().length < 2} aria-label="Send message">
            {sending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Send className="h-4 w-4" aria-hidden="true" />}
          </Button>
        </div>
        <p id={`${inputId}-hint`} className="mt-1.5 flex justify-between px-1 text-[11px] text-slate-500 dark:text-slate-400">
          <span>Enter to send · Shift+Enter for a new line</span>
          {remaining < 200 && <span className="tabular-nums">{remaining} left</span>}
        </p>
      </form>
    </Card>
  );
}
