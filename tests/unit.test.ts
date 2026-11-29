import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Isolated database for modules that open SQLite at import time
const tmpRoot = process.env.TEST_TMPDIR || os.tmpdir();
fs.mkdirSync(tmpRoot, { recursive: true });
const dataDir = fs.mkdtempSync(path.join(tmpRoot, 'breathewise-unit-'));
process.env.DATA_DIR = dataDir;
process.env.SESSION_SECRET = '';

let security: typeof import('../server/security.ts');
let dbModule: typeof import('../server/db.ts');
let airQuality: typeof import('../server/airQuality.ts');
let offline: typeof import('../server/offlineAdvisor.ts');

before(async () => {
  dbModule = await import('../server/db.ts');
  dbModule.initDatabase();
  security = await import('../server/security.ts');
  airQuality = await import('../server/airQuality.ts');
  offline = await import('../server/offlineAdvisor.ts');
});

after(() => {
  dbModule?.db.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('security helpers', () => {
  test('password hashing uses unique salts and verifies correctly', async () => {
    const h1 = await security.hashPassword('s3cret-passphrase');
    const h2 = await security.hashPassword('s3cret-passphrase');
    assert.notEqual(h1, h2);
    assert.equal(await security.verifyPassword('s3cret-passphrase', h1), true);
    assert.equal(await security.verifyPassword('wrong', h1), false);
    assert.equal(await security.verifyPassword('anything', null), false);
    assert.equal(await security.verifyPassword('anything', 'garbage'), false);
    assert.equal(await security.verifyPassword('anything', 'salt:nothex!'), false);
  });

  test('AES-GCM round-trips and rejects tampering', () => {
    const enc = security.encryptSecret('strava-access-token');
    assert.equal(security.decryptSecret(enc), 'strava-access-token');
    const [iv, tag, data] = enc.split('.');
    const tampered = `${iv}.${tag}.${data.slice(0, -2)}AA`;
    assert.throws(() => security.decryptSecret(tampered));
    assert.equal(security.tryDecryptSecret(tampered), null);
    assert.equal(security.tryDecryptSecret('not-encrypted'), null);
  });

  test('a generated secret is persisted so sessions survive restarts', () => {
    const secretFile = path.join(dataDir, '.session-secret');
    assert.ok(fs.existsSync(secretFile));
    assert.ok(fs.readFileSync(secretFile, 'utf8').trim().length >= 32);
  });

  test('one-time exchange codes can be redeemed exactly once', () => {
    const code = security.createOneTimeExchangeCode('session-token-123');
    assert.equal(security.consumeOneTimeExchangeCode(code), 'session-token-123');
    assert.equal(security.consumeOneTimeExchangeCode(code), null);
    assert.equal(security.consumeOneTimeExchangeCode(''), null);
  });
});

describe('air quality aggregation', () => {
  const realFetch = globalThis.fetch;
  after(() => {
    globalThis.fetch = realFetch;
  });

  function hourlyFixture(values: Array<number | null>) {
    const now = new Date();
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 5));
    const time = values.map((_, i) => new Date(start.getTime() + i * 3600_000).toISOString().slice(0, 16));
    return { time, values };
  }

  test('survives a weather outage and an all-null pollutant series', async () => {
    const fx = hourlyFixture(new Array(168).fill(null));
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('api.open-meteo.com/v1/forecast')) throw new TypeError('fetch failed');
      return new Response(
        JSON.stringify({
          current: { time: fx.time[130], pm2_5: null, us_aqi: null },
          hourly: { time: fx.time, pm2_5: fx.values, pm10: fx.values, us_aqi: fx.values, european_aqi: fx.values, nitrogen_dioxide: fx.values, ozone: fx.values },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }) as typeof fetch;

    const aq = await airQuality.fetchAirQuality(10.123, 20.456, 'Nulltown');
    assert.equal(aq.city, 'Nulltown');
    assert.equal(aq.hourly.length, 24);
    assert.ok(aq.hourly.every((p) => Number.isFinite(p.pm25) && p.pm25 > 0), 'fallback values, never NaN or 0');
    assert.equal(aq.current.temperatureC, 11, 'climatological default when weather is down');
    assert.ok(Number.isFinite(aq.trendSummary.pm25DeltaPct));
  });

  test('handles an empty hourly payload without crashing', async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ current: { pm2_5: 40, us_aqi: 110 } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;
    const aq = await airQuality.fetchAirQuality(-33.1, 151.2, 'Emptyville');
    assert.equal(aq.hourly.length, 0);
    assert.equal(aq.current.usAqi, 110);
    assert.equal(aq.riskLevel, 'Sensitive');
    assert.match(aq.bestVentilationWindow.startHour, /^\d\d:\d\d$/);
  });

  test('propagates an upstream air quality outage', async () => {
    globalThis.fetch = (async () => new Response('down', { status: 503 })) as typeof fetch;
    await assert.rejects(() => airQuality.fetchAirQuality(1.5, 2.5, 'Downtown'), /unavailable/);
  });

  test('classifies US AQI bands', () => {
    assert.equal(airQuality.classifyUsAqi(10), 'Good');
    assert.equal(airQuality.classifyUsAqi(100), 'Moderate');
    assert.equal(airQuality.classifyUsAqi(150), 'Sensitive');
    assert.equal(airQuality.classifyUsAqi(200), 'Unhealthy');
    assert.equal(airQuality.classifyUsAqi(300), 'Very Unhealthy');
    assert.equal(airQuality.classifyUsAqi(301), 'Hazardous');
  });
});

describe('offline advisor', () => {
  test('extracts first-person health facts and ignores questions', () => {
    const facts = offline.extractHealthMemoriesHeuristic(
      'I have asthma triggered by cold air. My son is allergic to dust. What is the AQI today?'
    );
    assert.equal(facts.length, 2);
    assert.ok(facts.some((f) => /asthma/.test(f.fact)));
    assert.ok(facts.some((f) => f.category === 'allergy_trigger' && /dust/.test(f.fact)));
    assert.deepEqual(offline.extractHealthMemoriesHeuristic('Is it safe to run today?'), []);
  });
});
