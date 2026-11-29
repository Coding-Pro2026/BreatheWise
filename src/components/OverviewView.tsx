import React, { useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowRight,
  Compass,
  Droplets,
  MapPin,
  RefreshCw,
  Search,
  Sparkles,
  Thermometer,
  Wind,
} from 'lucide-react';
import { api, formatSpeed, formatTemp, getRiskStyle } from '../lib/api';
import type { AirQualityData, CitySearchResult, UserAccount } from '../types';
import heroImage from '../assets/images/hero_winter_skyline_1795952689925.jpg';

interface OverviewViewProps {
  user: UserAccount;
  airQuality: AirQualityData | null;
  aqLoading: boolean;
  aqError: string | null;
  currentRank: number | null;
  onRefreshAq: () => void;
  onSelectCity: (city: CitySearchResult) => Promise<void>;
  onNavigate: (tab: 'trends' | 'assistant' | 'community' | 'fitness' | 'social' | 'settings') => void;
}

const QUICK_CITIES: CitySearchResult[] = [
  { name: 'New Delhi', admin1: 'Delhi', country: 'India', latitude: 28.6139, longitude: 77.209 },
  { name: 'Lahore', admin1: 'Punjab', country: 'Pakistan', latitude: 31.5204, longitude: 74.3587 },
  { name: 'Krakow', admin1: 'Lesser Poland', country: 'Poland', latitude: 50.0647, longitude: 19.945 },
  { name: 'Milan', admin1: 'Lombardy', country: 'Italy', latitude: 45.4642, longitude: 9.19 },
  { name: 'Salt Lake City', admin1: 'Utah', country: 'United States', latitude: 40.7608, longitude: -111.891 },
  { name: 'Beijing', admin1: 'Beijing', country: 'China', latitude: 39.9042, longitude: 116.4074 },
];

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
  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState<CitySearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [showDropdown, setShowDropdown] = useState(false);
  const [chartMetric, setChartMetric] = useState<'pm25' | 'aqi'>('pm25');
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [savingCity, setSavingCity] = useState(false);
  const [cityError, setCityError] = useState<string | null>(null);

  const isCompact = user.preferences.density === 'compact';
  const padClass = isCompact ? 'p-4' : 'p-6';

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setSearchResults([]);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const { cities } = await api.searchCities(trimmed);
        if (!cancelled) setSearchResults(cities);
      } catch {
        if (!cancelled) setSearchResults([]);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 300);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  const handleCityPick = async (city: CitySearchResult) => {
    if (savingCity) return;
    setShowDropdown(false);
    setQuery('');
    setCityError(null);
    setSavingCity(true);
    try {
      await onSelectCity(city);
    } catch (err) {
      setCityError(err instanceof Error ? err.message : 'Unable to switch city right now.');
    } finally {
      setSavingCity(false);
    }
  };

  const activeAqiValue = airQuality
    ? user.preferences.aqiScale === 'eu'
      ? airQuality.current.euAqi
      : airQuality.current.usAqi
    : 0;
  const activeAqiLabel = user.preferences.aqiScale === 'eu' ? 'European AQI' : 'US AQI';
  const riskStyle = airQuality ? getRiskStyle(airQuality.riskLevel) : null;

  return (
    <div className="space-y-6">
      {/* Location & Quick Switch Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            maxLength={80}
            aria-label="Search for a city"
            onKeyDown={(e) => {
              if (e.key === 'Escape') setShowDropdown(false);
              if (e.key === 'Enter' && searchResults.length > 0) {
                e.preventDefault();
                handleCityPick(searchResults[0]);
              }
            }}
            onFocus={() => setShowDropdown(true)}
            onBlur={() => setTimeout(() => setShowDropdown(false), 180)}
            onChange={(e) => {
              setQuery(e.target.value);
              setShowDropdown(true);
            }}
            placeholder="Search any city worldwide (e.g. Delhi, Krakow, Salt Lake City)..."
            className="w-full pl-10 pr-4 py-2.5 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[var(--accent-ring)] focus:border-[var(--accent-primary)]"
          />

          {showDropdown && (query.trim().length >= 2 || searchResults.length > 0) && (
            <div className="absolute z-30 mt-1.5 w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg shadow-lg overflow-hidden">
              {searching ? (
                <div className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400">
                  Searching locations...
                </div>
              ) : searchResults.length === 0 ? (
                <div className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400">
                  No matching cities found.
                </div>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800 max-h-64 overflow-y-auto">
                  {searchResults.map((c) => (
                    <li key={`${c.name}-${c.latitude}-${c.longitude}`}>
                      <button
                        type="button"
                        onMouseDown={() => handleCityPick(c)}
                        className="w-full text-left px-4 py-2.5 text-sm hover:bg-slate-50 dark:hover:bg-slate-800/70 flex items-center justify-between gap-2 transition-colors"
                      >
                        <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                          {c.name}
                          {c.admin1 ? `, ${c.admin1}` : ''}
                        </span>
                        <span className="text-xs text-slate-500 dark:text-slate-400 shrink-0">
                          {c.country}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pb-1 lg:pb-0">
          <span className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0 mr-1">
            Winter hotspots:
          </span>
          {QUICK_CITIES.map((city) => {
            const active = user.profile.city.toLowerCase() === city.name.toLowerCase();
            return (
              <button
                key={city.name}
                type="button"
                disabled={savingCity}
                onClick={() => handleCityPick(city)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[var(--accent-primary)] text-white'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {city.name}
              </button>
            );
          })}
        </div>
      </div>

      {cityError && (
        <div role="alert" className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
          {cityError}
        </div>
      )}

      {/* Main Hero Atmospheric Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div
          className={`lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl ${padClass} flex flex-col justify-between`}
        >
          <div>
            <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
              <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                <MapPin className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {user.profile.city}
                </span>
                <span aria-hidden="true">·</span>
                <span>{user.profile.neighborhood}</span>
                {airQuality && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      Updated {new Date(airQuality.fetchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </>
                )}
              </div>

              <button
                type="button"
                onClick={onRefreshAq}
                disabled={aqLoading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${aqLoading ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            </div>

            {aqError ? (
              <div className="p-4 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-sm text-rose-700 dark:text-rose-300">
                {aqError}
              </div>
            ) : aqLoading && !airQuality ? (
              <div className="space-y-4 py-6">
                <div className="h-14 w-48 bg-slate-100 dark:bg-slate-800 rounded animate-pulse" />
                <div className="h-4 w-3/4 bg-slate-100 dark:bg-slate-800 rounded animate-pulse" />
                <div className="grid grid-cols-4 gap-3 pt-4">
                  {[1, 2, 3, 4].map((k) => (
                    <div key={k} className="h-16 bg-slate-100 dark:bg-slate-800 rounded animate-pulse" />
                  ))}
                </div>
              </div>
            ) : airQuality && riskStyle ? (
              <>
                <div className="flex flex-wrap items-end justify-between gap-6 pb-6 border-b border-slate-200 dark:border-slate-800">
                  <div>
                    <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                      {activeAqiLabel}
                    </p>
                    <div className="flex items-baseline gap-4">
                      <span className="font-mono text-5xl sm:text-6xl font-semibold tracking-tight text-slate-900 dark:text-white tabular-nums">
                        {activeAqiValue}
                      </span>
                      <span className={`text-base font-semibold ${riskStyle.textClass}`}>
                        {airQuality.riskLevel} Air Quality
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-5 text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
                    <div className="flex items-center gap-1.5">
                      <Thermometer className="w-4 h-4 text-slate-400" />
                      <span>{formatTemp(airQuality.current.temperatureC, user.preferences.tempUnit)}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Droplets className="w-4 h-4 text-slate-400" />
                      <span>{airQuality.current.humidityPct}% RH</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Wind className="w-4 h-4 text-slate-400" />
                      <span>{formatSpeed(airQuality.current.windSpeedKmh, user.preferences.distanceUnit)}</span>
                    </div>
                  </div>
                </div>

                <p className="text-sm text-slate-700 dark:text-slate-300 mt-4 leading-relaxed">
                  {riskStyle.summary}
                </p>

                {/* Pollutants Strip (Flat hairline dividers, tabular numbers) */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mt-6 pt-5 border-t border-slate-200 dark:border-slate-800">
                  <div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">PM2.5 Fine</p>
                    <p className="font-mono text-xl font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5">
                      {airQuality.current.pm25}
                      <span className="text-xs font-normal text-slate-500 ml-1">µg/m³</span>
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">PM10 Coarse</p>
                    <p className="font-mono text-xl font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5">
                      {airQuality.current.pm10}
                      <span className="text-xs font-normal text-slate-500 ml-1">µg/m³</span>
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">Nitrogen Dioxide</p>
                    <p className="font-mono text-xl font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5">
                      {airQuality.current.no2}
                      <span className="text-xs font-normal text-slate-500 ml-1">µg/m³</span>
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">Ground Ozone</p>
                    <p className="font-mono text-xl font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5">
                      {airQuality.current.ozone}
                      <span className="text-xs font-normal text-slate-500 ml-1">µg/m³</span>
                    </p>
                  </div>
                </div>
              </>
            ) : null}
          </div>

          {airQuality && (
            <div className="mt-6 pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                <span className="font-semibold text-slate-900 dark:text-white">
                  Best ventilation window ({airQuality.bestVentilationWindow.startHour}–
                  {airQuality.bestVentilationWindow.endHour}):
                </span>{' '}
                {airQuality.bestVentilationWindow.guidance}
              </div>
              <button
                type="button"
                onClick={() => onNavigate('assistant')}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] transition-colors whitespace-nowrap shrink-0"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Build AI Plan</span>
              </button>
            </div>
          )}
        </div>

        {/* Right Editorial Spotlight Panel */}
        <div className="lg:col-span-5 relative rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 min-h-[280px] flex flex-col justify-end bg-slate-900">
          {!heroImgFailed ? (
            <img
              src={heroImage}
              alt="Winter urban horizon"
              referrerPolicy="no-referrer"
              onError={() => setHeroImgFailed(true)}
              className="absolute inset-0 w-full h-full object-cover"
            />
          ) : (
            <div className="absolute inset-0 bg-gradient-to-br from-slate-800 to-teal-950" />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/50 to-slate-950/15" />

          <div className="relative z-10 p-6 text-white space-y-4">
            <div className="text-xs text-teal-200 font-medium">
              Household Profile · {user.profile.householdSize} Members ·{' '}
              {user.profile.hasAirPurifier ? 'HEPA Equipped' : 'No Purifier Configured'}
            </div>
            <h2 className="font-display text-2xl font-bold leading-snug" style={{ textWrap: 'balance' }}>
              Turn today’s air reading into a low-emission family routine.
            </h2>
            <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
              Our AI advisor pairs live {user.profile.city} particulate trends with your commute,
              cooking setup, and respiratory sensitivity to cut daily exposure.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => onNavigate('assistant')}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-950 bg-white rounded-lg hover:bg-slate-100 transition-colors whitespace-nowrap"
              >
                <span>Open GenAI Assistant</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('fitness')}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white border border-white/30 rounded-lg hover:bg-white/10 transition-colors whitespace-nowrap"
              >
                <Compass className="w-3.5 h-3.5" />
                <span>Check Workout Load</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* 4-Column Personal & Community Impact KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl ${padClass}`}>
          <p className="text-xs text-slate-500 dark:text-slate-400">Clean-Air Points</p>
          <p className="font-mono text-2xl font-semibold text-slate-900 dark:text-white tabular-nums mt-1">
            {user.points.toLocaleString()}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {user.completedChallengesCount} actions logged
          </p>
        </div>

        <div className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl ${padClass}`}>
          <p className="text-xs text-slate-500 dark:text-slate-400">Community Rank</p>
          <p className="font-mono text-2xl font-semibold text-slate-900 dark:text-white tabular-nums mt-1">
            {user.privacy.leaderboardOptIn && currentRank ? `#${currentRank}` : 'Private'}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {user.privacy.anonymousMode ? `Shown as ${user.anonymousHandle}` : user.profile.neighborhood}
          </p>
        </div>

        <div className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl ${padClass}`}>
          <p className="text-xs text-slate-500 dark:text-slate-400">Estimated CO₂e Avoided</p>
          <p className="font-mono text-2xl font-semibold text-slate-900 dark:text-white tabular-nums mt-1">
            {user.co2SavedKg.toFixed(1)} <span className="text-sm font-normal text-slate-500">kg</span>
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Cumulative routine impact
          </p>
        </div>

        <div className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl ${padClass}`}>
          <p className="text-xs text-slate-500 dark:text-slate-400">Active Streak</p>
          <p className="font-mono text-2xl font-semibold text-slate-900 dark:text-white tabular-nums mt-1">
            {user.streakDays} <span className="text-sm font-normal text-slate-500">days</span>
          </p>
          <button
            type="button"
            onClick={() => onNavigate('social')}
            className="text-xs font-medium text-[var(--accent-primary)] hover:underline mt-1"
          >
            Share progress card
          </button>
        </div>
      </div>

      {/* 24-Hour Hourly Smog Forecast Chart */}
      <div className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl ${padClass}`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
          <div>
            <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              24-Hour Atmospheric Dispersion Forecast
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Plan school runs, indoor ventilation flushes, and workouts around hourly winter inversion troughs.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 self-start">
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => setChartMetric('pm25')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  chartMetric === 'pm25'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                PM2.5 (µg/m³)
              </button>
              <button
                type="button"
                onClick={() => setChartMetric('aqi')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  chartMetric === 'aqi'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {activeAqiLabel}
              </button>
            </div>

            <button
              type="button"
              onClick={() => onNavigate('trends')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[var(--accent-primary)] hover:underline whitespace-nowrap shrink-0"
            >
              <span>Explore 7-Day Trends</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="h-[280px] w-full">
          {airQuality && airQuality.hourly.length > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={airQuality.hourly} margin={{ top: 8, right: 12, left: -10, bottom: 0 }}>
                <defs>
                  <linearGradient id="smogAreaFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="var(--accent-primary)" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="var(--accent-primary)" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.2)" />
                <XAxis
                  dataKey="hourLabel"
                  tick={{ fontSize: 11, fill: '#94a3b8' }}
                  axisLine={false}
                  tickLine={false}
                  interval={2}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: '#94a3b8' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: user.preferences.theme === 'dark' ? '#0f172a' : '#ffffff',
                    borderColor: user.preferences.theme === 'dark' ? '#1e293b' : '#e2e8f0',
                    borderRadius: '8px',
                    fontSize: '12px',
                    color: user.preferences.theme === 'dark' ? '#f8fafc' : '#0f172a',
                  }}
                  formatter={(value: unknown) => [
                    chartMetric === 'pm25' ? `${value} µg/m³` : `${value} ${activeAqiLabel}`,
                    chartMetric === 'pm25' ? 'PM2.5' : activeAqiLabel,
                  ]}
                />
                <Area
                  type="monotone"
                  dataKey={
                    chartMetric === 'pm25'
                      ? 'pm25'
                      : user.preferences.aqiScale === 'eu'
                      ? 'euAqi'
                      : 'usAqi'
                  }
                  stroke="var(--accent-primary)"
                  strokeWidth={2}
                  fill="url(#smogAreaFill)"
                />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-full flex items-center justify-center text-sm text-slate-500 dark:text-slate-400">
              Loading hourly dispersion curve...
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
