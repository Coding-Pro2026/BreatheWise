import { ArrowDownRight, ArrowUpRight, Droplets, Minus, Thermometer, Wind } from 'lucide-react';
import { formatSpeed, formatTemp, getRiskStyle } from '../../lib/api';
import { getAqiReading, TONE_STYLES } from '../../lib/aqiScale';
import { rankPollutants } from '../../lib/guidance';
import { cn } from '../../lib/cn';
import { Card } from '../ui/card';
import type { AirQualityData, WorkspacePreferences } from '../../types';

interface AirNowCardProps {
  airQuality: AirQualityData;
  preferences: WorkspacePreferences;
  className?: string;
}

export function AirNowCard({ airQuality, preferences, className }: AirNowCardProps) {
  const reading = getAqiReading(
    preferences.aqiScale === 'eu' ? airQuality.current.euAqi : airQuality.current.usAqi,
    preferences.aqiScale
  );
  const tone = TONE_STYLES[reading.band.tone];
  const main = rankPollutants(airQuality)[0];
  const trend = airQuality.trendSummary;
  const TrendIcon = trend.direction === 'Improving' ? ArrowDownRight : trend.direction === 'Worsening' ? ArrowUpRight : Minus;
  // Expected range over the next 24 hours, in the user's chosen scale
  const upcoming = airQuality.hourly.map((p) => (preferences.aqiScale === 'eu' ? p.euAqi : p.usAqi));
  const range = upcoming.length > 0 ? { min: Math.min(...upcoming), max: Math.max(...upcoming) } : null;
  const healthMessage = getRiskStyle(airQuality.riskLevel).summary;

  const trendTone =
    trend.direction === 'Improving'
      ? 'text-emerald-700 dark:text-emerald-400'
      : trend.direction === 'Worsening'
      ? 'text-red-700 dark:text-red-400'
      : 'text-slate-600 dark:text-slate-300';

  return (
    <Card aria-labelledby="air-now-title" className={cn('flex flex-col', className)}>
      <div className="flex flex-1 flex-col gap-6 p-5 sm:p-6">
        <div className="flex items-center justify-between gap-3">
          <h2 id="air-now-title" className="text-[13px] font-medium text-slate-500 dark:text-slate-400">
            Air quality now · {reading.scaleLabel}
          </h2>
          <span className={cn('inline-flex items-center gap-1 text-[13px] font-medium', trendTone)}>
            <TrendIcon className="h-4 w-4" aria-hidden="true" />
            {trend.direction}
            <span className="sr-only"> over the next 24 hours ({trend.pm25DeltaPct}% PM2.5 change)</span>
          </span>
        </div>

        <div className="flex flex-wrap items-end gap-x-5 gap-y-2">
          <p className="font-display text-[64px] font-semibold leading-[0.9] tracking-[-0.04em] text-slate-900 tabular-nums dark:text-white sm:text-[72px]">
            {reading.value}
          </p>
          <div className="pb-1.5">
            <p className={cn('inline-flex items-center gap-2 text-lg font-semibold leading-6 tracking-[-0.01em]', tone.text)}>
              <span className={cn('h-2.5 w-2.5 rounded-full', tone.dot)} aria-hidden="true" />
              {reading.band.label}
            </p>
            <p className="mt-1 text-[13px] leading-5 text-slate-600 dark:text-slate-400">
              {main.ratio > 1 ? (
                <>
                  Main pollutant <span className="font-medium text-slate-900 dark:text-slate-100">{main.label}</span> at{' '}
                  {main.ratio.toFixed(1)}× the WHO guideline
                </>
              ) : (
                'All pollutants within WHO guidelines'
              )}
            </p>
          </div>
        </div>

        {/* Category scale (equal-width segments so every band stays visible) */}
        <div>
          {/* biome-ignore lint/a11y/useSemanticElements: ARIA 1.2 meter on a custom gauge (equal-width category bands) that a native <meter> cannot render */}
          <div
            role="meter"
            aria-label={`${reading.scaleLabel} on the ${reading.bands[0].label} to ${reading.bands[reading.bands.length - 1].label} scale`}
            aria-valuemin={0}
            aria-valuemax={reading.bands[reading.bands.length - 1].max}
            aria-valuenow={reading.value}
            aria-valuetext={`${reading.value}, ${reading.band.label}`}
            className="relative"
          >
            <div className="flex h-2 gap-1" aria-hidden="true">
              {reading.bands.map((b) => (
                <span
                  key={b.label}
                  className={cn('flex-1 rounded-full', TONE_STYLES[b.tone].dot, b.tone !== reading.band.tone && 'opacity-35')}
                />
              ))}
            </div>
            <span
              aria-hidden="true"
              className="absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-white bg-slate-900 shadow-sm transition-[left] duration-500 dark:border-slate-900 dark:bg-white"
              style={{ left: `${Math.min(98, Math.max(2, reading.position * 100))}%` }}
            />
          </div>
          <div className="mt-2 flex justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400" aria-hidden="true">
            <span>{reading.bands[0].label}</span>
            <span>{reading.bands[reading.bands.length - 1].label}</span>
          </div>
        </div>

        {/* What it means + what to expect: fills the card with decision-relevant context */}
        <div className="mt-auto grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end">
          <p className={cn('rounded-xl px-4 py-3 text-[13px] leading-5 text-slate-700 dark:text-slate-300', tone.soft)}>
            {healthMessage}
          </p>
          {range && (
            <div className="sm:text-right">
              <p className="text-xs text-slate-500 dark:text-slate-400">Next 24h range</p>
              <p className="mt-0.5 text-[15px] font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                {range.min}–{range.max}
                <span className="ml-1 text-xs font-normal text-slate-500 dark:text-slate-400">{reading.scale === 'eu' ? 'EAQI' : 'AQI'}</span>
              </p>
            </div>
          )}
        </div>
      </div>

      <dl className="grid grid-cols-3 divide-x divide-slate-100 border-t border-slate-100 dark:divide-slate-800 dark:border-slate-800">
        {[
          { icon: Thermometer, label: 'Temperature', value: formatTemp(airQuality.current.temperatureC, preferences.tempUnit) },
          { icon: Droplets, label: 'Humidity', value: `${airQuality.current.humidityPct}%` },
          { icon: Wind, label: 'Wind', value: formatSpeed(airQuality.current.windSpeedKmh, preferences.distanceUnit) },
        ].map(({ icon: Icon, label, value }) => (
          <div key={label} className="px-4 py-4 sm:px-6">
            <dt className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              {label}
            </dt>
            <dd className="mt-1 text-[15px] font-semibold text-slate-900 tabular-nums dark:text-slate-100">{value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}
