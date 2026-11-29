/**
 * Test-only preload (node --import) that replaces global fetch for third-party hosts with
 * deterministic, Open-Meteo-shaped fixtures. This lets the full server run offline in CI.
 *
 * Env toggles:
 *   MOCK_WEATHER_DOWN=1   -> weather API rejects (network error)
 *   MOCK_AQ_DOWN=1        -> air quality API returns HTTP 503
 */
const realFetch = globalThis.fetch;

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function buildHourly(latitude: number) {
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 5, 0, 0, 0));
  const time: string[] = [];
  const pm25: Array<number | null> = [];
  const pm10: Array<number | null> = [];
  const usAqi: Array<number | null> = [];
  const euAqi: Array<number | null> = [];
  const no2: Array<number | null> = [];
  const so2: Array<number | null> = [];
  const ozone: Array<number | null> = [];
  const wind: Array<number | null> = [];
  const base = Math.abs(latitude) < 35 ? 120 : 30; // "smoggy" south vs cleaner north for comparisons

  for (let i = 0; i < 7 * 24; i++) {
    const d = new Date(start.getTime() + i * 3600_000);
    time.push(`${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:00`);
    const hour = d.getUTCHours();
    const diurnal = 1 + 0.5 * Math.cos(((hour - 8) / 24) * 2 * Math.PI); // morning peak
    const v = Number((base * diurnal).toFixed(1));
    // Inject gaps to exercise forward-filling (e.g. late forecast hours)
    const gap = i % 37 === 5;
    pm25.push(gap ? null : v);
    pm10.push(gap ? null : Number((v * 1.6).toFixed(1)));
    usAqi.push(gap ? null : Math.round(Math.min(500, v * 1.4 + 20)));
    euAqi.push(gap ? null : Math.round(Math.min(150, v * 0.8)));
    no2.push(gap ? null : Number((v * 0.4).toFixed(1)));
    so2.push(gap ? null : 6);
    ozone.push(gap ? null : Number((60 - v * 0.1).toFixed(1)));
    wind.push(Number((4 + (hour % 12)).toFixed(1)));
  }
  const currentTime = `${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}-${pad(now.getUTCDate())}T${pad(now.getUTCHours())}:00`;
  return { time, pm25, pm10, usAqi, euAqi, no2, so2, ozone, wind, currentTime, base };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);

  if (url.hostname === 'air-quality-api.open-meteo.com') {
    if (process.env.MOCK_AQ_DOWN === '1') return json({ error: true }, 503);
    const lat = Number(url.searchParams.get('latitude'));
    const h = buildHourly(lat);
    return json({
      current: {
        time: h.currentTime,
        us_aqi: Math.round(h.base * 1.4 + 20),
        european_aqi: Math.round(h.base * 0.8),
        pm2_5: h.base,
        pm10: h.base * 1.6,
        nitrogen_dioxide: h.base * 0.4,
        sulphur_dioxide: 6,
        ozone: 48,
        carbon_monoxide: 410,
      },
      hourly: {
        time: h.time,
        pm2_5: h.pm25,
        pm10: h.pm10,
        us_aqi: h.usAqi,
        european_aqi: h.euAqi,
        nitrogen_dioxide: h.no2,
        sulphur_dioxide: h.so2,
        ozone: h.ozone,
      },
    });
  }

  if (url.hostname === 'api.open-meteo.com') {
    if (process.env.MOCK_WEATHER_DOWN === '1') throw new TypeError('fetch failed');
    const h = buildHourly(Number(url.searchParams.get('latitude')));
    return json({
      current: { temperature_2m: 4.2, relative_humidity_2m: 71, wind_speed_10m: 5.5 },
      hourly: { time: h.time, wind_speed_10m: h.wind },
    });
  }

  if (url.hostname === 'geocoding-api.open-meteo.com') {
    const name = (url.searchParams.get('name') || '').toLowerCase();
    if (name.startsWith('lond')) {
      return json({
        results: [
          { name: 'London', admin1: 'England', country: 'United Kingdom', latitude: 51.50853, longitude: -0.12574 },
          { name: 'London', admin1: 'Ontario', country: 'Canada', latitude: 42.98339, longitude: -81.23304 },
        ],
      });
    }
    if (name.startsWith('tor')) {
      return json({ results: [{ name: 'Toronto', admin1: 'Ontario', country: 'Canada', latitude: 43.70011, longitude: -79.4163 }] });
    }
    return json({});
  }

  return realFetch(input, init);
}) as typeof fetch;
