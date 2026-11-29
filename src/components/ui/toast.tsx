import type React from 'react';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Info, TriangleAlert, X, XCircle } from 'lucide-react';
import { cn } from '../../lib/cn';

type ToastTone = 'success' | 'error' | 'info' | 'warning';

interface ToastItem {
  id: number;
  tone: ToastTone;
  message: string;
}

interface ToastApi {
  success: (message: string) => void;
  error: (message: string) => void;
  info: (message: string) => void;
  warning: (message: string) => void;
}

const ToastContext = createContext<ToastApi | null>(null);
const DURATION: Record<ToastTone, number> = { success: 4000, info: 5000, warning: 7000, error: 8000 };
const MAX_VISIBLE = 4;

const TONE: Record<ToastTone, { icon: React.ComponentType<{ className?: string }>; iconClass: string }> = {
  success: { icon: CheckCircle2, iconClass: 'text-emerald-600 dark:text-emerald-400' },
  error: { icon: XCircle, iconClass: 'text-red-600 dark:text-red-400' },
  info: { icon: Info, iconClass: 'text-slate-500 dark:text-slate-400' },
  warning: { icon: TriangleAlert, iconClass: 'text-amber-600 dark:text-amber-400' },
};

function Toast({ item, onDismiss }: { item: ToastItem; onDismiss: (id: number) => void }) {
  const [paused, setPaused] = useState(false);
  const remaining = useRef(DURATION[item.tone]);
  const startedAt = useRef(Date.now());

  // Auto-dismiss, pausing while hovered/focused so messages can be read
  useEffect(() => {
    if (paused) return;
    startedAt.current = Date.now();
    const t = window.setTimeout(() => onDismiss(item.id), remaining.current);
    return () => {
      window.clearTimeout(t);
      remaining.current -= Date.now() - startedAt.current;
    };
  }, [paused, item.id, onDismiss]);

  const { icon: Icon, iconClass } = TONE[item.tone];
  return (
    <li
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className="pointer-events-auto flex w-full items-start gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-[0_12px_32px_-8px_rgba(15,23,42,0.2)] motion-safe:animate-[toastIn_180ms_ease-out] dark:border-slate-700 dark:bg-slate-900"
    >
      <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', iconClass)} aria-hidden="true" />
      <p className="flex-1 text-[13px] leading-5 text-slate-800 dark:text-slate-200">{item.message}</p>
      <button
        type="button"
        onClick={() => onDismiss(item.id)}
        className="-mr-1 rounded p-0.5 text-slate-500 hover:text-slate-700 dark:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] dark:hover:text-slate-200"
        aria-label="Dismiss notification"
      >
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </li>
  );
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => setItems((prev) => prev.filter((t) => t.id !== id)), []);

  const push = useCallback((tone: ToastTone, message: string) => {
    const text = message.trim();
    if (!text) return;
    setItems((prev) => {
      // Collapse identical repeated messages (e.g. double clicks)
      if (prev.some((t) => t.message === text && t.tone === tone)) return prev;
      return [...prev, { id: nextId.current++, tone, message: text }].slice(-MAX_VISIBLE);
    });
  }, []);

  const api = useMemo<ToastApi>(
    () => ({
      success: (m) => push('success', m),
      error: (m) => push('error', m),
      info: (m) => push('info', m),
      warning: (m) => push('warning', m),
    }),
    [push]
  );

  const errors = items.filter((t) => t.tone === 'error' || t.tone === 'warning');
  const others = items.filter((t) => t.tone !== 'error' && t.tone !== 'warning');

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="pointer-events-none fixed inset-x-4 bottom-4 z-[70] flex flex-col items-end gap-2 sm:inset-x-auto sm:right-6 sm:w-96">
        {/* Errors interrupt screen readers; confirmations are announced politely */}
        <div role="alert" aria-live="assertive" className="w-full">
          <ul className="flex w-full flex-col gap-2">
            {errors.map((t) => (
              <Toast key={t.id} item={t} onDismiss={dismiss} />
            ))}
          </ul>
        </div>
        <div role="status" aria-live="polite" className="w-full">
          <ul className="flex w-full flex-col gap-2">
            {others.map((t) => (
              <Toast key={t.id} item={t} onDismiss={dismiss} />
            ))}
          </ul>
        </div>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside <ToastProvider>.');
  return ctx;
}
