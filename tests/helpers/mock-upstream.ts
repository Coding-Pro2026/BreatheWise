/**
 * Deterministic stand-ins for Open-Meteo and the Gemini REST API, so tests run offline.
 * installMockFetch() replaces globalThis.fetch and records every request it handles.
 */
export const VALID_GEMINI_KEY = 'AIza-test-valid-key';

export interface MockOptions {
  weatherDown?: boolean;
  airQualityDown?: boolean;
  /** Replies for generateContent calls, consumed in order (JSON-serialized into the text part). */
  geminiReplies?: unknown[];
}

export interface RecordedRequest {
  url: URL;
  method: string;
  headers: Headers;
  body: string;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function localStamp(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:00`;
}

/** Open-Meteo-shaped hourly fixture: 7 days (5 past + 2 forecast) with periodic null gaps. */
export function buildHourly(latitude: number) {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 5, 0, 0, 0);
  const base = Math.abs(latitude) < 35 ? 120 : 30; // smoggy south vs cleaner north
  const time: string[] = [];
  const series = { pm25: [] as Array<number | null>, pm10: [] as Array<number | null>, usAqi: [] as Array<number | null>, euAqi: [] as Array<number | null>, no2: [] as Array<number | null>, ozone: [] as Array<number | null>, wind: [] as number[] };
  for (let i = 0; i < 7 * 24; i++) {
    const d = new Date(start.getTime() + i * 3600_000);
    time.push(localStamp(d));
    const hour = d.getHours();
    const v = Number((base * (1 + 0.5 * Math.cos(((hour - 8) / 24) * 2 * Math.PI))).toFixed(1));
    const gap = i % 37 === 5;
    series.pm25.push(gap ? null : v);
    series.pm10.push(gap ? null : Number((v * 1.6).toFixed(1)));
    series.usAqi.push(gap ? null : Math.round(Math.min(500, v * 1.4 + 20)));
    series.euAqi.push(gap ? null : Math.round(Math.min(150, v * 0.8)));
    series.no2.push(gap ? null : Number((v * 0.4).toFixed(1)));
    series.ozone.push(gap ? null : Number((60 - v * 0.1).toFixed(1)));
    series.wind.push(4 + (hour % 12));
  }
  return { time, series, base, currentTime: localStamp(now) };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

export function installMockFetch(options: MockOptions = {}) {
  const realFetch = globalThis.fetch;
  const requests: RecordedRequest[] = [];
  const geminiReplies = [...(options.geminiReplies || [])];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const req = input instanceof Request ? input : null;
    const url = new URL(req ? req.url : String(input));
    const headers = new Headers(init?.headers ?? req?.headers);
    const body = typeof init?.body === 'string' ? init.body : req ? await req.clone().text() : '';
    requests.push({ url, method: init?.method || req?.method || 'GET', headers, body });

    const host = url.hostname.replace(/^customer-/, '');
    if (url.hostname.startsWith('customer-') && url.searchParams.get('apikey') !== 'om-valid') {
      return json({ error: true, reason: 'Invalid API key' }, 400);
    }

    if (host === 'air-quality-api.open-meteo.com') {
      if (options.airQualityDown) return json({ error: true }, 503);
      const h = buildHourly(Number(url.searchParams.get('latitude')));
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
          pm2_5: h.series.pm25,
          pm10: h.series.pm10,
          us_aqi: h.series.usAqi,
          european_aqi: h.series.euAqi,
          nitrogen_dioxide: h.series.no2,
          sulphur_dioxide: h.series.pm25.map(() => 6),
          ozone: h.series.ozone,
        },
      });
    }

    if (host === 'api.open-meteo.com') {
      if (options.weatherDown) throw new TypeError('fetch failed');
      const h = buildHourly(Number(url.searchParams.get('latitude')));
      return json({
        current: { temperature_2m: 4.2, relative_humidity_2m: 71, wind_speed_10m: 5.5 },
        hourly: { time: h.time, wind_speed_10m: h.series.wind },
      });
    }

    if (host === 'geocoding-api.open-meteo.com') {
      const name = (url.searchParams.get('name') || '').toLowerCase();
      if (name.startsWith('lond')) {
        return json({
          results: [
            { name: 'London', admin1: 'England', country: 'United Kingdom', latitude: 51.50853, longitude: -0.12574 },
            { name: 'London', admin1: 'Ontario', country: 'Canada', latitude: 42.98339, longitude: -81.23304 },
          ],
        });
      }
      return json({});
    }

    if (url.hostname === 'generativelanguage.googleapis.com') {
      if (headers.get('x-goog-api-key') !== VALID_GEMINI_KEY) {
        return json(
          { error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } },
          400
        );
      }
      if (/\/models$/.test(url.pathname)) {
        return json({
          models: [
            { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] },
            { name: 'models/gemini-pro-test', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/gemini-flash-test', supportedGenerationMethods: ['generateContent', 'countTokens'] },
          ],
        });
      }
      if (/:generateContent$/.test(url.pathname)) {
        const reply = geminiReplies.length > 0 ? geminiReplies.shift() : 'Mock Gemini answer.';
        const text = typeof reply === 'string' ? reply : JSON.stringify(reply);
        return json({ candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' }] });
      }
      return json({ error: { code: 404, message: 'not found', status: 'NOT_FOUND' } }, 404);
    }

    return json({ error: `Unmocked host ${url.hostname}` }, 599);
  }) as typeof fetch;

  return {
    requests,
    restore: () => {
      globalThis.fetch = realFetch;
    },
  };
}

/** Minimal in-memory Web Storage implementation for Node tests. */
export class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  clear() {
    this.map.clear();
  }
  getItem(key: string) {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  key(index: number) {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
  setItem(key: string, value: string) {
    this.map.set(key, String(value));
  }
}
