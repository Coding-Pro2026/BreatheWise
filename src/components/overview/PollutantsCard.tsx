import React from 'react';
import { rankPollutants } from '../../lib/guidance';
import { cn } from '../../lib/cn';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import type { AirQualityData } from '../../types';

/** Bars span 0–3× the WHO guideline; the tick at one third marks the guideline itself. */
const BAR_MAX_RATIO = 3;

function barTone(ratio: number): string {
  if (ratio <= 1) return 'bg-emerald-500';
  if (ratio <= 2) return 'bg-amber-500';
  return 'bg-red-500';
}

export function PollutantsCard({ airQuality, className }: { airQuality: AirQualityData; className?: string }) {
  const pollutants = rankPollutants(airQuality);

  return (
    <Card aria-labelledby="pollutants-title" className={className}>
      <CardHeader>
        <div>
          <CardTitle id="pollutants-title">Pollutants</CardTitle>
          <CardDescription>Compared with WHO 2021 guidelines, worst first.</CardDescription>
        </div>
      </CardHeader>
      <CardContent>
        <ul className="space-y-4">
          {pollutants.map((p) => {
            const width = Math.min(100, Math.max(3, (p.ratio / BAR_MAX_RATIO) * 100));
            const over = p.ratio > 1;
            return (
              <li key={p.key}>
                <div className="flex items-baseline justify-between gap-3">
                  <p className="text-[13px] text-slate-600 dark:text-slate-400">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">{p.label}</span>
                    <span className="hidden sm:inline"> · {p.name}</span>
                  </p>
                  <p className="text-[13px] tabular-nums text-slate-600 dark:text-slate-400">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">{p.value}</span> µg/m³
                  </p>
                </div>
                <div className="relative mt-1.5 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800" aria-hidden="true">
                  <div className={cn('h-full rounded-full transition-[width] duration-500', barTone(p.ratio))} style={{ width: `${width}%` }} />
                  <span className="absolute top-1/2 h-3 w-px -translate-y-1/2 bg-slate-400 dark:bg-slate-500" style={{ left: `${100 / BAR_MAX_RATIO}%` }} />
                </div>
                <p className={cn('mt-1 text-xs', over ? 'text-slate-700 dark:text-slate-300' : 'text-slate-500 dark:text-slate-400')}>
                  {over ? `${p.ratio.toFixed(1)}× the ${p.basis} guideline (${p.limit})` : `Within the ${p.basis} guideline (${p.limit})`}
                </p>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
