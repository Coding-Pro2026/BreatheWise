import type React from 'react';
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { cn } from '../../lib/cn';
import { Button } from './button';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: React.ReactNode;
  children?: React.ReactNode;
  footer?: React.ReactNode;
  /** Prevent closing via Escape/backdrop (e.g. while saving). */
  busy?: boolean;
  size?: 'sm' | 'md' | 'lg';
  /** Element to focus first (defaults to the first focusable element). */
  initialFocusRef?: React.RefObject<HTMLElement | null>;
  role?: 'dialog' | 'alertdialog';
}

/**
 * Accessible modal dialog: focus moves inside on open, Tab is trapped, Escape and the
 * backdrop close it, background scrolling is locked, and focus returns to the opener.
 * Unlike window.confirm/alert it also works inside sandboxed iframes (e.g. AI Studio previews).
 */
export function Dialog({ open, onClose, title, description, children, footer, busy, size = 'md', initialFocusRef, role = 'dialog' }: DialogProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const descId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const busyRef = useRef(busy);
  busyRef.current = busy;

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    const target = initialFocusRef?.current || panel?.querySelector<HTMLElement>(FOCUSABLE) || panel;
    target?.focus();

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (!busyRef.current) {
          e.stopPropagation();
          onCloseRef.current();
        }
        return;
      }
      if (e.key !== 'Tab' || !panel) return;
      const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null);
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.body.style.overflow = previousOverflow;
      if (opener && document.contains(opener)) opener.focus();
    };
  }, [open, initialFocusRef]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center p-4 sm:items-center">
      <div
        className="absolute inset-0 bg-slate-950/50 backdrop-blur-[2px] motion-safe:animate-[fadeIn_120ms_ease-out]"
        aria-hidden="true"
        onClick={() => !busy && onClose()}
      />
      {/* biome-ignore lint/a11y/useAriaPropsSupportedByRole: role is always "dialog" or "alertdialog", which both support aria-modal/aria-describedby; Biome can't infer a dynamic role. */}
      <div
        ref={panelRef}
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
        className={cn(
          'relative flex max-h-[calc(100vh-2rem)] w-full flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[0_24px_48px_-12px_rgba(15,23,42,0.3)] focus:outline-none dark:border-slate-700 dark:bg-slate-900',
          'motion-safe:animate-[dialogIn_160ms_ease-out]',
          size === 'sm' ? 'max-w-md' : size === 'lg' ? 'max-w-2xl' : 'max-w-lg'
        )}
      >
        <div className="flex items-start justify-between gap-4 px-6 pt-6">
          <div>
            <h2 id={titleId} className="font-display text-lg font-semibold leading-7 tracking-[-0.01em] text-slate-900 dark:text-white">
              {title}
            </h2>
            {description && (
              <div id={descId} className="mt-1 text-sm leading-6 text-slate-600 dark:text-slate-400">
                {description}
              </div>
            )}
          </div>
          <Button variant="ghost" size="sm" className="-mr-2 -mt-1 w-8 px-0" onClick={onClose} disabled={busy} aria-label="Close dialog">
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
        {children && <div className="overflow-y-auto px-6 pt-4">{children}</div>}
        {footer && <div className="mt-6 flex flex-col-reverse gap-2 border-t border-slate-100 px-6 py-4 sm:flex-row sm:justify-end dark:border-slate-800">{footer}</div>}
        {!footer && <div className="pb-6" />}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Promise-based confirmation: `if (await confirm({...})) doIt()`
// ---------------------------------------------------------------------------

export interface ConfirmOptions {
  title: string;
  description?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
}

type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<ConfirmFn | null>(null);

export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [request, setRequest] = useState<(ConfirmOptions & { resolve: (ok: boolean) => void }) | null>(null);
  const confirmRef = useRef<HTMLButtonElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);

  const confirm = useCallback<ConfirmFn>(
    (options) =>
      new Promise<boolean>((resolve) => {
        setRequest((prev) => {
          prev?.resolve(false); // a new request supersedes an unanswered one
          return { ...options, resolve };
        });
      }),
    []
  );

  const settle = (ok: boolean) => {
    request?.resolve(ok);
    setRequest(null);
  };

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <Dialog
        open={request !== null}
        onClose={() => settle(false)}
        title={request?.title ?? ''}
        description={request?.description}
        size="sm"
        role="alertdialog"
        // Destructive actions default focus to the safe choice
        initialFocusRef={request?.destructive ? cancelRef : confirmRef}
        footer={
          <>
            <Button ref={cancelRef} onClick={() => settle(false)}>
              {request?.cancelLabel ?? 'Cancel'}
            </Button>
            <Button ref={confirmRef} variant={request?.destructive ? 'danger' : 'primary'} onClick={() => settle(true)}>
              {request?.confirmLabel ?? 'Confirm'}
            </Button>
          </>
        }
      />
    </ConfirmContext.Provider>
  );
}

export function useConfirm(): ConfirmFn {
  const ctx = useContext(ConfirmContext);
  if (!ctx) throw new Error('useConfirm must be used inside <ConfirmProvider>.');
  return ctx;
}
