import { useId, useMemo, useState } from 'react';
import { ChevronDown, LineChart } from 'lucide-react';
import { Area, AreaChart, CartesianGrid, ReferenceArea, ReferenceDot, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { cn } from '../../lib/cn';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { SegmentedControl } from '../ui/segmented-control';
import type { AirQualityData, AqiScale } from '../../types';

type Metric = 'pm25' | 'aqi';

interface ForecastCardProps {
  airQuality: AirQualityData;
  aqiScale: AqiScale;
  isDark: boolean;
  onOpenTrends: () => void;
  className?: string;
}

interface Point {
  hour: string;
  value: number;
}

function ChartTooltip({ active, payload, label, unit }: { active?: boolean; payload?: Array<{ value: number }>; label?: string; unit: string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 shadow-md dark:border-slate-700 dark:bg-slate-900">
      <p className="text-xs text-slate-500 dark:text-slate-400">{label}</p>
      <p className="text-sm font-semibold text-slate-900 tabular-nums dark:text-white">
        {payload[0].value} <span className="font-normal text-slate-500 dark:text-slate-400">{unit}</span>
      </p>
    </div>
  );
}

export function ForecastCard({ airQuality, aqiScale, isDark, onOpenTrends, className }: ForecastCardProps) {
  const [metric, setMetric] = useState<Metric>('pm25');
  const [showTable, setShowTable] = useState(false);
  const tableId = useId();
  const aqiLabel = aqiScale === 'eu' ? 'EU AQI' : 'US AQI';
  const unit = metric === 'pm25' ? 'µg/m³' : aqiLabel;

  const data: Point[] = useMemo(
    () =>
      airQuality.hourly.map((p) => ({
        hour: p.hourLabel,
        value: metric === 'pm25' ? p.pm25 : aqiScale === 'eu' ? p.euAqi : p.usAqi,
      })),
    [airQuality.hourly, metric, aqiScale]
  );

  const peak = data.reduce<Point | null>((best, p) => (!best || p.value > best.value ? p : best), null);
  const low = data.reduce<Point | null>((best, p) => (!best || p.value < best.value ? p : best), null);
  const win = airQuality.bestVentilationWindow;
  const hours = new Set(data.map((d) => d.hour));
  const showWindow = hours.has(win.startHour);
  const windowEnd = hours.has(win.endHour) ? win.endHour : data[data.length - 1]?.hour;

  const axisColor = isDark ? '#94a3b8' : '#64748b';
  const gridColor = isDark ? 'rgba(148,163,184,0.12)' : 'rgba(15,23,42,0.06)';
  const summary =
    peak && low
      ? `Over the next 24 hours, ${metric === 'pm25' ? 'PM2.5' : aqiLabel} peaks at ${peak.value} around ${peak.hour} and is lowest at ${low.value} around ${low.hour}. Best time to ventilate: ${win.startHour} to ${win.endHour}.`
      : '';

  return (
    <Card aria-labelledby="forecast-title" className={className}>
      <CardHeader className="flex-col sm:flex-row sm:items-center">
        <div>
          <CardTitle id="forecast-title">Next 24 hours</CardTitle>
          <CardDescription>Plan outdoor time and ventilation around the cleanest hours.</CardDescription>
        </div>
        <SegmentedControl
          label="Forecast metric"
          value={metric}
          onChange={setMetric}
          options={[
            { value: 'pm25', label: 'PM2.5' },
            { value: 'aqi', label: aqiLabel },
          ]}
        />
      </CardHeader>

      <CardContent>
        {data.length === 0 ? (
          <div className="flex h-[240px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-200 text-center dark:border-slate-700">
            <LineChart className="h-5 w-5 text-slate-400" aria-hidden="true" />
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">No hourly forecast available</p>
            <p className="max-w-xs text-[13px] text-slate-500 dark:text-slate-400">Open-Meteo didn’t return forecast hours for this location. Current readings are still up to date.</p>
          </div>
        ) : (
          <>
            {/* At-a-glance facts */}
            <dl className="mb-4 grid grid-cols-3 gap-2 sm:gap-3">
              {[
                { label: 'Peak', value: peak ? `${peak.value}` : '—', sub: peak?.hour ?? '', tone: 'text-red-700 dark:text-red-400' },
                { label: 'Cleanest', value: low ? `${low.value}` : '—', sub: low?.hour ?? '', tone: 'text-emerald-700 dark:text-emerald-400' },
                { label: 'Ventilate', value: win.startHour, sub: `until ${win.endHour}`, tone: 'text-slate-900 dark:text-white' },
              ].map((s) => (
                <div key={s.label} className="rounded-xl bg-slate-50 px-3 py-2.5 dark:bg-slate-800/60">
                  <dt className="text-xs text-slate-500 dark:text-slate-400">{s.label}</dt>
                  <dd className="mt-0.5 flex items-baseline gap-1.5">
                    <span className={cn('text-[15px] font-semibold tabular-nums', s.tone)}>{s.value}</span>
                    <span className="text-xs text-slate-500 tabular-nums dark:text-slate-400">{s.sub}</span>
                  </dd>
                </div>
              ))}
            </dl>

            <div className="h-[240px] w-full" role="img" aria-label={summary}>
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={data} margin={{ top: 12, right: 8, left: -16, bottom: 0 }}>
                  <defs>
                    <linearGradient id="forecastFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="var(--accent-primary)" stopOpacity={0.22} />
                      <stop offset="100%" stopColor="var(--accent-primary)" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke={gridColor} vertical={false} />
                  {showWindow && windowEnd && (
                    <ReferenceArea x1={win.startHour} x2={windowEnd} fill={isDark ? '#34d399' : '#10b981'} fillOpacity={0.1} ifOverflow="extendDomain" />
                  )}
                  <XAxis dataKey="hour" tick={{ fontSize: 11, fill: axisColor }} axisLine={false} tickLine={false} interval={2} tickMargin={8} />
                  <YAxis tick={{ fontSize: 11, fill: axisColor }} axisLine={false} tickLine={false} width={44} allowDecimals={false} />
                  <Tooltip
                    content={<ChartTooltip unit={unit} />}
                    cursor={{ stroke: axisColor, strokeDasharray: '3 3' }}
                    isAnimationActive={false}
                  />
                  <Area
                    type="monotone"
                    dataKey="value"
                    stroke="var(--accent-primary)"
                    strokeWidth={2}
                    fill="url(#forecastFill)"
                    // No draw-in animation: resizes/rotation would otherwise restart it and briefly show an empty chart
                    isAnimationActive={false}
                    activeDot={{ r: 4, strokeWidth: 2, stroke: isDark ? '#0f172a' : '#fff' }}
                  />
                  {peak && <ReferenceDot x={peak.hour} y={peak.value} r={4} fill="#ef4444" stroke={isDark ? '#0f172a' : '#fff'} strokeWidth={2} />}
                </AreaChart>
              </ResponsiveContainer>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <p className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400" aria-hidden="true">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500/25" /> Best ventilation window
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-red-500" /> Peak
                </span>
              </p>
              <div className="flex items-center gap-4">
                <button
                  type="button"
                  aria-expanded={showTable}
                  aria-controls={tableId}
                  onClick={() => setShowTable((v) => !v)}
                  className="inline-flex items-center gap-1 rounded text-[13px] font-medium text-slate-600 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] dark:text-slate-300 dark:hover:text-white"
                >
                  Hourly values
                  <ChevronDown className={cn('h-3.5 w-3.5 transition-transform duration-150', showTable && 'rotate-180')} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={onOpenTrends}
                  className="rounded text-[13px] font-medium text-[var(--accent-strong)] underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                >
                  7-day trends
                </button>
              </div>
            </div>

            {showTable && (
              <div id={tableId} className="mt-3 max-h-64 overflow-auto rounded-xl border border-slate-100 dark:border-slate-800">
                <table className="w-full text-left text-[13px]">
                  <caption className="sr-only">Hourly {metric === 'pm25' ? 'PM2.5' : aqiLabel} forecast</caption>
                  <thead className="sticky top-0 bg-slate-50 text-xs text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                    <tr>
                      <th scope="col" className="px-4 py-2 font-medium">Hour</th>
                      <th scope="col" className="px-4 py-2 text-right font-medium">{metric === 'pm25' ? 'PM2.5 (µg/m³)' : aqiLabel}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {data.map((d) => (
                      <tr key={d.hour}>
                        <td className="px-4 py-1.5 text-slate-600 tabular-nums dark:text-slate-300">{d.hour}</td>
                        <td className="px-4 py-1.5 text-right font-medium text-slate-900 tabular-nums dark:text-slate-100">{d.value}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
