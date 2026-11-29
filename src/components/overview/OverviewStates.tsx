import React from 'react';
import { CloudOff, RefreshCw, TriangleAlert } from 'lucide-react';
import { Button } from '../ui/button';
import { Card } from '../ui/card';
import { Skeleton } from '../ui/skeleton';

/** Layout-matched skeleton so nothing jumps when data arrives. */
export function OverviewSkeleton() {
  return (
    <div role="status" aria-live="polite" className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:gap-6">
      <span className="sr-only">Loading live air quality…</span>
      <Card className="p-6 lg:col-span-7">
        <Skeleton className="h-4 w-40" />
        <div className="mt-6 flex items-end gap-5">
          <Skeleton className="h-16 w-28" />
          <div className="space-y-2 pb-1">
            <Skeleton className="h-5 w-36" />
            <Skeleton className="h-4 w-56" />
          </div>
        </div>
        <Skeleton className="mt-8 h-2 w-full" />
        <div className="mt-8 grid grid-cols-3 gap-4">
          <Skeleton className="h-10" />
          <Skeleton className="h-10" />
          <Skeleton className="h-10" />
        </div>
      </Card>
      <Card className="space-y-5 p-6 lg:col-span-5">
        <Skeleton className="h-4 w-32" />
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex gap-3">
            <Skeleton className="h-8 w-8 shrink-0" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-1/2" />
              <Skeleton className="h-3 w-full" />
            </div>
          </div>
        ))}
      </Card>
      <Card className="p-6 lg:col-span-8">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="mt-6 h-[240px] w-full" />
      </Card>
      <Card className="space-y-4 p-6 lg:col-span-4">
        <Skeleton className="h-4 w-24" />
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-8 w-full" />
        ))}
      </Card>
    </div>
  );
}

/** Full error state, used only when there is no data at all to show. */
export function OverviewError({ message, onRetry, retrying }: { message: string; onRetry: () => void; retrying: boolean }) {
  return (
    <Card role="alert" className="flex flex-col items-center px-6 py-16 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 dark:bg-slate-800">
        <CloudOff className="h-5 w-5 text-slate-500" aria-hidden="true" />
      </span>
      <h2 className="mt-4 font-display text-lg font-semibold tracking-[-0.01em] text-slate-900 dark:text-white">Live air data is unavailable</h2>
      <p className="mt-1.5 max-w-md text-sm leading-6 text-slate-600 dark:text-slate-400">{message}</p>
      <Button variant="primary" className="mt-6" onClick={onRetry} disabled={retrying}>
        <RefreshCw className={retrying ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} aria-hidden="true" />
        {retrying ? 'Retrying…' : 'Try again'}
      </Button>
      <p className="mt-4 text-xs text-slate-500 dark:text-slate-400">Check your connection. If you added an Open-Meteo key, make sure it is valid.</p>
    </Card>
  );
}

/** Non-blocking banner: a refresh failed but earlier readings are still shown. */
export function StaleDataBanner({ message, onRetry, retrying }: { message: string; onRetry: () => void; retrying: boolean }) {
  return (
    <div
      role="alert"
      className="flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] text-amber-900 sm:flex-row sm:items-center sm:justify-between dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
    >
      <p className="flex items-start gap-2">
        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          Couldn’t refresh live data, so these readings may be out of date. <span className="opacity-80">{message}</span>
        </span>
      </p>
      <Button size="sm" onClick={onRetry} disabled={retrying} className="self-start sm:self-auto">
        <RefreshCw className={retrying ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'} aria-hidden="true" />
        Retry
      </Button>
    </div>
  );
}
