import React, { useEffect, useMemo, useState } from 'react';
import {
  Area,
  Bar,
  BarChart,
  Brush,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowDownRight,
  ArrowUpRight,
  Minus,
  RefreshCw,
  Wind,
} from 'lucide-react';
import { api } from '../lib/api';
import type { AirQualityData, CitySearchResult, HourlyAirPoint, UserAccount } from '../types';

interface AirTrendsViewProps {
  user: UserAccount;
  airQuality: AirQualityData | null;
  aqLoading: boolean;
  aqError: string | null;
  onRefreshAq: () => void;
}

type RangeMode = '24h' | '48h' | '7d';
type PollutantLayer = 'pm25' | 'pm10' | 'no2' | 'ozone' | 'aqi';

const COMPARE_CITIES: CitySearchResult[] = [
  { name: 'London', country: 'United Kingdom', latitude: 51.5072, longitude: -0.1276 },
  { name: 'Krakow', country: 'Poland', latitude: 50.0647, longitude: 19.945 },
  { name: 'Milan', country: 'Italy', latitude: 45.4642, longitude: 9.19 },
  { name: 'Salt Lake City', country: 'United States', latitude: 40.7608, longitude: -111.891 },
  { name: 'New Delhi', country: 'India', latitude: 28.6139, longitude: 77.209 },
  { name: 'Beijing', country: 'China', latitude: 39.9042, longitude: 116.4074 },
  { name: 'Lahore', country: 'Pakistan', latitude: 31.5204, longitude: 74.3587 },
];

const LAYER_CONFIG: Record<
  PollutantLayer,
  { label: string; color: string; unit: string; whoLimit?: number }
> = {
  pm25: { label: 'PM2.5', color: '#0d9488', unit: 'µg/m³', whoLimit: 15 },
  pm10: { label: 'PM10', color: '#2563eb', unit: 'µg/m³', whoLimit: 45 },
  no2: { label: 'NO₂', color: '#d97706', unit: 'µg/m³', whoLimit: 25 },
  ozone: { label: 'Ozone', color: '#7c3aed', unit: 'µg/m³', whoLimit: 100 },
  aqi: { label: 'AQI', color: '#e11d48', unit: 'AQI', whoLimit: 100 },
};

function getHeatmapCellStyle(usAqi: number): { bg: string; text: string; label: string } {
  if (usAqi <= 50) {
    return {
      bg: 'bg-emerald-500/20 dark:bg-emerald-500/25 border-emerald-500/35',
      text: 'text-emerald-900 dark:text-emerald-200',
      label: 'Good',
    };
  }
  if (usAqi <= 100) {
    return {
      bg: 'bg-amber-400/25 dark:bg-amber-500/25 border-amber-500/40',
      text: 'text-amber-950 dark:text-amber-200',
      label: 'Moderate',
    };
  }
  if (usAqi <= 150) {
    return {
      bg: 'bg-orange-500/25 dark:bg-orange-500/30 border-orange-500/45',
      text: 'text-orange-950 dark:text-orange-200',
      label: 'Sensitive',
    };
  }
  if (usAqi <= 200) {
    return {
      bg: 'bg-rose-500/30 dark:bg-rose-500/35 border-rose-500/50',
      text: 'text-rose-950 dark:text-rose-100',
      label: 'Unhealthy',
    };
  }
  if (usAqi <= 300) {
    return {
      bg: 'bg-red-700/35 dark:bg-red-700/45 border-red-700/60',
      text: 'text-red-950 dark:text-red-100',
      label: 'Very Unhealthy',
    };
  }
  return {
    bg: 'bg-red-900/45 dark:bg-red-900/60 border-red-800/70',
    text: 'text-red-950 dark:text-white',
    label: 'Hazardous',
  };
}

export function AirTrendsView({
  user,
  airQuality,
  aqLoading,
  aqError,
  onRefreshAq,
}: AirTrendsViewProps) {
  const [range, setRange] = useState<RangeMode>('48h');
  const [activeLayers, setActiveLayers] = useState<PollutantLayer[]>(['pm25', 'pm10']);
  const [showWindOverlay, setShowWindOverlay] = useState(true);
  const [selectedHourIdx, setSelectedHourIdx] = useState<number>(24);

  const [compareCityName, setCompareCityName] = useState<string>('');
  const [compareAq, setCompareAq] = useState<AirQualityData | null>(null);
  const [compareLoading, setCompareLoading] = useState(false);
  const [compareError, setCompareError] = useState<string | null>(null);

  const isDark = user.preferences.theme === 'dark';
  const useEuAqi = user.preferences.aqiScale === 'eu';
  const isCompact = user.preferences.density === 'compact';
  const padClass = isCompact ? 'p-4' : 'p-6';

  useEffect(() => {
    if (!airQuality?.hourly48?.length) return;
    setSelectedHourIdx((prev) => Math.min(prev, airQuality.hourly48.length - 1));
  }, [airQuality?.city, airQuality?.hourly48?.length]);

  useEffect(() => {
    if (!compareCityName) {
      setCompareAq(null);
      return;
    }
    const target = COMPARE_CITIES.find((c) => c.name === compareCityName);
    if (!target) return;

    let active = true;
    setCompareLoading(true);
    setCompareError(null);
    api
      .getAirQuality(target.latitude, target.longitude, target.name, target.country)
      .then((res) => {
        if (active) setCompareAq(res.airQuality);
      })
      .catch(() => {
        if (active) {
          setCompareAq(null);
          setCompareError(`Couldn't load ${target.name} for comparison. Try again shortly.`);
        }
      })
      .finally(() => {
        if (active) setCompareLoading(false);
      });

    return () => {
      active = false;
    };
  }, [compareCityName]);

  const toggleLayer = (layer: PollutantLayer) => {
    setActiveLayers((prev) => {
      if (prev.includes(layer)) {
        return prev.length > 1 ? prev.filter((l) => l !== layer) : prev;
      }
      return [...prev, layer];
    });
  };

  const chartSeries = useMemo(() => {
    if (!airQuality) return [];
    if (range === '24h') {
      return airQuality.hourly.map((pt) => ({
        label: pt.hourLabel,
        pm25: pt.pm25,
        pm10: pt.pm10,
        no2: pt.no2,
        ozone: pt.ozone,
        aqi: useEuAqi ? pt.euAqi : pt.usAqi,
        windSpeedKmh: pt.windSpeedKmh ?? airQuality.current.windSpeedKmh,
      }));
    }
    if (range === '48h') {
      return (airQuality.hourly48 || airQuality.hourly).map((pt) => ({
        label: pt.dateLabel || pt.hourLabel,
        pm25: pt.pm25,
        pm10: pt.pm10,
        no2: pt.no2,
        ozone: pt.ozone,
        aqi: useEuAqi ? pt.euAqi : pt.usAqi,
        windSpeedKmh: pt.windSpeedKmh ?? airQuality.current.windSpeedKmh,
      }));
    }
    return (airQuality.dailyTrends || []).map((d) => ({
      label: d.dayLabel,
      pm25: d.avgPm25,
      pm10: d.avgPm10 ?? d.avgPm25,
      no2: d.avgNo2,
      ozone: d.avgOzone,
      aqi: useEuAqi ? d.avgEuAqi : d.avgUsAqi,
      windSpeedKmh: airQuality.current.windSpeedKmh,
    }));
  }, [airQuality, range, useEuAqi]);

  const dailyComparisonData = useMemo(() => {
    if (!airQuality?.dailyTrends) return [];
    const compareMap = new Map((compareAq?.dailyTrends || []).map((d) => [d.date, d]));
    return airQuality.dailyTrends.map((d) => {
      const other = compareMap.get(d.date);
      return {
        ...d,
        compareAvgPm25: other ? other.avgPm25 : undefined,
      };
    });
  }, [airQuality, compareAq]);

  const selectedHour: HourlyAirPoint | null =
    airQuality?.hourly48?.[selectedHourIdx] ?? airQuality?.hourly?.[0] ?? null;

  const whoBreakdown = useMemo(() => {
    if (!airQuality) return [];
    const c = airQuality.current;
    return [
      { name: 'PM2.5 Fine Particulates', value: c.pm25, limit: 15, unit: 'µg/m³', basis: 'WHO 24h' },
      { name: 'PM10 Coarse Particulates', value: c.pm10, limit: 45, unit: 'µg/m³', basis: 'WHO 24h' },
      { name: 'Nitrogen Dioxide (NO₂)', value: c.no2, limit: 25, unit: 'µg/m³', basis: 'WHO 24h' },
      { name: 'Ground-Level Ozone (O₃)', value: c.ozone, limit: 100, unit: 'µg/m³', basis: 'WHO 8h' },
      { name: 'Sulphur Dioxide (SO₂)', value: c.so2, limit: 40, unit: 'µg/m³', basis: 'WHO 24h' },
    ];
  }, [airQuality]);

  const primaryWhoRef = activeLayers.includes('pm25')
    ? { value: 15, label: 'WHO 24h PM2.5 (15 µg/m³)' }
    : activeLayers.includes('pm10')
    ? { value: 45, label: 'WHO 24h PM10 (45 µg/m³)' }
    : activeLayers.includes('aqi')
    ? useEuAqi
      ? { value: 60, label: 'Poor EAQI (60)' }
      : { value: 100, label: 'Sensitive AQI (100)' }
    : null;

  if (aqError) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
        <p className="text-sm text-rose-700 dark:text-rose-300">{aqError}</p>
        <button
          type="button"
          onClick={onRefreshAq}
          className="mt-4 inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)]"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Retry Live Feed</span>
        </button>
      </div>
    );
  }

  if (aqLoading && !airQuality) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((k) => (
            <div
              key={k}
              className="h-28 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse"
            />
          ))}
        </div>
        <div className="h-[380px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse" />
      </div>
    );
  }

  if (!airQuality) return null;

  const summary = airQuality.trendSummary;
  const DirectionIcon =
    summary.direction === 'Improving'
      ? ArrowDownRight
      : summary.direction === 'Worsening'
      ? ArrowUpRight
      : Minus;

  const directionColor =
    summary.direction === 'Improving'
      ? 'text-emerald-700 dark:text-emerald-400'
      : summary.direction === 'Worsening'
      ? 'text-rose-700 dark:text-rose-400'
      : 'text-slate-700 dark:text-slate-300';

  const tooltipStyles = {
    backgroundColor: isDark ? '#0f172a' : '#ffffff',
    borderColor: isDark ? '#1e293b' : '#e2e8f0',
    borderRadius: '8px',
    fontSize: '12px',
    color: isDark ? '#f8fafc' : '#0f172a',
  };

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            Visualized Air Quality Trends · {airQuality.city}
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
            7-day historical &amp; forecast pollutant trajectories, wind dispersion correlation, and
            48-hour smog intensity map.
          </p>
        </div>

        <button
          type="button"
          onClick={onRefreshAq}
          disabled={aqLoading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${aqLoading ? 'animate-spin' : ''}`} />
          <span>Refresh Data</span>
        </button>
      </div>

      {/* 4-Column Trend Intelligence KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl ${padClass}`}>
          <p className="text-xs text-slate-500 dark:text-slate-400">24h PM2.5 Trajectory</p>
          <div className={`flex items-center gap-1.5 mt-1 ${directionColor}`}>
            <DirectionIcon className="w-5 h-5 shrink-0" />
            <span className="font-mono text-2xl font-semibold tabular-nums">
              {summary.pm25DeltaPct > 0 ? `+${summary.pm25DeltaPct}%` : `${summary.pm25DeltaPct}%`}
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {summary.direction} vs previous 24h
          </p>
        </div>

        <div className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl ${padClass}`}>
          <p className="text-xs text-slate-500 dark:text-slate-400">WHO 24h Guideline Ratio</p>
          <p className="font-mono text-2xl font-semibold text-slate-900 dark:text-white tabular-nums mt-1">
            {summary.whoPm25Ratio.toFixed(1)}×
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Current {airQuality.current.pm25} µg/m³ vs 15 µg/m³ limit
          </p>
        </div>

        <div className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl ${padClass}`}>
          <p className="text-xs text-slate-500 dark:text-slate-400">Next 24h Smog Peak</p>
          <p className="font-mono text-2xl font-semibold text-rose-700 dark:text-rose-400 tabular-nums mt-1">
            {summary.peakPm25} <span className="text-xs font-normal text-slate-500">µg/m³</span>
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 font-mono tabular-nums">
            Expected around {summary.peakHourLabel}
          </p>
        </div>

        <div className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl ${padClass}`}>
          <p className="text-xs text-slate-500 dark:text-slate-400">Cleanest Air Window</p>
          <p className="font-mono text-2xl font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums mt-1">
            {summary.cleanestPm25} <span className="text-xs font-normal text-slate-500">µg/m³</span>
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 font-mono tabular-nums">
            Lowest near {summary.cleanestHourLabel}
          </p>
        </div>
      </div>

      {/* Interactive Multi-Pollutant & Wind Dispersion Explorer */}
      <div className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl ${padClass}`}>
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 mb-5">
          <div>
            <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              Multi-Pollutant &amp; Wind Dispersion Explorer
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Compare particulates and gases against wind speed to spot winter thermal inversions.
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg self-start">
            {(
              [
                { id: '24h', label: '24h Forecast' },
                { id: '48h', label: '48h Timeline' },
                { id: '7d', label: '7-Day Daily' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setRange(opt.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  range === opt.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Pollutant Layer & Wind Toggles */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 mb-5 border-b border-slate-200 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2">
            {(Object.keys(LAYER_CONFIG) as PollutantLayer[]).map((key) => {
              const cfg = LAYER_CONFIG[key];
              const active = activeLayers.includes(key);
              const label = key === 'aqi' ? (useEuAqi ? 'EU AQI' : 'US AQI') : cfg.label;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => toggleLayer(key)}
                  className={`inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 border-slate-900 dark:border-slate-100'
                      : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <span
                    className="w-2.5 h-2.5 rounded-sm shrink-0"
                    style={{ backgroundColor: cfg.color }}
                  />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>

          {range !== '7d' && (
            <button
              type="button"
              onClick={() => setShowWindOverlay((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                showWindOverlay
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--accent-strong)]'
                  : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Wind className="w-3.5 h-3.5" />
              <span>Wind Overlay (km/h)</span>
            </button>
          )}
        </div>

        <div className="h-[340px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chartSeries} margin={{ top: 10, right: 12, left: -8, bottom: 4 }}>
              <defs>
                <linearGradient id="pm25Grad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#0d9488" stopOpacity={0.28} />
                  <stop offset="95%" stopColor="#0d9488" stopOpacity={0.02} />
                </linearGradient>
                <linearGradient id="pm10Grad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#2563eb" stopOpacity={0.2} />
                  <stop offset="95%" stopColor="#2563eb" stopOpacity={0.01} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.2)" />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 11, fill: '#94a3b8' }}
                axisLine={false}
                tickLine={false}
                minTickGap={24}
              />
              <YAxis
                yAxisId="left"
                tick={{ fontSize: 11, fill: '#94a3b8' }}
                axisLine={false}
                tickLine={false}
              />
              {showWindOverlay && range !== '7d' && (
                <YAxis
                  yAxisId="right"
                  orientation="right"
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  axisLine={false}
                  tickLine={false}
                  unit=" km/h"
                />
              )}
              <Tooltip contentStyle={tooltipStyles} />

              {primaryWhoRef && (
                <ReferenceLine
                  yAxisId="left"
                  y={primaryWhoRef.value}
                  stroke="#dc2626"
                  strokeDasharray="4 4"
                  label={{
                    value: primaryWhoRef.label,
                    position: 'insideTopRight',
                    fill: isDark ? '#fca5a5' : '#b91c1c',
                    fontSize: 11,
                  }}
                />
              )}

              {activeLayers.includes('pm25') && (
                <Area
                  yAxisId="left"
                  type="monotone"
                  dataKey="pm25"
                  name="PM2.5 (µg/m³)"
                  stroke={LAYER_CONFIG.pm25.color}
                  strokeWidth={2.2}
                  fill="url(#pm25Grad)"
                />
              )}
              {activeLayers.includes('pm10') && (
                <Area
                  yAxisId="left"
                  type="monotone"
                  dataKey="pm10"
                  name="PM10 (µg/m³)"
                  stroke={LAYER_CONFIG.pm10.color}
                  strokeWidth={1.8}
                  fill="url(#pm10Grad)"
                />
              )}
              {activeLayers.includes('no2') && (
                <Line
                  yAxisId="left"
                  type="monotone"
                  dataKey="no2"
                  name="NO₂ (µg/m³)"
                  stroke={LAYER_CONFIG.no2.color}
                  strokeWidth={2}
                  dot={false}
                />
              )}
              {activeLayers.includes('ozone') && (
                <Line
                  yAxisId="left"
                  type="monotone"
                  dataKey="ozone"
                  name="Ozone (µg/m³)"
                  stroke={LAYER_CONFIG.ozone.color}
                  strokeWidth={2}
                  dot={false}
                />
              )}
              {activeLayers.includes('aqi') && (
                <Line
                  yAxisId="left"
                  type="monotone"
                  dataKey="aqi"
                  name={useEuAqi ? 'EU AQI' : 'US AQI'}
                  stroke={LAYER_CONFIG.aqi.color}
                  strokeWidth={2}
                  dot={false}
                />
              )}
              {showWindOverlay && range !== '7d' && (
                <Line
                  yAxisId="right"
                  type="monotone"
                  dataKey="windSpeedKmh"
                  name="Wind Speed (km/h)"
                  stroke={isDark ? '#94a3b8' : '#475569'}
                  strokeWidth={1.5}
                  strokeDasharray="5 4"
                  dot={false}
                />
              )}

              {range === '48h' && chartSeries.length > 16 && (
                <Brush
                  dataKey="label"
                  height={24}
                  stroke="var(--accent-primary)"
                  fill={isDark ? '#0f172a' : '#f8fafc'}
                  travellerWidth={8}
                />
              )}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* 48-Hour Smog Intensity Matrix (Interactive Heatmap) */}
      <div className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl ${padClass} space-y-5`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              48-Hour Smog Intensity Matrix
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Select any hour cell (past 24h on top, next 24h forecast below) to inspect full pollutant readings.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500/40" /> Good
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-amber-400/50" /> Moderate
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-orange-500/50" /> Sensitive
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-rose-500/60" /> Unhealthy
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-red-800/75" /> Severe
            </span>
          </div>
        </div>

        <div className="grid grid-cols-6 sm:grid-cols-8 md:grid-cols-12 gap-1.5">
          {(airQuality.hourly48 || airQuality.hourly).map((pt, idx) => {
            const style = getHeatmapCellStyle(pt.usAqi);
            const isSelected = idx === selectedHourIdx;
            const displayVal = useEuAqi ? pt.euAqi : pt.usAqi;
            return (
              <button
                key={`${pt.time}-${idx}`}
                type="button"
                onClick={() => setSelectedHourIdx(idx)}
                className={`p-2 rounded-md border text-left transition-transform hover:scale-[1.03] focus:outline-none ${style.bg} ${
                  isSelected ? 'ring-2 ring-[var(--accent-primary)] ring-offset-1 dark:ring-offset-slate-900' : ''
                }`}
              >
                <div className="text-[10px] font-mono text-slate-600 dark:text-slate-300 tabular-nums leading-none">
                  {pt.hourLabel}
                </div>
                <div className={`font-mono text-xs font-semibold tabular-nums mt-1 ${style.text}`}>
                  {displayVal}
                </div>
              </button>
            );
          })}
        </div>

        {selectedHour && (
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <p className="text-xs font-medium text-[var(--accent-primary)] font-mono tabular-nums">
                Selected Hour · {selectedHour.dateLabel || selectedHour.hourLabel} ·{' '}
                {getHeatmapCellStyle(selectedHour.usAqi).label} Air Quality
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                {selectedHour.pm25 <= 15
                  ? 'Clean window suitable for cross-ventilation and outdoor movement.'
                  : selectedHour.pm25 <= 35
                  ? 'Moderate fine dust; sensitive households should keep vigorous cardio brief.'
                  : 'Elevated winter particulate buildup; keep windows sealed and run indoor HEPA filtration.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-5 font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
              <span>PM2.5: <strong>{selectedHour.pm25}</strong> µg/m³</span>
              <span>PM10: <strong>{selectedHour.pm10}</strong> µg/m³</span>
              <span>NO₂: <strong>{selectedHour.no2}</strong> µg/m³</span>
              <span>O₃: <strong>{selectedHour.ozone}</strong> µg/m³</span>
              <span>Wind: <strong>{selectedHour.windSpeedKmh ?? airQuality.current.windSpeedKmh}</strong> km/h</span>
            </div>
          </div>
        )}
      </div>

      {/* Bottom Split: 7-Day Daily Peak vs Avg + WHO Ratio & City Benchmark */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* 7-Day Daily Bar Visualizer + Summary Table */}
        <div className={`xl:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl ${padClass} space-y-5`}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                7-Day PM2.5 Average vs. Peak
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Track multi-day winter haze accumulation and compare against another city.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <label htmlFor="compare-city-select" className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                Compare:
              </label>
              <select
                id="compare-city-select"
                value={compareCityName}
                onChange={(e) => setCompareCityName(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-800 dark:text-slate-200"
              >
                <option value="">None</option>
                {COMPARE_CITIES.filter(
                  (c) => c.name.toLowerCase() !== airQuality.city.toLowerCase()
                ).map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name} ({c.country})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {compareError && (
            <p role="alert" className="text-xs text-rose-700 dark:text-rose-300">
              {compareError}
            </p>
          )}

          <div className="h-[250px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={dailyComparisonData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.2)" />
                <XAxis
                  dataKey="dayLabel"
                  tick={{ fontSize: 11, fill: '#94a3b8' }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: '#94a3b8' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip contentStyle={tooltipStyles} />
                <Bar
                  dataKey="avgPm25"
                  name={`${airQuality.city} Avg PM2.5 (µg/m³)`}
                  fill="var(--accent-primary)"
                  radius={[4, 4, 0, 0]}
                />
                <Bar
                  dataKey="maxPm25"
                  name={`${airQuality.city} Peak PM2.5 (µg/m³)`}
                  fill={isDark ? '#475569' : '#cbd5e1'}
                  radius={[4, 4, 0, 0]}
                />
                {compareAq && !compareLoading && compareAq.city.toLowerCase() === compareCityName.toLowerCase() && (
                  <Bar
                    dataKey="compareAvgPm25"
                    name={`${compareAq.city} Avg PM2.5 (µg/m³)`}
                    fill="#d97706"
                    radius={[4, 4, 0, 0]}
                  />
                )}
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="overflow-x-auto pt-2 border-t border-slate-200 dark:border-slate-800">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="text-xs font-medium text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <th className="py-2 pr-3">Day</th>
                  <th className="py-2 px-3">Dominant</th>
                  <th className="py-2 px-3 text-right">Min / Avg / Peak PM2.5</th>
                  <th className="py-2 pl-3 text-right">Avg {useEuAqi ? 'EAQI' : 'AQI'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {airQuality.dailyTrends.map((d) => (
                  <tr key={d.date}>
                    <td className="py-2.5 pr-3 font-medium text-slate-900 dark:text-white whitespace-nowrap">
                      {d.dayLabel}
                      {d.isForecast && (
                        <span className="ml-1.5 text-[11px] text-[var(--accent-primary)] font-normal">
                          Forecast
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400">
                      {d.dominantPollutant} · {d.riskLevel}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {d.minPm25} / <strong>{d.avgPm25}</strong> / {d.maxPm25} µg/m³
                    </td>
                    <td className="py-2.5 pl-3 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                      {useEuAqi ? d.avgEuAqi : d.avgUsAqi}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Right Panel: WHO Pollutant Guideline Ratio Breakdown */}
        <div className={`xl:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl ${padClass} space-y-5`}>
          <div>
            <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              Pollutant Mix vs. WHO Guidelines
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Live concentrations in {airQuality.city} indexed against World Health Organization
              2021 short-term safety thresholds.
            </p>
          </div>

          <div className="space-y-4">
            {whoBreakdown.map((item) => {
              const ratio = item.value / item.limit;
              const pct = Math.min(100, Math.round(ratio * 50)); // 100% bar at 2x limit
              const barColor =
                ratio <= 1
                  ? 'bg-emerald-600 dark:bg-emerald-500'
                  : ratio <= 2.5
                  ? 'bg-amber-500'
                  : 'bg-rose-600 dark:bg-rose-500';
              const statusText =
                ratio <= 1
                  ? 'Within WHO limit'
                  : `${ratio.toFixed(1)}× WHO limit`;

              return (
                <div key={item.name} className="space-y-1.5">
                  <div className="flex items-baseline justify-between gap-2 text-xs">
                    <span className="font-medium text-slate-800 dark:text-slate-200">
                      {item.name}
                    </span>
                    <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      <strong className="text-slate-900 dark:text-white">{item.value}</strong> /{' '}
                      {item.limit} {item.unit}
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                      style={{ width: `${Math.max(4, pct)}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                    <span>{item.basis} threshold</span>
                    <span className="font-mono tabular-nums">{statusText}</span>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            <strong className="text-slate-900 dark:text-white">How to read winter inversions:</strong>{' '}
            When the dashed wind-speed line drops below <span className="font-mono">8 km/h</span>{' '}
            overnight, cold air traps residential heating and exhaust particles near ground level,
            causing PM2.5 and NO₂ curves to surge until midday warming disperses them.
          </div>
        </div>
      </div>
    </div>
  );
}
