/**
 * Live air quality & weather from Open-Meteo, fetched directly from the browser.
 * Free (non-commercial) use needs no key. An optional Open-Meteo API key (set in the
 * API Keys tab) switches to the commercial "customer-" endpoints with higher limits.
 */
import type {
  AirQualityData,
  AirTrendSummary,
  CitySearchResult,
  DailyAirTrend,
  HourlyAirPoint,
} from '../types';
import { getSettings } from './storage.ts';
import { timeoutSignal } from './net.ts';

type OpenMeteoService = 'air-quality' | 'forecast' | 'geocoding';

/** Builds an Open-Meteo URL for the free or commercial (API key) tier. */
export function openMeteoUrl(service: OpenMeteoService, apiKey = getSettings().openMeteoApiKey): URL {
  const prefix = apiKey ? 'customer-' : '';
  const url =
    service === 'air-quality'
      ? new URL(`https://${prefix}air-quality-api.open-meteo.com/v1/air-quality`)
      : service === 'forecast'
      ? new URL(`https://${prefix}api.open-meteo.com/v1/forecast`)
      : new URL(`https://${prefix}geocoding-api.open-meteo.com/v1/search`);
  if (apiKey) url.searchParams.set('apikey', apiKey);
  return url;
}

function cacheScope(): string {
  return getSettings().openMeteoApiKey ? 'paid' : 'free';
}

/** Verifies Open-Meteo is reachable (and the optional API key is accepted). */
export async function testOpenMeteoConnection(apiKey: string): Promise<{ ok: boolean; message: string }> {
  try {
    const url = openMeteoUrl('air-quality', apiKey.trim());
    url.searchParams.set('latitude', '51.5');
    url.searchParams.set('longitude', '-0.12');
    url.searchParams.set('current', 'pm2_5');
    const res = await fetch(url.toString(), { signal: timeoutSignal(8000) });
    if (res.ok) {
      return { ok: true, message: apiKey.trim() ? 'Open-Meteo accepted your API key.' : 'Live data reachable (free tier, no key needed).' };
    }
    if (res.status === 400 || res.status === 401 || res.status === 403) {
      return { ok: false, message: `Open-Meteo rejected this API key (HTTP ${res.status}).` };
    }
    return { ok: false, message: `Open-Meteo responded with HTTP ${res.status}. Try again shortly.` };
  } catch {
    return { ok: false, message: 'Could not reach Open-Meteo. Check your internet connection.' };
  }
}

const AQ_CACHE_TTL_MS = 5 * 60 * 1000;
const AQ_CACHE_MAX_ENTRIES = 500;
const AQ_CACHE = new Map<string, { expiresAt: number; data: AirQualityData }>();
const AQ_IN_FLIGHT = new Map<string, Promise<AirQualityData>>();

const GEO_CACHE_TTL_MS = 60 * 60 * 1000;
const GEO_CACHE_MAX_ENTRIES = 500;
const GEO_CACHE = new Map<string, { expiresAt: number; results: CitySearchResult[] }>();

export const WINTER_SMOG_PRESETS: CitySearchResult[] = [
  { name: 'New Delhi', admin1: 'Delhi', country: 'India', latitude: 28.6139, longitude: 77.209 },
  { name: 'Lahore', admin1: 'Punjab', country: 'Pakistan', latitude: 31.5204, longitude: 74.3587 },
  { name: 'Krakow', admin1: 'Lesser Poland', country: 'Poland', latitude: 50.0647, longitude: 19.945 },
  { name: 'Milan', admin1: 'Lombardy', country: 'Italy', latitude: 45.4642, longitude: 9.19 },
  { name: 'Salt Lake City', admin1: 'Utah', country: 'United States', latitude: 40.7608, longitude: -111.891 },
  { name: 'Beijing', admin1: 'Beijing', country: 'China', latitude: 39.9042, longitude: 116.4074 },
  { name: 'Fairbanks', admin1: 'Alaska', country: 'United States', latitude: 64.8378, longitude: -147.7164 },
  { name: 'London', admin1: 'Greater London', country: 'United Kingdom', latitude: 51.5072, longitude: -0.1276 },
];

export function classifyUsAqi(aqi: number): AirQualityData['riskLevel'] {
  if (aqi <= 50) return 'Good';
  if (aqi <= 100) return 'Moderate';
  if (aqi <= 150) return 'Sensitive';
  if (aqi <= 200) return 'Unhealthy';
  if (aqi <= 300) return 'Very Unhealthy';
  return 'Hazardous';
}

function formatShortDay(isoDate: string): string {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return isoDate;
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function setBounded<K, V>(map: Map<K, V>, key: K, value: V, maxEntries: number): void {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > maxEntries) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function round1(v: number): number {
  return Number(v.toFixed(1));
}

/**
 * Converts an hourly series with gaps (null) into a dense series by carrying the
 * last known reading forward (and the first known reading backward). Missing data is
 * therefore never mistaken for perfectly clean (0 µg/m³) air.
 */
function fillGaps(values: Array<number | null | undefined> | undefined, length: number, fallback: number): number[] {
  const out = new Array<number>(length);
  let firstKnown: number | null = null;
  for (let i = 0; i < length; i++) {
    const v = values?.[i];
    if (isFiniteNumber(v)) {
      firstKnown = v;
      break;
    }
  }
  let last = firstKnown ?? fallback;
  for (let i = 0; i < length; i++) {
    const v = values?.[i];
    if (isFiniteNumber(v)) last = v;
    out[i] = last;
  }
  return out;
}

export async function searchCities(query: string): Promise<CitySearchResult[]> {
  const cleaned = query.trim().slice(0, 80);
  if (cleaned.length < 2) {
    return WINTER_SMOG_PRESETS;
  }

  const cacheKey = `${cacheScope()}:${cleaned.toLowerCase()}`;
  const cached = GEO_CACHE.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.results;
  }

  const url = openMeteoUrl('geocoding');
  url.searchParams.set('name', cleaned);
  url.searchParams.set('count', '8');
  url.searchParams.set('language', 'en');
  url.searchParams.set('format', 'json');

  const response = await fetch(url.toString(), {
    signal: timeoutSignal(7000),
    headers: { Accept: 'application/json' },
  });

  if (!response.ok) {
    throw new Error(`Geocoding service responded with status ${response.status}`);
  }

  const payload = (await response.json()) as {
    results?: Array<{
      name?: string;
      admin1?: string;
      country?: string;
      latitude?: number;
      longitude?: number;
    }>;
  };

  const results: CitySearchResult[] = (payload.results || [])
    .filter(
      (r) =>
        typeof r.name === 'string' &&
        r.name.trim().length > 0 &&
        isFiniteNumber(r.latitude) &&
        isFiniteNumber(r.longitude) &&
        Math.abs(r.latitude) <= 90 &&
        Math.abs(r.longitude) <= 180
    )
    .map((r) => ({
      name: String(r.name).slice(0, 80),
      admin1: r.admin1 ? String(r.admin1).slice(0, 80) : undefined,
      country: (r.country || '').slice(0, 80),
      latitude: r.latitude as number,
      longitude: r.longitude as number,
    }));

  setBounded(GEO_CACHE, cacheKey, { expiresAt: Date.now() + GEO_CACHE_TTL_MS, results }, GEO_CACHE_MAX_ENTRIES);
  return results;
}

/**
 * Best-effort geocode of a free-text city name: preset match first, then Open-Meteo.
 * Returns null if nothing could be resolved (callers should keep their defaults).
 */
export async function geocodeCity(name: string): Promise<CitySearchResult | null> {
  const cleaned = name.trim();
  if (cleaned.length < 2) return null;
  const preset = WINTER_SMOG_PRESETS.find((c) => c.name.toLowerCase() === cleaned.toLowerCase());
  if (preset) return preset;
  try {
    const results = await searchCities(cleaned);
    return results[0] ?? null;
  } catch {
    return null;
  }
}

export async function fetchAirQuality(
  latitude: number,
  longitude: number,
  city: string,
  country = '',
  options: { force?: boolean } = {}
): Promise<AirQualityData> {
  if (!isFiniteNumber(latitude) || !isFiniteNumber(longitude)) {
    throw new Error('Invalid coordinates for air quality lookup.');
  }
  const latFixed = Number(latitude.toFixed(3));
  const lonFixed = Number(longitude.toFixed(3));
  const cacheKey = `v3:${cacheScope()}:${latFixed},${lonFixed}`;
  const relabel = (data: AirQualityData): AirQualityData => ({
    ...data,
    city: city || data.city,
    country: country || data.country,
  });

  // An explicit user refresh (force) bypasses the cache; normal navigation reuses it
  const cached = AQ_CACHE.get(cacheKey);
  if (!options.force && cached && cached.expiresAt > Date.now()) {
    return relabel(cached.data);
  }

  // Coalesce concurrent lookups for the same coordinates into a single upstream request pair
  let pending = AQ_IN_FLIGHT.get(cacheKey);
  if (!pending) {
    pending = loadAirQuality(latFixed, lonFixed, city, country)
      .then((data) => {
        setBounded(AQ_CACHE, cacheKey, { expiresAt: Date.now() + AQ_CACHE_TTL_MS, data }, AQ_CACHE_MAX_ENTRIES);
        return data;
      })
      .finally(() => {
        AQ_IN_FLIGHT.delete(cacheKey);
      });
    AQ_IN_FLIGHT.set(cacheKey, pending);
  }
  return relabel(await pending);
}

async function loadAirQuality(
  latFixed: number,
  lonFixed: number,
  city: string,
  country: string
): Promise<AirQualityData> {
  const aqUrl = openMeteoUrl('air-quality');
  aqUrl.searchParams.set('latitude', String(latFixed));
  aqUrl.searchParams.set('longitude', String(lonFixed));
  aqUrl.searchParams.set(
    'current',
    'us_aqi,european_aqi,pm2_5,pm10,nitrogen_dioxide,sulphur_dioxide,ozone,carbon_monoxide'
  );
  aqUrl.searchParams.set('hourly', 'pm2_5,pm10,us_aqi,european_aqi,nitrogen_dioxide,sulphur_dioxide,ozone');
  aqUrl.searchParams.set('past_days', '5');
  aqUrl.searchParams.set('forecast_days', '2');
  aqUrl.searchParams.set('timezone', 'auto');

  const weatherUrl = openMeteoUrl('forecast');
  weatherUrl.searchParams.set('latitude', String(latFixed));
  weatherUrl.searchParams.set('longitude', String(lonFixed));
  weatherUrl.searchParams.set('current', 'temperature_2m,relative_humidity_2m,wind_speed_10m');
  weatherUrl.searchParams.set('hourly', 'wind_speed_10m');
  weatherUrl.searchParams.set('past_days', '5');
  weatherUrl.searchParams.set('forecast_days', '2');
  weatherUrl.searchParams.set('timezone', 'auto');

  // Weather is supplementary: a weather outage must not take down the air quality feed
  const [aqRes, weatherSettled] = await Promise.all([
    fetch(aqUrl.toString(), { signal: timeoutSignal(9000) }),
    fetch(weatherUrl.toString(), { signal: timeoutSignal(9000) }).then(
      (r) => ({ ok: true as const, res: r }),
      () => ({ ok: false as const, res: null })
    ),
  ]);

  if (!aqRes.ok) {
    if (getSettings().openMeteoApiKey && [400, 401, 403].includes(aqRes.status)) {
      throw new Error('Open-Meteo rejected your API key. Update or remove it in the API Keys tab.');
    }
    throw new Error(`Air quality feed unavailable (${aqRes.status})`);
  }

  const aqJson = (await aqRes.json()) as {
    current?: {
      time?: string;
      us_aqi?: number | null;
      european_aqi?: number | null;
      pm2_5?: number | null;
      pm10?: number | null;
      nitrogen_dioxide?: number | null;
      sulphur_dioxide?: number | null;
      ozone?: number | null;
      carbon_monoxide?: number | null;
    };
    hourly?: {
      time?: string[];
      pm2_5?: Array<number | null>;
      pm10?: Array<number | null>;
      us_aqi?: Array<number | null>;
      european_aqi?: Array<number | null>;
      nitrogen_dioxide?: Array<number | null>;
      sulphur_dioxide?: Array<number | null>;
      ozone?: Array<number | null>;
    };
  };

  let temperatureC = 11;
  let humidityPct = 58;
  let windSpeedKmh = 9;
  const windByTime = new Map<string, number>();

  if (weatherSettled.ok && weatherSettled.res?.ok) {
    try {
      const wJson = (await weatherSettled.res.json()) as {
        current?: {
          temperature_2m?: number | null;
          relative_humidity_2m?: number | null;
          wind_speed_10m?: number | null;
        };
        hourly?: {
          time?: string[];
          wind_speed_10m?: Array<number | null>;
        };
      };
      if (isFiniteNumber(wJson.current?.temperature_2m)) temperatureC = round1(wJson.current.temperature_2m);
      if (isFiniteNumber(wJson.current?.relative_humidity_2m)) humidityPct = Math.round(wJson.current.relative_humidity_2m);
      if (isFiniteNumber(wJson.current?.wind_speed_10m)) windSpeedKmh = round1(wJson.current.wind_speed_10m);

      const wTimes = wJson.hourly?.time || [];
      for (let i = 0; i < wTimes.length; i++) {
        const val = wJson.hourly?.wind_speed_10m?.[i];
        if (isFiniteNumber(val)) {
          windByTime.set(wTimes[i], round1(val));
        }
      }
    } catch {
      // Malformed weather payload: keep climatological defaults
    }
  }

  const hourlyTimes = (aqJson.hourly?.time || []).filter((t): t is string => typeof t === 'string');
  const n = hourlyTimes.length;
  const cur = aqJson.current || {};

  const pm25Series = fillGaps(aqJson.hourly?.pm2_5, n, isFiniteNumber(cur.pm2_5) ? cur.pm2_5 : 15);
  const pm10Series = fillGaps(aqJson.hourly?.pm10, n, isFiniteNumber(cur.pm10) ? cur.pm10 : 25);
  const usAqiSeries = fillGaps(aqJson.hourly?.us_aqi, n, isFiniteNumber(cur.us_aqi) ? cur.us_aqi : 50);
  const euAqiSeries = fillGaps(aqJson.hourly?.european_aqi, n, isFiniteNumber(cur.european_aqi) ? cur.european_aqi : 35);
  const no2Series = fillGaps(aqJson.hourly?.nitrogen_dioxide, n, isFiniteNumber(cur.nitrogen_dioxide) ? cur.nitrogen_dioxide : 18);
  const so2Series = fillGaps(aqJson.hourly?.sulphur_dioxide, n, isFiniteNumber(cur.sulphur_dioxide) ? cur.sulphur_dioxide : 6);
  const ozoneSeries = fillGaps(aqJson.hourly?.ozone, n, isFiniteNumber(cur.ozone) ? cur.ozone : 42);

  const allHourly: HourlyAirPoint[] = hourlyTimes.map((time, i) => ({
    time,
    hourLabel: time.slice(11, 16),
    dateLabel: `${time.slice(5, 10)} ${time.slice(11, 16)}`,
    pm25: round1(pm25Series[i]),
    pm10: round1(pm10Series[i]),
    usAqi: Math.round(usAqiSeries[i]),
    euAqi: Math.round(euAqiSeries[i]),
    no2: round1(no2Series[i]),
    so2: round1(so2Series[i]),
    ozone: round1(ozoneSeries[i]),
    windSpeedKmh: windByTime.get(time) ?? windSpeedKmh,
  }));

  // Locate the current local hour. `current.time` is local (timezone=auto); hourly times are local too.
  const currentLocalPrefix = typeof cur.time === 'string' && cur.time.length >= 13 ? cur.time.slice(0, 13) : null;
  let nowIdx = currentLocalPrefix ? hourlyTimes.findIndex((t) => t.slice(0, 13) >= currentLocalPrefix) : -1;
  if (nowIdx < 0) nowIdx = Math.max(0, n - 48);

  // Next 24 hours forecast (from current local hour)
  const hourly = allHourly.slice(nowIdx, Math.min(nowIdx + 24, n));

  // 48-hour continuous window (past 24h + next 24h) for trend visualization
  const start48 = Math.max(0, nowIdx - 24);
  const hourly48 = allHourly.slice(start48, Math.min(start48 + 48, n));

  // Compute 7-day daily summary buckets
  const todayDateStr = (currentLocalPrefix ?? hourly[0]?.time ?? new Date().toISOString()).slice(0, 10);
  const byDay = new Map<string, HourlyAirPoint[]>();
  for (const pt of allHourly) {
    const dayKey = pt.time.slice(0, 10);
    const list = byDay.get(dayKey) || [];
    list.push(pt);
    byDay.set(dayKey, list);
  }

  const avg = (vals: number[]) => vals.reduce((s, v) => s + v, 0) / Math.max(1, vals.length);

  const dailyTrends: DailyAirTrend[] = Array.from(byDay.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-7)
    .map(([date, pts]) => {
      const pm25Vals = pts.map((p) => p.pm25);
      const avgPm25 = round1(avg(pm25Vals));
      const avgPm10 = round1(avg(pts.map((p) => p.pm10)));
      const avgNo2 = round1(avg(pts.map((p) => p.no2)));
      const avgOzone = round1(avg(pts.map((p) => p.ozone)));

      // Dominant pollutant based on ratio to WHO 2021 24h/8h guideline levels
      const ratios: Array<{ name: DailyAirTrend['dominantPollutant']; ratio: number }> = [
        { name: 'PM2.5', ratio: avgPm25 / 15 },
        { name: 'PM10', ratio: avgPm10 / 45 },
        { name: 'NO₂', ratio: avgNo2 / 25 },
        { name: 'Ozone', ratio: avgOzone / 100 },
      ];
      ratios.sort((a, b) => b.ratio - a.ratio);
      const avgUsAqi = Math.round(avg(pts.map((p) => p.usAqi)));

      return {
        date,
        dayLabel: date === todayDateStr ? 'Today' : formatShortDay(date),
        isForecast: date > todayDateStr,
        avgPm25,
        maxPm25: round1(Math.max(...pm25Vals)),
        minPm25: round1(Math.min(...pm25Vals)),
        avgPm10,
        avgUsAqi,
        maxUsAqi: Math.round(Math.max(...pts.map((p) => p.usAqi))),
        avgEuAqi: Math.round(avg(pts.map((p) => p.euAqi))),
        avgNo2,
        avgOzone,
        dominantPollutant: ratios[0].name,
        riskLevel: classifyUsAqi(avgUsAqi),
      };
    });

  const currentPm25 = round1(isFiniteNumber(cur.pm2_5) ? cur.pm2_5 : hourly[0]?.pm25 ?? 15);

  // Cleanest 2-hour ventilation window over the next 24 hours
  let bestIdx = 0;
  let bestAvg = Number.POSITIVE_INFINITY;
  for (let i = 0; i < hourly.length; i++) {
    const pairAvg = (hourly[i].pm25 + (hourly[i + 1]?.pm25 ?? hourly[i].pm25)) / 2;
    if (pairAvg < bestAvg) {
      bestAvg = pairAvg;
      bestIdx = i;
    }
  }

  const bestStart = hourly[bestIdx]?.hourLabel || '14:00';
  const endPoint = hourly[bestIdx + 2];
  const bestEnd = endPoint?.hourLabel || addHoursToLabel(bestStart, 2);
  const roundedBestPm25 = round1(Number.isFinite(bestAvg) ? bestAvg : currentPm25);

  // Trend summary comparing next 24h vs previous 24h
  const prev24 = allHourly.slice(Math.max(0, nowIdx - 24), nowIdx);
  const prevAvgPm25 = prev24.length > 0 ? avg(prev24.map((p) => p.pm25)) : hourly[0]?.pm25 ?? currentPm25;
  const nextAvgPm25 = hourly.length > 0 ? avg(hourly.map((p) => p.pm25)) : prevAvgPm25;
  const rawDeltaPct = prevAvgPm25 > 0.5 ? ((nextAvgPm25 - prevAvgPm25) / prevAvgPm25) * 100 : 0;
  const pm25DeltaPct = round1(rawDeltaPct);

  let peakPt: { hourLabel: string; pm25: number } = hourly[0] || { hourLabel: '08:00', pm25: currentPm25 };
  let cleanestPt: { hourLabel: string; pm25: number } = hourly[0] || { hourLabel: '14:00', pm25: currentPm25 };
  for (const pt of hourly) {
    if (pt.pm25 > peakPt.pm25) peakPt = pt;
    if (pt.pm25 < cleanestPt.pm25) cleanestPt = pt;
  }

  const trendSummary: AirTrendSummary = {
    direction: pm25DeltaPct <= -6 ? 'Improving' : pm25DeltaPct >= 6 ? 'Worsening' : 'Stable',
    pm25DeltaPct,
    whoPm25Ratio: round1(currentPm25 / 15),
    peakHourLabel: peakPt.hourLabel,
    peakPm25: peakPt.pm25,
    cleanestHourLabel: cleanestPt.hourLabel,
    cleanestPm25: cleanestPt.pm25,
  };

  const currentUsAqi = Math.round(isFiniteNumber(cur.us_aqi) ? cur.us_aqi : hourly[0]?.usAqi ?? 50);

  return {
    city,
    country,
    latitude: latFixed,
    longitude: lonFixed,
    fetchedAt: new Date().toISOString(),
    current: {
      usAqi: currentUsAqi,
      euAqi: Math.round(isFiniteNumber(cur.european_aqi) ? cur.european_aqi : hourly[0]?.euAqi ?? 35),
      pm25: currentPm25,
      pm10: round1(isFiniteNumber(cur.pm10) ? cur.pm10 : hourly[0]?.pm10 ?? 25),
      no2: round1(isFiniteNumber(cur.nitrogen_dioxide) ? cur.nitrogen_dioxide : hourly[0]?.no2 ?? 18),
      so2: round1(isFiniteNumber(cur.sulphur_dioxide) ? cur.sulphur_dioxide : hourly[0]?.so2 ?? 6),
      ozone: round1(isFiniteNumber(cur.ozone) ? cur.ozone : hourly[0]?.ozone ?? 42),
      co: Math.round(isFiniteNumber(cur.carbon_monoxide) ? cur.carbon_monoxide : 340),
      temperatureC,
      humidityPct,
      windSpeedKmh,
    },
    riskLevel: classifyUsAqi(currentUsAqi),
    bestVentilationWindow: {
      startHour: bestStart,
      endHour: bestEnd,
      avgPm25: roundedBestPm25,
      guidance:
        roundedBestPm25 <= 25
          ? `Brief 15-minute cross-ventilation between ${bestStart} and ${bestEnd} offers the cleanest outdoor dilution.`
          : roundedBestPm25 <= 55
          ? `Keep windows mostly closed; limit quick air exchange to 5–10 minutes during ${bestStart}–${bestEnd} while running filtration.`
          : `Outdoor particulates remain elevated all day (lowest ${roundedBestPm25} µg/m³ around ${bestStart}). Rely on recirculated HEPA filtration.`,
    },
    hourly,
    hourly48,
    dailyTrends,
    trendSummary,
  };
}

function addHoursToLabel(label: string, hours: number): string {
  const [h, m] = label.split(':').map(Number);
  if (!Number.isFinite(h)) return label;
  const next = (h + hours) % 24;
  return `${String(next).padStart(2, '0')}:${String(Number.isFinite(m) ? m : 0).padStart(2, '0')}`;
}
