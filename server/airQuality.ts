import type {
  AirQualityData,
  AirTrendSummary,
  CitySearchResult,
  DailyAirTrend,
  HourlyAirPoint,
} from '../src/types.ts';

const AQ_CACHE = new Map<string, { expiresAt: number; data: AirQualityData }>();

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
  if (parts.length !== 3) return isoDate;
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

export async function searchCities(query: string): Promise<CitySearchResult[]> {
  const cleaned = query.trim();
  if (cleaned.length < 2) {
    return WINTER_SMOG_PRESETS;
  }

  const url = new URL('https://geocoding-api.open-meteo.com/v1/search');
  url.searchParams.set('name', cleaned);
  url.searchParams.set('count', '8');
  url.searchParams.set('language', 'en');
  url.searchParams.set('format', 'json');

  const response = await fetch(url.toString(), {
    signal: AbortSignal.timeout(7000),
    headers: { Accept: 'application/json' },
  });

  if (!response.ok) {
    throw new Error(`Geocoding service responded with status ${response.status}`);
  }

  const payload = (await response.json()) as {
    results?: Array<{
      name: string;
      admin1?: string;
      country?: string;
      latitude: number;
      longitude: number;
    }>;
  };

  return (payload.results || []).map((r) => ({
    name: r.name,
    admin1: r.admin1,
    country: r.country || '',
    latitude: r.latitude,
    longitude: r.longitude,
  }));
}

export async function fetchAirQuality(
  latitude: number,
  longitude: number,
  city: string,
  country = ''
): Promise<AirQualityData> {
  const latFixed = Number(latitude.toFixed(3));
  const lonFixed = Number(longitude.toFixed(3));
  const cacheKey = `v2:${latFixed},${lonFixed}`;
  const cached = AQ_CACHE.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { ...cached.data, city: city || cached.data.city };
  }

  const aqUrl = new URL('https://air-quality-api.open-meteo.com/v1/air-quality');
  aqUrl.searchParams.set('latitude', String(latFixed));
  aqUrl.searchParams.set('longitude', String(lonFixed));
  aqUrl.searchParams.set(
    'current',
    'us_aqi,european_aqi,pm2_5,pm10,nitrogen_dioxide,sulphur_dioxide,ozone,carbon_monoxide'
  );
  aqUrl.searchParams.set(
    'hourly',
    'pm2_5,pm10,us_aqi,european_aqi,nitrogen_dioxide,sulphur_dioxide,ozone'
  );
  aqUrl.searchParams.set('past_days', '5');
  aqUrl.searchParams.set('forecast_days', '2');
  aqUrl.searchParams.set('timezone', 'auto');

  const weatherUrl = new URL('https://api.open-meteo.com/v1/forecast');
  weatherUrl.searchParams.set('latitude', String(latFixed));
  weatherUrl.searchParams.set('longitude', String(lonFixed));
  weatherUrl.searchParams.set('current', 'temperature_2m,relative_humidity_2m,wind_speed_10m');
  weatherUrl.searchParams.set('hourly', 'wind_speed_10m');
  weatherUrl.searchParams.set('past_days', '5');
  weatherUrl.searchParams.set('forecast_days', '2');
  weatherUrl.searchParams.set('timezone', 'auto');

  const [aqRes, weatherRes] = await Promise.all([
    fetch(aqUrl.toString(), { signal: AbortSignal.timeout(9000) }),
    fetch(weatherUrl.toString(), { signal: AbortSignal.timeout(9000) }),
  ]);

  if (!aqRes.ok) {
    throw new Error(`Air quality feed unavailable (${aqRes.status})`);
  }

  const aqJson = (await aqRes.json()) as {
    current?: {
      time?: string;
      us_aqi?: number;
      european_aqi?: number;
      pm2_5?: number;
      pm10?: number;
      nitrogen_dioxide?: number;
      sulphur_dioxide?: number;
      ozone?: number;
      carbon_monoxide?: number;
    };
    hourly?: {
      time: string[];
      pm2_5: Array<number | null>;
      pm10: Array<number | null>;
      us_aqi: Array<number | null>;
      european_aqi: Array<number | null>;
      nitrogen_dioxide: Array<number | null>;
      sulphur_dioxide?: Array<number | null>;
      ozone: Array<number | null>;
    };
  };

  let temperatureC = 11;
  let humidityPct = 58;
  let windSpeedKmh = 9;
  const windByTime = new Map<string, number>();

  if (weatherRes.ok) {
    const wJson = (await weatherRes.json()) as {
      current?: {
        temperature_2m?: number;
        relative_humidity_2m?: number;
        wind_speed_10m?: number;
      };
      hourly?: {
        time: string[];
        wind_speed_10m: Array<number | null>;
      };
    };
    temperatureC = Number((wJson.current?.temperature_2m ?? 11).toFixed(1));
    humidityPct = Math.round(wJson.current?.relative_humidity_2m ?? 58);
    windSpeedKmh = Number((wJson.current?.wind_speed_10m ?? 9).toFixed(1));

    const wTimes = wJson.hourly?.time || [];
    for (let i = 0; i < wTimes.length; i++) {
      const val = wJson.hourly?.wind_speed_10m?.[i];
      if (typeof val === 'number') {
        windByTime.set(wTimes[i], Number(val.toFixed(1)));
      }
    }
  }

  const hourlyTimes = aqJson.hourly?.time || [];
  const currentLocalPrefix = (aqJson.current?.time || new Date().toISOString()).slice(0, 13);
  let nowIdx = hourlyTimes.findIndex((t) => t.slice(0, 13) >= currentLocalPrefix);
  if (nowIdx < 0) nowIdx = Math.max(0, hourlyTimes.length - 24);

  const allHourly: HourlyAirPoint[] = hourlyTimes.map((time, i) => ({
    time,
    hourLabel: time.slice(11, 16),
    dateLabel: `${time.slice(5, 10)} ${time.slice(11, 16)}`,
    pm25: Number((aqJson.hourly?.pm2_5?.[i] ?? 0).toFixed(1)),
    pm10: Number((aqJson.hourly?.pm10?.[i] ?? 0).toFixed(1)),
    usAqi: Math.round(aqJson.hourly?.us_aqi?.[i] ?? 0),
    euAqi: Math.round(aqJson.hourly?.european_aqi?.[i] ?? 0),
    no2: Number((aqJson.hourly?.nitrogen_dioxide?.[i] ?? 0).toFixed(1)),
    so2: Number((aqJson.hourly?.sulphur_dioxide?.[i] ?? 0).toFixed(1)),
    ozone: Number((aqJson.hourly?.ozone?.[i] ?? 0).toFixed(1)),
    windSpeedKmh: windByTime.get(time) ?? windSpeedKmh,
  }));

  // Next 24 hours forecast (from current local hour)
  const hourly = allHourly.slice(nowIdx, Math.min(nowIdx + 24, allHourly.length));

  // 48-hour continuous window (past 24h + next 24h) for trend visualization
  const start48 = Math.max(0, nowIdx - 24);
  const hourly48 = allHourly.slice(start48, Math.min(start48 + 48, allHourly.length));

  // Compute 7-day daily summary buckets
  const todayDateStr = (aqJson.current?.time || new Date().toISOString()).slice(0, 10);
  const byDay = new Map<string, HourlyAirPoint[]>();
  for (const pt of allHourly) {
    const dayKey = pt.time.slice(0, 10);
    const list = byDay.get(dayKey) || [];
    list.push(pt);
    byDay.set(dayKey, list);
  }

  const dailyTrends: DailyAirTrend[] = Array.from(byDay.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-7)
    .map(([date, pts]) => {
      const n = Math.max(1, pts.length);
      const pm25Vals = pts.map((p) => p.pm25);
      const avgPm25 = Number((pm25Vals.reduce((s, v) => s + v, 0) / n).toFixed(1));
      const maxPm25 = Number(Math.max(...pm25Vals).toFixed(1));
      const minPm25 = Number(Math.min(...pm25Vals).toFixed(1));
      const avgUsAqi = Math.round(pts.reduce((s, p) => s + p.usAqi, 0) / n);
      const maxUsAqi = Math.round(Math.max(...pts.map((p) => p.usAqi)));
      const avgEuAqi = Math.round(pts.reduce((s, p) => s + p.euAqi, 0) / n);
      const avgNo2 = Number((pts.reduce((s, p) => s + p.no2, 0) / n).toFixed(1));
      const avgPm10 = Number((pts.reduce((s, p) => s + p.pm10, 0) / n).toFixed(1));
      const avgOzone = Number((pts.reduce((s, p) => s + p.ozone, 0) / n).toFixed(1));

      // Dominant pollutant based on ratio to WHO 24h/8h reference thresholds
      const ratios: Array<{ name: DailyAirTrend['dominantPollutant']; ratio: number }> = [
        { name: 'PM2.5', ratio: avgPm25 / 15 },
        { name: 'PM10', ratio: avgPm10 / 45 },
        { name: 'NO₂', ratio: avgNo2 / 25 },
        { name: 'Ozone', ratio: avgOzone / 100 },
      ];
      ratios.sort((a, b) => b.ratio - a.ratio);

      return {
        date,
        dayLabel: date === todayDateStr ? 'Today' : formatShortDay(date),
        isForecast: date > todayDateStr,
        avgPm25,
        maxPm25,
        minPm25,
        avgUsAqi,
        maxUsAqi,
        avgEuAqi,
        avgNo2,
        avgOzone,
        dominantPollutant: ratios[0].name,
        riskLevel: classifyUsAqi(avgUsAqi),
      };
    });

  // Compute cleanest 2-hour ventilation window over the next 24 hours
  let bestIdx = 0;
  let bestAvg = Number.POSITIVE_INFINITY;
  for (let i = 0; i < Math.max(1, hourly.length - 1); i++) {
    const avg = (hourly[i].pm25 + (hourly[i + 1]?.pm25 ?? hourly[i].pm25)) / 2;
    if (avg < bestAvg) {
      bestAvg = avg;
      bestIdx = i;
    }
  }

  const bestStart = hourly[bestIdx]?.hourLabel || '14:00';
  const bestEnd = hourly[Math.min(bestIdx + 2, hourly.length - 1)]?.hourLabel || '16:00';
  const roundedBestPm25 = Number((Number.isFinite(bestAvg) ? bestAvg : 20).toFixed(1));

  // Trend summary comparing next 24h vs previous 24h
  const prev24 = allHourly.slice(Math.max(0, nowIdx - 24), nowIdx);
  const prevAvgPm25 =
    prev24.length > 0 ? prev24.reduce((s, p) => s + p.pm25, 0) / prev24.length : hourly[0]?.pm25 ?? 15;
  const nextAvgPm25 =
    hourly.length > 0 ? hourly.reduce((s, p) => s + p.pm25, 0) / hourly.length : prevAvgPm25;
  const rawDeltaPct = prevAvgPm25 > 0.5 ? ((nextAvgPm25 - prevAvgPm25) / prevAvgPm25) * 100 : 0;
  const pm25DeltaPct = Number(rawDeltaPct.toFixed(1));

  let peakPt = hourly[0] || { hourLabel: '08:00', pm25: 0 };
  let cleanestPt = hourly[0] || { hourLabel: '14:00', pm25: 0 };
  for (const pt of hourly) {
    if (pt.pm25 > peakPt.pm25) peakPt = pt;
    if (pt.pm25 < cleanestPt.pm25) cleanestPt = pt;
  }

  const currentPm25 = Number((aqJson.current?.pm2_5 ?? hourly[0]?.pm25 ?? 15).toFixed(1));
  const trendSummary: AirTrendSummary = {
    direction: pm25DeltaPct <= -6 ? 'Improving' : pm25DeltaPct >= 6 ? 'Worsening' : 'Stable',
    pm25DeltaPct,
    whoPm25Ratio: Number((currentPm25 / 15).toFixed(1)),
    peakHourLabel: peakPt.hourLabel,
    peakPm25: peakPt.pm25,
    cleanestHourLabel: cleanestPt.hourLabel,
    cleanestPm25: cleanestPt.pm25,
  };

  const currentUsAqi = Math.round(aqJson.current?.us_aqi ?? hourly[0]?.usAqi ?? 50);
  const data: AirQualityData = {
    city,
    country,
    latitude: latFixed,
    longitude: lonFixed,
    fetchedAt: new Date().toISOString(),
    current: {
      usAqi: currentUsAqi,
      euAqi: Math.round(aqJson.current?.european_aqi ?? hourly[0]?.euAqi ?? 35),
      pm25: currentPm25,
      pm10: Number((aqJson.current?.pm10 ?? hourly[0]?.pm10 ?? 25).toFixed(1)),
      no2: Number((aqJson.current?.nitrogen_dioxide ?? 18).toFixed(1)),
      so2: Number((aqJson.current?.sulphur_dioxide ?? 6).toFixed(1)),
      ozone: Number((aqJson.current?.ozone ?? 42).toFixed(1)),
      co: Number((aqJson.current?.carbon_monoxide ?? 340).toFixed(0)),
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

  AQ_CACHE.set(cacheKey, {
    expiresAt: Date.now() + 5 * 60 * 1000,
    data,
  });

  return data;
}
