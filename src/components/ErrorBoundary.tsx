import React from 'react';
import { AlertTriangle, RefreshCw, RotateCcw } from 'lucide-react';

interface Props {
  children: React.ReactNode;
  /** "page": full-screen fallback for the whole app; "view": inline card for a single screen. */
  variant?: 'page' | 'view';
  /** Changing this value clears the error (e.g. switching tabs). */
  resetKey?: unknown;
}

interface State {
  error: Error | null;
}

/**
 * Catches render errors so one broken screen can't take down the app. The "view" variant keeps
 * navigation usable and offers a retry; the "page" variant is the last line of defence.
 */
export class ErrorBoundary extends React.Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('BreatheWise UI error:', error, info.componentStack);
  }

  componentDidUpdate(prevProps: Props): void {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  private reset = () => this.setState({ error: null });

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    const isPage = this.props.variant !== 'view';
    const card = (
      <div role="alert" className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-red-50 dark:bg-red-500/10">
          <AlertTriangle className="h-5 w-5 text-red-600 dark:text-red-400" aria-hidden="true" />
        </span>
        <h1 className="mt-4 font-display text-lg font-semibold text-slate-900 dark:text-white">
          {isPage ? 'Something went wrong' : 'This screen hit a problem'}
        </h1>
        <p className="mt-1.5 text-sm leading-6 text-slate-600 dark:text-slate-400">
          Your data is safe on this device. {isPage ? 'Reload to continue.' : 'Try again, or switch to another screen.'}
        </p>
        <p className="mt-3 break-words rounded-lg bg-slate-50 px-3 py-2 font-mono text-xs text-slate-500 dark:bg-slate-800 dark:text-slate-400">
          {error.message || 'Unexpected error'}
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          {!isPage && (
            <button
              type="button"
              onClick={this.reset}
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-[var(--accent-primary)] px-4 text-sm font-medium text-[var(--accent-on)] hover:bg-[var(--accent-hover)]"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              Try again
            </button>
          )}
          <button
            type="button"
            onClick={() => window.location.reload()}
            className={
              isPage
                ? 'inline-flex h-10 items-center gap-2 rounded-xl bg-[var(--accent-primary)] px-4 text-sm font-medium text-[var(--accent-on)] hover:bg-[var(--accent-hover)]'
                : 'inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'
            }
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Reload app
          </button>
        </div>
      </div>
    );

    return isPage ? (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6 dark:bg-slate-950">{card}</div>
    ) : (
      <div className="flex justify-center py-12">{card}</div>
    );
  }
}
