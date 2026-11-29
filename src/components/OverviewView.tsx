import React, { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { formatRelativeTime } from '../lib/guidance';
import { cn } from '../lib/cn';
import { Button } from './ui/button';
import { CityPicker } from './overview/CityPicker';
import { AirNowCard } from './overview/AirNowCard';
import { GuidanceCard } from './overview/GuidanceCard';
import { ForecastCard } from './overview/ForecastCard';
import { PollutantsCard } from './overview/PollutantsCard';
import { ImpactStrip } from './overview/ImpactStrip';
import { OverviewError, OverviewSkeleton, StaleDataBanner } from './overview/OverviewStates';
import type { AirQualityData, CitySearchResult, UserAccount } from '../types';

type OverviewTarget = 'trends' | 'assistant' | 'community' | 'fitness' | 'social' | 'settings' | 'health';

interface OverviewViewProps {
  user: UserAccount;
  airQuality: AirQualityData | null;
  aqLoading: boolean;
  aqError: string | null;
  currentRank: number | null;
  onRefreshAq: () => void;
  onSelectCity: (city: CitySearchResult) => Promise<void>;
  onNavigate: (tab: OverviewTarget) => void;
}

/** Re-renders periodically so relative timestamps ("4 min ago") stay accurate. */
function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

export function OverviewView({
  user,
  airQuality,
  aqLoading,
  aqError,
  currentRank,
  onRefreshAq,
  onSelectCity,
  onNavigate,
}: OverviewViewProps) {
  const now = useNow(30_000);
  // Data for a previous city must not be shown under the new city's name while switching
  const data = airQuality && airQuality.city === user.profile.city ? airQuality : null;
  const isDark = user.preferences.theme === 'dark';

  const updatedLabel = data
    ? aqLoading
      ? 'Refreshing…'
      : `Updated ${formatRelativeTime(data.fetchedAt, now)}`
    : aqLoading
    ? 'Loading live data…'
    : '';

  return (
    <div className="space-y-4 lg:space-y-6">
      {/* Location bar: where am I, how fresh is this, change it */}
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Your location</p>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-2">
            <h2 className="truncate font-display text-2xl font-semibold leading-8 tracking-[-0.02em] text-slate-900 dark:text-white">
              {user.profile.city}
              <span className="ml-2 text-base font-normal tracking-normal text-slate-500 dark:text-slate-400">{user.profile.neighborhood}</span>
            </h2>
            <CityPicker currentCity={user.profile.city} onSelect={onSelectCity} />
          </div>
        </div>

        <div className="flex items-center gap-2">
          <p
            className="text-[13px] text-slate-500 tabular-nums dark:text-slate-400"
            aria-live="polite"
            title={data ? new Date(data.fetchedAt).toLocaleString() : undefined}
          >
            {updatedLabel}
          </p>
          <Button size="sm" variant="ghost" onClick={onRefreshAq} disabled={aqLoading} aria-label="Refresh live air data" className="w-8 px-0">
            <RefreshCw className={cn('h-4 w-4', aqLoading && 'animate-spin')} aria-hidden="true" />
          </Button>
        </div>
      </header>

      {!data && aqError ? (
        <OverviewError message={aqError} onRetry={onRefreshAq} retrying={aqLoading} />
      ) : !data ? (
        <OverviewSkeleton />
      ) : (
        <>
          {aqError && <StaleDataBanner message={aqError} onRetry={onRefreshAq} retrying={aqLoading} />}

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:gap-6">
            <AirNowCard airQuality={data} preferences={user.preferences} className="lg:col-span-7" />
            <GuidanceCard
              airQuality={data}
              profile={user.profile}
              onOpenPlan={() => onNavigate('assistant')}
              onOpenHealth={() => onNavigate('health')}
              className="lg:col-span-5"
            />
            <ForecastCard
              airQuality={data}
              aqiScale={user.preferences.aqiScale}
              isDark={isDark}
              onOpenTrends={() => onNavigate('trends')}
              className="lg:col-span-8"
            />
            <PollutantsCard airQuality={data} className="lg:col-span-4" />
          </div>

          <ImpactStrip
            user={user}
            currentRank={currentRank}
            onOpenChallenges={() => onNavigate('community')}
            onOpenShare={() => onNavigate('social')}
          />
        </>
      )}
    </div>
  );
}
