import type React from 'react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Area, Bar, BarChart, Brush, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ArrowDownRight, ArrowUpRight, Minus, RefreshCw, Wind } from 'lucide-react';
import { api, formatSpeed } from '../lib/api';
import { getAqiReading, TONE_STYLES } from '../lib/aqiScale';
import { formatRelativeTime } from '../lib/guidance';
import { errorMessage } from '../lib/errors';
import { cn } from '../lib/cn';
import { Button } from './ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { Field, Select } from './ui/field';
import { Alert, PageHeader, ToggleChip } from './ui/feedback';
import { SegmentedControl } from './ui/segmented-control';
import { Skeleton } from './ui/skeleton';
import { OverviewError, StaleDataBanner } from './overview/OverviewStates';
import { PollutantsCard } from './overview/PollutantsCard';
import type { AirQualityData, CitySearchResult, UserAccount } from '../types';

interface AirTrendsViewProps {
  user: UserAccount;
  airQuality: AirQualityData | null;
  aqLoading: boolean;
  aqError: string | null;
  onRefreshAq: () => void;
}

type RangeMode = '24h' | '48h' | '7d';
type Layer = 'pm25' | 'pm10' | 'no2' | 'ozone' | 'aqi';

const COMPARE_CITIES: CitySearchResult[] = [
  { name: 'London', country: 'United Kingdom', latitude: 51.5072, longitude: -0.1276 },
  { name: 'Krakow', country: 'Poland', latitude: 50.0647, longitude: 19.945 },
  { name: 'Milan', country: 'Italy', latitude: 45.4642, longitude: 9.19 },
  { name: 'Salt Lake City', country: 'United States', latitude: 40.7608, longitude: -111.891 },
  { name: 'New Delhi', country: 'India', latitude: 28.6139, longitude: 77.209 },
  { name: 'Beijing', country: 'China', latitude: 39.9042, longitude: 116.4074 },
  { name: 'Lahore', country: 'Pakistan', latitude: 31.5204, longitude: 74.3587 },
];

const LAYERS: Record<Layer, { label: string; color: string }> = {
  pm25: { label: 'PM2.5', color: '#0d9488' },
  pm10: { label: 'PM10', color: '#2563eb' },
  no2: { label: 'NO₂', color: '#d97706' },
  ozone: { label: 'Ozone', color: '#7c3aed' },
  aqi: { label: 'AQI', color: '#e11d48' },
};

function TrendsSkeleton() {
  return (
    <div className="space-y-6" role="status" aria-live="polite">
      <span className="sr-only">Loading air trends…</span>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[0, 1, 2, 3].map((k) => (
          <Skeleton key={k} className="h-24 rounded-2xl" />
        ))}
      </div>
      <Skeleton className="h-[420px] rounded-2xl" />
      <Skeleton className="h-64 rounded-2xl" />
    </div>
  );
}

function StatTile({ label, value, sub, valueClass }: { label: string; value: React.ReactNode; sub: string; valueClass?: string }) {
  return (
    <Card className="p-4 sm:p-5">
      <p className="text-xs text-slate-500 dark:text-slate-400">{label}</p>
      <p className={cn('mt-1 font-display text-2xl font-semibold tracking-[-0.02em] tabular-nums text-slate-900 dark:text-white', valueClass)}>{value}</p>
      <p className="mt-0.5 text-xs text-slate-500 tabular-nums dark:text-slate-400">{sub}</p>
    </Card>
  );
}

export function AirTrendsView({ user, airQuality, aqLoading, aqError, onRefreshAq }: AirTrendsViewProps) {
  const [range, setRange] = useState<RangeMode>('48h');
  const [layers, setLayers] = useState<Layer[]>(['pm25', 'pm10']);
  const [showWind, setShowWind] = useState(true);
  const [selectedIdx, setSelectedIdx] = useState(24);
  const [compareName, setCompareName] = useState('');
  const [compareRetry, setCompareRetry] = useState(0);
  const [compareAq, setCompareAq] = useState<AirQualityData | null>(null);
  const [compareLoading, setCompareLoading] = useState(false);
  const [compareError, setCompareError] = useState<string | null>(null);
  const cellRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const heatmapId = useId();

  const isDark = user.preferences.theme === 'dark';
  const useEu = user.preferences.aqiScale === 'eu';
  const aqiLabel = useEu ? 'EU AQI' : 'US AQI';
  const data = airQuality && airQuality.city === user.profile.city ? airQuality : null;
  const hours48 = useMemo(() => (data?.hourly48?.length ? data.hourly48 : data?.hourly ?? []), [data]);

  useEffect(() => {
    if (hours48.length) setSelectedIdx((prev) => Math.min(prev, hours48.length - 1));
  }, [hours48.length]);

  useEffect(() => {
    if (!compareName) {
      setCompareAq(null);
      setCompareError(null);
      return;
    }
    const target = COMPARE_CITIES.find((c) => c.name === compareName);
    if (!target) return;
    let active = true;
    setCompareLoading(true);
    setCompareError(null);
    api
      .getAirQuality(target.latitude, target.longitude, target.name, target.country, { force: compareRetry > 0 })
      .then((res) => {
        if (active) setCompareAq(res.airQuality);
      })
      .catch((err) => {
        if (!active) return;
        setCompareAq(null);
        setCompareError(errorMessage(err, `Couldn’t load ${target.name}.`));
      })
      .finally(() => {
        if (active) setCompareLoading(false);
      });
    return () => {
      active = false;
    };
  }, [compareName, compareRetry]);

  const series = useMemo(() => {
    if (!data) return [];
    if (range === '7d') {
      return data.dailyTrends.map((d) => ({
        label: d.dayLabel,
        pm25: d.avgPm25,
        pm10: d.avgPm10 ?? d.avgPm25,
        no2: d.avgNo2,
        ozone: d.avgOzone,
        aqi: useEu ? d.avgEuAqi : d.avgUsAqi,
        wind: data.current.windSpeedKmh,
      }));
    }
    const pts = range === '24h' ? data.hourly : hours48;
    return pts.map((p) => ({
      label: range === '24h' ? p.hourLabel : p.dateLabel || p.hourLabel,
      pm25: p.pm25,
      pm10: p.pm10,
      no2: p.no2,
      ozone: p.ozone,
      aqi: useEu ? p.euAqi : p.usAqi,
      wind: p.windSpeedKmh ?? data.current.windSpeedKmh,
    }));
  }, [data, range, useEu, hours48]);

  const daily = useMemo(() => {
    if (!data) return [];
    const other = new Map((compareAq?.dailyTrends || []).map((d) => [d.date, d.avgPm25]));
    return data.dailyTrends.map((d) => ({ ...d, compareAvgPm25: other.get(d.date) }));
  }, [data, compareAq]);

  const header = (
    <PageHeader
      eyebrow={`Air · ${user.profile.city}`}
      title="Air trends"
      description="Past and forecast pollution, wind dispersion, and how your city compares."
      actions={
        <>
          <span className="text-[13px] text-slate-500 tabular-nums dark:text-slate-400" aria-live="polite">
            {aqLoading ? 'Refreshing…' : data ? `Updated ${formatRelativeTime(data.fetchedAt)}` : ''}
          </span>
          <Button size="sm" onClick={onRefreshAq} disabled={aqLoading}>
            <RefreshCw className={cn('h-3.5 w-3.5', aqLoading && 'animate-spin')} aria-hidden="true" />
            Refresh
          </Button>
        </>
      }
    />
  );

  if (!data) {
    return (
      <div className="space-y-6">
        {header}
        {aqError ? <OverviewError message={aqError} onRetry={onRefreshAq} retrying={aqLoading} /> : <TrendsSkeleton />}
      </div>
    );
  }

  const summary = data.trendSummary;
  const DirIcon = summary.direction === 'Improving' ? ArrowDownRight : summary.direction === 'Worsening' ? ArrowUpRight : Minus;
  const dirClass =
    summary.direction === 'Improving' ? 'text-emerald-700 dark:text-emerald-400' : summary.direction === 'Worsening' ? 'text-red-700 dark:text-red-400' : '';
  const axisColor = isDark ? '#94a3b8' : '#64748b';
  const gridColor = isDark ? 'rgba(148,163,184,0.12)' : 'rgba(15,23,42,0.06)';
  const tooltipStyle = {
    backgroundColor: isDark ? '#0f172a' : '#ffffff',
    border: `1px solid ${isDark ? '#334155' : '#e2e8f0'}`,
    borderRadius: 10,
    fontSize: 12,
    color: isDark ? '#f8fafc' : '#0f172a',
    boxShadow: '0 8px 24px -8px rgba(15,23,42,0.2)',
  };
  const refLine = layers.includes('pm25')
    ? { y: 15, label: 'WHO PM2.5 (15)' }
    : layers.includes('pm10')
    ? { y: 45, label: 'WHO PM10 (45)' }
    : layers.includes('aqi')
    ? useEu
      ? { y: 60, label: 'Poor EAQI (60)' }
      : { y: 100, label: 'Sensitive AQI (100)' }
    : null;
  const windOn = showWind && range !== '7d';
  const selected = hours48[selectedIdx] ?? null;
  const selectedReading = selected ? getAqiReading(useEu ? selected.euAqi : selected.usAqi, user.preferences.aqiScale) : null;

  const toggleLayer = (layer: Layer) =>
    setLayers((prev) => (prev.includes(layer) ? (prev.length > 1 ? prev.filter((l) => l !== layer) : prev) : [...prev, layer]));

  const onCellKey = (e: React.KeyboardEvent, i: number) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowDown' ? 12 : e.key === 'ArrowUp' ? -12 : 0;
    let next = i + step;
    if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = hours48.length - 1;
    else if (step === 0) return;
    e.preventDefault();
    next = Math.max(0, Math.min(hours48.length - 1, next));
    setSelectedIdx(next);
    cellRefs.current[next]?.focus();
  };

  return (
    <div className="space-y-6">
      {header}
      {aqError && <StaleDataBanner message={aqError} onRetry={onRefreshAq} retrying={aqLoading} />}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatTile
          label="PM2.5 next 24h"
          value={
            <span className={cn('inline-flex items-center gap-1', dirClass)}>
              <DirIcon className="h-5 w-5" aria-hidden="true" />
              {summary.pm25DeltaPct > 0 ? `+${summary.pm25DeltaPct}` : summary.pm25DeltaPct}%
            </span>
          }
          sub={`${summary.direction} vs past 24h`}
        />
        <StatTile label="WHO guideline ratio" value={`${summary.whoPm25Ratio.toFixed(1)}×`} sub={`${data.current.pm25} vs 15 µg/m³`} />
        <StatTile label="Peak next 24h" value={summary.peakPm25} sub={`µg/m³ around ${summary.peakHourLabel}`} valueClass="text-red-700 dark:text-red-400" />
        <StatTile label="Cleanest next 24h" value={summary.cleanestPm25} sub={`µg/m³ around ${summary.cleanestHourLabel}`} valueClass="text-emerald-700 dark:text-emerald-400" />
      </div>

      {/* Explorer */}
      <Card aria-labelledby="explorer-title">
        <CardHeader className="flex-col lg:flex-row lg:items-center">
          <div>
            <CardTitle id="explorer-title">Pollutant explorer</CardTitle>
            <CardDescription>Low wind with rising particles signals a winter inversion trapping smog.</CardDescription>
          </div>
          <SegmentedControl
            label="Time range"
            value={range}
            onChange={setRange}
            options={[
              { value: '24h', label: '24h' },
              { value: '48h', label: '48h' },
              { value: '7d', label: '7 days' },
            ]}
          />
        </CardHeader>
        <CardContent>
          <fieldset className="mb-4 flex min-w-0 flex-wrap items-center gap-2 border-0 p-0">
            <legend className="sr-only">Pollutant layers</legend>
            {(Object.keys(LAYERS) as Layer[]).map((key) => (
              <ToggleChip key={key} pressed={layers.includes(key)} onToggle={() => toggleLayer(key)}>
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: LAYERS[key].color }} aria-hidden="true" />
                {key === 'aqi' ? aqiLabel : LAYERS[key].label}
              </ToggleChip>
            ))}
            {range !== '7d' && (
              <ToggleChip pressed={showWind} onToggle={() => setShowWind((v) => !v)} className="sm:ml-auto">
                <Wind className="h-3.5 w-3.5" aria-hidden="true" />
                Wind
              </ToggleChip>
            )}
          </fieldset>

          <figure
            className="h-[340px] w-full"
            aria-label={`${range} chart of ${layers.map((l) => (l === 'aqi' ? aqiLabel : LAYERS[l].label)).join(', ')}${windOn ? ' with wind speed' : ''}.`}
          >
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart accessibilityLayer={false} data={series} margin={{ top: 8, right: windOn ? 0 : 8, left: -12, bottom: 0 }}>
                <CartesianGrid stroke={gridColor} vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: axisColor }} axisLine={false} tickLine={false} minTickGap={28} tickMargin={8} />
                <YAxis yAxisId="left" tick={{ fontSize: 11, fill: axisColor }} axisLine={false} tickLine={false} width={44} />
                {windOn && (
                  <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11, fill: axisColor }} axisLine={false} tickLine={false} width={48} unit=" km/h" />
                )}
                <Tooltip contentStyle={tooltipStyle} isAnimationActive={false} />
                {refLine && (
                  <ReferenceLine
                    yAxisId="left"
                    y={refLine.y}
                    stroke="#ef4444"
                    strokeDasharray="4 4"
                    label={{ value: refLine.label, position: 'insideTopRight', fill: isDark ? '#fca5a5' : '#b91c1c', fontSize: 11 }}
                  />
                )}
                {layers.includes('pm25') && (
                  <Area yAxisId="left" type="monotone" dataKey="pm25" name="PM2.5" stroke={LAYERS.pm25.color} fill={LAYERS.pm25.color} fillOpacity={0.12} strokeWidth={2} isAnimationActive={false} />
                )}
                {layers.includes('pm10') && (
                  <Area yAxisId="left" type="monotone" dataKey="pm10" name="PM10" stroke={LAYERS.pm10.color} fill={LAYERS.pm10.color} fillOpacity={0.06} strokeWidth={1.75} isAnimationActive={false} />
                )}
                {layers.includes('no2') && <Line yAxisId="left" type="monotone" dataKey="no2" name="NO₂" stroke={LAYERS.no2.color} strokeWidth={2} dot={false} isAnimationActive={false} />}
                {layers.includes('ozone') && <Line yAxisId="left" type="monotone" dataKey="ozone" name="Ozone" stroke={LAYERS.ozone.color} strokeWidth={2} dot={false} isAnimationActive={false} />}
                {layers.includes('aqi') && <Line yAxisId="left" type="monotone" dataKey="aqi" name={aqiLabel} stroke={LAYERS.aqi.color} strokeWidth={2} dot={false} isAnimationActive={false} />}
                {windOn && (
                  <Line yAxisId="right" type="monotone" dataKey="wind" name="Wind (km/h)" stroke={axisColor} strokeWidth={1.5} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
                )}
                {range === '48h' && series.length > 16 && (
                  <Brush dataKey="label" height={22} stroke="var(--accent-primary)" fill={isDark ? '#0f172a' : '#f8fafc'} travellerWidth={8} />
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </figure>
        </CardContent>
      </Card>

      {/* 48-hour heatmap */}
      <Card aria-labelledby={`${heatmapId}-title`}>
        <CardHeader className="flex-col sm:flex-row sm:items-center">
          <div>
            <CardTitle id={`${heatmapId}-title`}>48-hour intensity</CardTitle>
            <CardDescription>Past 24 hours, then the next 24. Select an hour (arrow keys work) to see details.</CardDescription>
          </div>
          <ul className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-600 dark:text-slate-400" aria-label="Legend">
            {getAqiReading(0, user.preferences.aqiScale).bands.map((b) => (
              <li key={b.label} className="inline-flex items-center gap-1.5">
                <span className={cn('h-2 w-2 rounded-full', TONE_STYLES[b.tone].dot)} aria-hidden="true" />
                {b.label}
              </li>
            ))}
          </ul>
        </CardHeader>
        <CardContent>
          {hours48.length === 0 ? (
            <Alert tone="info">No hourly data is available for this location.</Alert>
          ) : (
            <div role="radiogroup" aria-label="Hour" className="grid grid-cols-6 gap-1.5 sm:grid-cols-8 md:grid-cols-12">
              {hours48.map((pt, i) => {
                const reading = getAqiReading(useEu ? pt.euAqi : pt.usAqi, user.preferences.aqiScale);
                const tone = TONE_STYLES[reading.band.tone];
                const isSel = i === selectedIdx;
                return (
                  // biome-ignore lint/a11y/useSemanticElements: WAI-ARIA APG radio group (roving tabindex + arrow keys) on a styled button; equivalent semantics to a native radio
                  <button
                    key={pt.time}
                    ref={(el) => {
                      cellRefs.current[i] = el;
                    }}
                    type="button"
                    role="radio"
                    aria-checked={isSel}
                    tabIndex={isSel ? 0 : -1}
                    aria-label={`${pt.dateLabel || pt.hourLabel}: ${aqiLabel} ${reading.value}, ${reading.band.label}`}
                    onClick={() => setSelectedIdx(i)}
                    onKeyDown={(e) => onCellKey(e, i)}
                    className={cn(
                      'rounded-lg px-2 py-1.5 text-left transition-[box-shadow,transform] duration-150 hover:-translate-y-px',
                      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]',
                      tone.soft,
                      isSel && 'ring-2 ring-[var(--accent-primary)]'
                    )}
                  >
                    <span className="block text-[10px] leading-none text-slate-700 tabular-nums dark:text-slate-300">{pt.hourLabel}</span>
                    <span className={cn('mt-1 block text-xs font-semibold tabular-nums', tone.text)}>{reading.value}</span>
                  </button>
                );
              })}
            </div>
          )}

          {selected && selectedReading && (
            <div className="mt-5 flex flex-col gap-3 border-t border-slate-100 pt-4 lg:flex-row lg:items-center lg:justify-between dark:border-slate-800" aria-live="polite">
              <div>
                <p className="text-sm font-semibold text-slate-900 dark:text-white">
                  {selected.dateLabel || selected.hourLabel} ·{' '}
                  <span className={TONE_STYLES[selectedReading.band.tone].text}>{selectedReading.band.label}</span>
                </p>
                <p className="mt-0.5 text-[13px] text-slate-600 dark:text-slate-400">
                  {selected.pm25 <= 15
                    ? 'Clean hour: good for airing out and outdoor activity.'
                    : selected.pm25 <= 35
                    ? 'Moderate particles: keep vigorous exercise short if you are sensitive.'
                    : 'High particles: keep windows closed and filter indoor air.'}
                </p>
              </div>
              <dl className="grid grid-cols-3 gap-x-6 gap-y-1 text-[13px] sm:grid-cols-5">
                {(
                  [
                    ['PM2.5', selected.pm25],
                    ['PM10', selected.pm10],
                    ['NO₂', selected.no2],
                    ['O₃', selected.ozone],
                    ['Wind', formatSpeed(selected.windSpeedKmh ?? data.current.windSpeedKmh, user.preferences.distanceUnit)],
                  ] as Array<[string, string | number]>
                ).map(([k, v]) => (
                  <div key={k}>
                    <dt className="text-xs text-slate-500 dark:text-slate-400">{k}</dt>
                    <dd className="font-semibold tabular-nums text-slate-900 dark:text-slate-100">{v}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <Card aria-labelledby="week-title" className="xl:col-span-8">
          <CardHeader className="flex-col sm:flex-row sm:items-end">
            <div>
              <CardTitle id="week-title">7-day PM2.5</CardTitle>
              <CardDescription>Daily average and peak, optionally against another city.</CardDescription>
            </div>
            <Field label="Compare with" className="w-full sm:w-56">
              {(p) => (
                <Select {...p} value={compareName} onChange={(e) => setCompareName(e.target.value)}>
                  <option value="">No comparison</option>
                  {COMPARE_CITIES.filter((c) => c.name.toLowerCase() !== data.city.toLowerCase()).map((c) => (
                    <option key={c.name} value={c.name}>
                      {c.name}, {c.country}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </CardHeader>
          <CardContent>
            {compareError && (
              <Alert
                tone="danger"
                className="mb-4"
                action={
                  <Button size="sm" onClick={() => setCompareRetry((n) => n + 1)} disabled={compareLoading}>
                    Retry
                  </Button>
                }
              >
                {compareError}
              </Alert>
            )}
            <div className="h-[260px] w-full" role="img" aria-label="Bar chart of daily average and peak PM2.5 for the last 7 days">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={daily} margin={{ top: 8, right: 8, left: -12, bottom: 0 }} barGap={2}>
                  <CartesianGrid stroke={gridColor} vertical={false} />
                  <XAxis dataKey="dayLabel" tick={{ fontSize: 11, fill: axisColor }} axisLine={false} tickLine={false} tickMargin={8} />
                  <YAxis tick={{ fontSize: 11, fill: axisColor }} axisLine={false} tickLine={false} width={44} />
                  <Tooltip contentStyle={tooltipStyle} cursor={{ fill: isDark ? 'rgba(148,163,184,0.08)' : 'rgba(15,23,42,0.04)' }} isAnimationActive={false} />
                  <Bar dataKey="avgPm25" name={`${data.city} average`} fill="var(--accent-primary)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                  <Bar dataKey="maxPm25" name={`${data.city} peak`} fill={isDark ? '#475569' : '#cbd5e1'} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                  {compareAq && !compareLoading && (
                    <Bar dataKey="compareAvgPm25" name={`${compareAq.city} average`} fill="#d97706" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                  )}
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[480px] text-left text-[13px]">
                <caption className="sr-only">Daily air quality summary</caption>
                <thead className="text-xs text-slate-500 dark:text-slate-400">
                  <tr className="border-b border-slate-100 dark:border-slate-800">
                    <th scope="col" className="py-2 pr-3 font-medium">Day</th>
                    <th scope="col" className="px-3 py-2 font-medium">Main pollutant</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">PM2.5 min / avg / peak</th>
                    <th scope="col" className="py-2 pl-3 text-right font-medium">Avg {useEu ? 'EAQI' : 'AQI'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {data.dailyTrends.map((d) => (
                    <tr key={d.date}>
                      <th scope="row" className="whitespace-nowrap py-2.5 pr-3 font-medium text-slate-900 dark:text-white">
                        {d.dayLabel}
                        {d.isForecast && <span className="ml-2 text-xs font-normal text-slate-500 dark:text-slate-400">forecast</span>}
                      </th>
                      <td className="px-3 py-2.5 text-slate-600 dark:text-slate-400">{d.dominantPollutant}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-700 dark:text-slate-300">
                        {d.minPm25} / <strong className="text-slate-900 dark:text-white">{d.avgPm25}</strong> / {d.maxPm25}
                      </td>
                      <td className="py-2.5 pl-3 text-right font-semibold tabular-nums text-slate-900 dark:text-white">{useEu ? d.avgEuAqi : d.avgUsAqi}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>

        <PollutantsCard airQuality={data} className="xl:col-span-4" />
      </div>
    </div>
  );
}
