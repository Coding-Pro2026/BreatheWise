import React from 'react';
import { cn } from '../../lib/cn';

/** Loading placeholder; decorative, so hidden from assistive tech (the container announces loading). */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn('animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800', className)} />;
}
