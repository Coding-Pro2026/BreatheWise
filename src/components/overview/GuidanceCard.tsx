import React from 'react';
import { AppWindow, ArrowRight, Bike, ShieldCheck } from 'lucide-react';
import { buildGuidance, type GuidanceTone } from '../../lib/guidance';
import { cn } from '../../lib/cn';
import { Button } from '../ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import type { AirQualityData, HouseholdProfile } from '../../types';

interface GuidanceCardProps {
  airQuality: AirQualityData;
  profile: HouseholdProfile;
  onOpenPlan: () => void;
  onOpenHealth: () => void;
  className?: string;
}

const TONE_PILL: Record<GuidanceTone, string> = {
  good: 'bg-emerald-50 text-emerald-800 ring-emerald-600/20 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-400/20',
  caution: 'bg-amber-50 text-amber-800 ring-amber-600/20 dark:bg-amber-500/10 dark:text-amber-300 dark:ring-amber-400/20',
  bad: 'bg-red-50 text-red-800 ring-red-600/20 dark:bg-red-500/10 dark:text-red-300 dark:ring-red-400/20',
};

const ICONS = { exercise: Bike, windows: AppWindow, mask: ShieldCheck } as const;

export function GuidanceCard({ airQuality, profile, onOpenPlan, onOpenHealth, className }: GuidanceCardProps) {
  const guidance = buildGuidance(airQuality, profile);

  return (
    <Card aria-labelledby="guidance-title" className={cn('flex flex-col', className)}>
      <CardHeader>
        <div>
          <CardTitle id="guidance-title">What to do now</CardTitle>
          <CardDescription>{guidance.sensitivityNote ?? 'Based on live conditions in your area.'}</CardDescription>
        </div>
      </CardHeader>

      <CardContent className="flex flex-1 flex-col">
        <ul className="flex-1 divide-y divide-slate-100 dark:divide-slate-800">
          {guidance.items.map((item) => {
            const Icon = ICONS[item.id];
            return (
              <li key={item.id} className="flex gap-3 py-3.5 first:pt-0 last:pb-0">
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <h3 className="text-sm font-medium text-slate-900 dark:text-slate-100">{item.title}</h3>
                    <span className={cn('inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset', TONE_PILL[item.tone])}>
                      {item.verdict}
                    </span>
                  </div>
                  <p className="mt-1 text-[13px] leading-5 text-slate-600 dark:text-slate-400">{item.detail}</p>
                </div>
              </li>
            );
          })}
        </ul>

        <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-slate-100 pt-4 dark:border-slate-800">
          <Button variant="primary" size="sm" onClick={onOpenPlan}>
            Get my daily plan
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <Button variant="link" onClick={onOpenHealth}>
            Multi-day health forecast
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
