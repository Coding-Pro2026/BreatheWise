import { afterEach, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { installMockFetch, MemoryStorage, VALID_GEMINI_KEY } from './helpers/mock-upstream.ts';

// A Web Storage shim must exist before the storage module first probes for it
const storage = new MemoryStorage();
(globalThis as { localStorage?: Storage }).localStorage = storage;

let api: typeof import('../src/lib/api.ts')['api'];
let ApiError: typeof import('../src/lib/api.ts')['ApiError'];
let DATA_KEY: string;
let store: typeof import('../src/lib/storage.ts');
let ai: typeof import('../src/lib/ai.ts');
let mock: ReturnType<typeof installMockFetch>;

before(async () => {
  const apiModule = await import('../src/lib/api.ts');
  api = apiModule.api;
  ApiError = apiModule.ApiError;
  DATA_KEY = apiModule.DATA_KEY;
  store = await import('../src/lib/storage.ts');
  ai = await import('../src/lib/ai.ts');
});

beforeEach(() => {
  storage.clear();
  store.resetStorageState();
  mock = installMockFetch();
});

afterEach(() => {
  mock.restore();
});

async function samplePlusKey(key = '') {
  const { user } = await api.createSampleProfile();
  if (key) store.saveSettings({ geminiApiKey: key, geminiModel: 'gemini-flash-test' });
  return user;
}

describe('profiles (no account or server)', () => {
  test('first visit has no profile; creating one geocodes the city', async () => {
    assert.equal(await api.getProfile(), null);
    const { user } = await api.createProfile({ displayName: 'Priya Sharma', cityName: 'London' });
    assert.equal(user.profile.city, 'London');
    assert.ok(Math.abs(user.profile.latitude - 51.5) < 0.2, 'London coordinates, not the New Delhi default');
    assert.equal(user.isDemo, false);
    assert.equal(user.points, 0);
    assert.deepEqual(await api.getProfile(), user, 'persisted in browser storage');
  });

  test('profile input is validated', async () => {
    await assert.rejects(api.createProfile({ displayName: 'P', cityName: 'London' }), ApiError);
    await samplePlusKey();
    await assert.rejects(api.updateProfile({ preferences: { theme: 'neon' as 'dark' } }), /Invalid option|theme/);
    const { user } = await api.updateProfile({ preferences: { theme: 'dark', accent: 'pine' }, profile: { householdSize: 5 } });
    assert.equal(user.preferences.theme, 'dark');
    assert.equal(user.profile.householdSize, 5);
  });

  test('corrupt stored data never crashes the app', async () => {
    storage.setItem(DATA_KEY, '{not json');
    assert.equal(await api.getProfile(), null);
    storage.setItem(DATA_KEY, JSON.stringify({ version: 1, user: { id: 5 }, chat: 'nope', activities: [{ bogus: true }] }));
    assert.equal(await api.getProfile(), null);
    const { user } = await api.createSampleProfile();
    // A single corrupt chat entry is dropped while valid entries survive
    const raw = JSON.parse(storage.getItem(DATA_KEY)!);
    raw.chat = [{ id: 'a', role: 'user', content: 'hi', createdAt: 'x' }, { role: 'hacker' }];
    storage.setItem(DATA_KEY, JSON.stringify(raw));
    assert.equal((await api.getChatHistory()).messages.length, 1);
    assert.equal((await api.getProfile())?.id, user.id);
  });
});

describe('live air quality (Open-Meteo, no key needed)', () => {
  test('free tier is used by default and series are gap-free', async () => {
    const { airQuality } = await api.getAirQuality(28.61, 77.2, 'New Delhi', 'India');
    assert.equal(airQuality.hourly.length, 24);
    assert.equal(airQuality.hourly48.length, 48);
    assert.ok(airQuality.hourly48.every((p) => p.pm25 > 0), 'null gaps are forward-filled');
    assert.ok(airQuality.dailyTrends.every((d) => d.avgPm10 > d.avgPm25));
    const aqReq = mock.requests.find((r) => r.url.hostname === 'air-quality-api.open-meteo.com');
    assert.ok(aqReq, 'free endpoint used');
    assert.equal(aqReq!.url.searchParams.get('apikey'), null);
  });

  test('an optional Open-Meteo key switches to the commercial endpoints', async () => {
    store.saveSettings({ openMeteoApiKey: 'om-valid' });
    await api.getAirQuality(40.1, -3.7, 'Madrid');
    const req = mock.requests.find((r) => r.url.hostname === 'customer-air-quality-api.open-meteo.com');
    assert.ok(req);
    assert.equal(req!.url.searchParams.get('apikey'), 'om-valid');

    store.saveSettings({ openMeteoApiKey: 'om-wrong' });
    await assert.rejects(api.getAirQuality(41.1, 2.1, 'Barcelona'), /rejected your API key/);
  });

  test('a weather outage does not break air quality; an AQ outage is reported', async () => {
    mock.restore();
    mock = installMockFetch({ weatherDown: true });
    const { airQuality } = await api.getAirQuality(12.3, 45.6, 'Weatherless');
    assert.equal(airQuality.current.temperatureC, 11, 'climatological default');
    mock.restore();
    mock = installMockFetch({ airQualityDown: true });
    await assert.rejects(api.getAirQuality(13.3, 46.6, 'Down'), (err: unknown) => err instanceof ApiError && err.status === 502);
  });

  test('city search falls back to presets when offline', async () => {
    mock.restore();
    mock = installMockFetch();
    const { cities } = await api.searchCities('London');
    assert.equal(cities[0].name, 'London');
    mock.restore();
    globalThis.fetch = (async () => {
      throw new TypeError('offline');
    }) as typeof fetch;
    const offline = await api.searchCities('Krak');
    assert.equal(offline.cities[0].name, 'Krakow');
    mock = installMockFetch();
  });
});

describe('AI: works without a key, uses the user’s own Gemini key when added', () => {
  test('no key: built-in plan, chat and advice with an explanation', async () => {
    await samplePlusKey();
    const { plan } = await api.generatePlan();
    assert.equal(plan.engine, 'offline');
    assert.equal(plan.fallbackReason, ai.NO_KEY_REASON);
    assert.equal(plan.dailyRoutines.length, 4);

    const chat = await api.sendChatMessage('I have asthma triggered by cold air. Is a run safe today?');
    assert.equal(chat.engine, 'offline');
    assert.ok(chat.newlyRemembered.some((m) => /asthma/i.test(m.fact)), 'memory extracted without AI');
    assert.ok(!mock.requests.some((r) => r.url.hostname.includes('googleapis')), 'no Gemini calls without a key');

    const { advice } = await api.generateHealthRecommendations();
    assert.equal(advice.engine, 'offline');
    assert.ok(advice.dayByDayForecast.length >= 1);
  });

  test('with a key: requests go to Gemini with the user key and output is sanitized', async () => {
    mock.restore();
    mock = installMockFetch({
      geminiReplies: [
        {
          executiveSummary: 'Calm winds trap smog today.',
          dailyRoutines: [{ timeWindow: 'Morning', title: 'Seal up', action: 'Close windows.', lowEmissionSwap: 'Bus', exposureReductionPct: 250, co2SavedKg: 'x', directImpactExplanation: 'Less PM.' }],
          indoorHacks: [{ title: 'Box fan', costTier: 'Cheap!', difficulty: 'Hard', steps: ['Tape filters'], scienceExplanation: 'MERV-13', estimatedPm25Drop: '50%' }],
          sustainableAlternatives: [],
          suggestedChallenge: { title: 'X'.repeat(200), description: 'short', points: 9999, co2SavedKg: 500 },
        },
      ],
    });
    await samplePlusKey(VALID_GEMINI_KEY);
    const { plan } = await api.generatePlan();
    assert.equal(plan.engine, 'gemini');
    assert.equal(plan.fallbackReason, undefined);
    const call = mock.requests.find((r) => r.url.pathname.endsWith(':generateContent'));
    assert.ok(call, 'Gemini was called directly');
    assert.equal(call!.headers.get('x-goog-api-key'), VALID_GEMINI_KEY);
    assert.match(call!.url.pathname, /gemini-flash-test/, 'uses the user-selected model');
    // Untrusted model output is clamped to valid ranges
    assert.equal(plan.dailyRoutines[0].exposureReductionPct, 100);
    assert.equal(plan.dailyRoutines[0].co2SavedKg, 0);
    assert.equal(plan.indoorHacks[0].costTier, 'Budget');
    assert.equal(plan.indoorHacks[0].difficulty, 'Easy');
    assert.ok(plan.suggestedChallenge.title.length <= 90);
    assert.ok(plan.suggestedChallenge.description.length >= 10);
    assert.equal(plan.suggestedChallenge.points, 150);
    assert.equal(plan.suggestedChallenge.co2SavedKg, 25);

    // The sanitized challenge is always accepted by the challenge validator
    const added = await api.createChallenge({
      title: plan.suggestedChallenge.title,
      description: plan.suggestedChallenge.description,
      category: 'Community Action',
      difficulty: 'Standard',
      points: plan.suggestedChallenge.points,
      co2SavedKg: plan.suggestedChallenge.co2SavedKg,
      pm25ImpactNote: 'AI suggested challenge.',
    });
    assert.ok(added.challenge.id);
  });

  test('a rejected key falls back to built-in guidance and says why', async () => {
    await samplePlusKey('AIza-wrong-key');
    const chat = await api.sendChatMessage('Should I open the windows?');
    assert.equal(chat.engine, 'offline');
    assert.match(chat.fallbackReason || '', /key was rejected/);
    assert.ok(chat.assistantMessage.content.length > 20, 'user still gets an answer');
  });

  test('key test lists usable text models and prefers flash', async () => {
    const ok = await ai.testGeminiKey(VALID_GEMINI_KEY);
    assert.equal(ok.ok, true);
    if (ok.ok) {
      assert.deepEqual(ok.models, ['gemini-flash-test', 'gemini-pro-test'], 'embedding model filtered out');
      assert.equal(ok.model, 'gemini-flash-test');
    }
    const keep = await ai.testGeminiKey(VALID_GEMINI_KEY, 'gemini-pro-test');
    assert.equal(keep.ok && keep.model, 'gemini-pro-test', 'keeps the preferred model when available');
    const bad = await ai.testGeminiKey('AIza-nope');
    assert.equal(bad.ok, false);
    if (!bad.ok) assert.match(bad.error, /rejected/);
    const empty = await ai.testGeminiKey('  ');
    assert.equal(empty.ok, false);
  });
});

describe('bring-your-own-key storage', () => {
  test('keys persist only when "remember" is on', async () => {
    store.saveSettings({ geminiApiKey: 'AIza-abc', rememberKeys: true });
    assert.match(storage.getItem(store.SETTINGS_KEY)!, /AIza-abc/);

    store.saveSettings({ rememberKeys: false });
    assert.doesNotMatch(storage.getItem(store.SETTINGS_KEY)!, /AIza-abc/, 'key removed from disk');
    assert.equal(store.getSettings().geminiApiKey, 'AIza-abc', 'still usable in this tab');

    store.resetStorageState(); // simulates a new tab / reload
    assert.equal(store.getSettings().geminiApiKey, '');
  });

  test('exports never include keys; delete can keep or remove keys', async () => {
    await samplePlusKey('AIza-secret-123');
    const exported = JSON.stringify(await api.exportPrivacyData());
    assert.doesNotMatch(exported, /AIza-secret-123/);

    await api.deleteAllData();
    assert.equal(await api.getProfile(), null);
    assert.equal(store.getSettings().geminiApiKey, 'AIza-secret-123', 'keys kept by default');

    await api.createSampleProfile();
    await api.deleteAllData({ includeKeys: true });
    assert.equal(store.getSettings().geminiApiKey, '');
    assert.equal(storage.getItem(store.SETTINGS_KEY), null);
  });
});

describe('health memory, chat history and backups', () => {
  test('memories are deduplicated, capped and deletable', async () => {
    await samplePlusKey();
    const first = await api.addHealthMemory({ category: 'allergy_trigger', fact: 'Allergic to dust mites' });
    await assert.rejects(api.addHealthMemory({ category: 'allergy_trigger', fact: 'allergic to DUST mites' }), /already remembers/);
    await assert.rejects(api.addHealthMemory({ category: 'allergy_trigger', fact: 'x' }), ApiError);
    await api.deleteHealthMemory(first.memory.id);
    await assert.rejects(api.deleteHealthMemory(first.memory.id), /not found/);
  });

  test('chat keeps question/answer order and can be cleared', async () => {
    await samplePlusKey();
    await api.sendChatMessage('Is it safe to cycle today?');
    await api.sendChatMessage('When should I open windows?');
    const { messages } = await api.getChatHistory();
    assert.deepEqual(messages.map((m) => m.role), ['user', 'assistant', 'user', 'assistant']);
    await assert.rejects(api.sendChatMessage('x'), ApiError);
    await api.clearChatHistory();
    assert.equal((await api.getChatHistory()).messages.length, 0);
  });

  test('export -> restore round-trips everything; invalid backups are rejected', async () => {
    const user = await samplePlusKey();
    await api.addHealthMemory({ category: 'medication', fact: 'Carries a rescue inhaler' });
    const backup = await api.exportPrivacyData();
    await api.deleteAllData();
    const { user: restored } = await api.importPrivacyData(JSON.parse(JSON.stringify(backup)));
    assert.equal(restored.id, user.id);
    assert.equal((await api.getHealthAdvisor()).memories[0].fact, 'Carries a rescue inhaler');
    await assert.rejects(api.importPrivacyData({ hello: 'world' }), /not a valid BreatheWise backup/);
    await assert.rejects(api.importPrivacyData(null), /not a valid/);
  });
});

describe('challenges, streaks and leaderboard', () => {
  test('a challenge awards points once per day and streaks continue', async () => {
    const user = await samplePlusKey();
    const { challenges } = await api.getChallenges();
    const target = challenges.find((c) => !c.isCustom)!;
    const res = await api.completeChallenge(target.id);
    assert.equal(res.user.points, user.points + target.points);
    await assert.rejects(api.completeChallenge(target.id), (err: unknown) => err instanceof ApiError && err.status === 409);
    assert.equal((await api.getChallenges()).challenges.find((c) => c.id === target.id)!.completedToday, true);
    await assert.rejects(api.completeChallenge('nope'), /not found/);
  });

  test('a missed day resets the streak', async () => {
    await samplePlusKey();
    const raw = JSON.parse(storage.getItem(DATA_KEY)!);
    raw.user.streakDays = 9;
    raw.user.lastCompletionDate = '2020-01-01';
    storage.setItem(DATA_KEY, JSON.stringify(raw));
    assert.equal((await api.getProfile())!.streakDays, 0, 'broken streak shows as 0');
    const { challenges } = await api.getChallenges();
    const res = await api.completeChallenge(challenges[0].id);
    assert.equal(res.user.streakDays, 1);
  });

  test('custom challenges: create, validate, cap and delete; seeded ones are permanent', async () => {
    await samplePlusKey();
    const payload = {
      title: 'Walking School Bus',
      description: 'Walk the kids to school together.',
      category: 'Mobility' as const,
      difficulty: 'Starter' as const,
      points: 40,
      co2SavedKg: 1.1,
      pm25ImpactNote: 'Fewer idling engines.',
    };
    await assert.rejects(api.createChallenge({ ...payload, points: 999 }), ApiError);
    const ids: string[] = [];
    for (let i = 0; i < 30; i++) ids.push((await api.createChallenge(payload)).challenge.id);
    await assert.rejects(api.createChallenge(payload), /up to 30/);
    await api.deleteChallenge(ids[0]);
    await assert.rejects(api.deleteChallenge('ch-no-idle-dropoff'), /not found/);
  });

  test('leaderboard respects opt-out and anonymous mode', async () => {
    const user = await samplePlusKey();
    const board = await api.getLeaderboard('global');
    assert.equal(board.entries.filter((e) => e.isCurrentUser).length, 1);
    const city = await api.getLeaderboard('city');
    assert.ok(city.entries.every((e) => e.city === 'New Delhi'));

    await api.updateProfile({ privacy: { leaderboardOptIn: false } });
    const hidden = await api.getLeaderboard('global');
    assert.equal(hidden.currentUserRank, null);

    await api.updateProfile({ privacy: { leaderboardOptIn: true, anonymousMode: true } });
    const me = (await api.getLeaderboard('global')).entries.find((e) => e.isCurrentUser)!;
    assert.equal(me.publicName, user.anonymousHandle);
    assert.equal(me.neighborhood, 'Private District');
  });
});

describe('fitness log', () => {
  test('imports score respiratory load; dates are validated', async () => {
    await samplePlusKey();
    const workout = {
      provider: 'manual' as const,
      title: 'Roadside Tempo Run',
      activityType: 'Running',
      durationMin: 60,
      distanceKm: 10,
      avgHeartRate: 160,
      outdoor: true,
    };
    const { activities } = await api.importFitnessActivity({ ...workout, recordedAt: '2025-01-15' });
    const run = activities.find((a) => a.title === 'Roadside Tempo Run')!;
    assert.equal(run.recordedAt, '2025-01-15T00:00:00.000Z');
    assert.ok(['Elevated', 'High'].includes(run.respiratoryLoadIndex));
    await assert.rejects(api.importFitnessActivity({ ...workout, recordedAt: '2999-01-01' }), /future/);
    await assert.rejects(api.importFitnessActivity({ ...workout, durationMin: 0 }), ApiError);
    await api.deleteFitnessActivity(run.id);
    await assert.rejects(api.deleteFitnessActivity(run.id), /not found/);
  });

  test('without live data a conservative PM2.5 estimate is used', async () => {
    await samplePlusKey();
    mock.restore();
    mock = installMockFetch({ airQualityDown: true });
    const raw = JSON.parse(storage.getItem(DATA_KEY)!);
    raw.user.profile.latitude = -10.5; // uncached coordinates
    storage.setItem(DATA_KEY, JSON.stringify(raw));
    const { activities } = await api.importFitnessActivity({
      provider: 'manual',
      title: 'Offline Walk',
      activityType: 'Brisk Walk',
      durationMin: 20,
      distanceKm: 2,
      avgHeartRate: null,
      outdoor: true,
    });
    assert.equal(activities.find((a) => a.title === 'Offline Walk')!.ambientPm25, 42);
  });
});

describe('offline advisor', () => {
  test('extracts first-person health facts and ignores questions', async () => {
    const { extractHealthMemoriesHeuristic } = await import('../src/lib/offlineAdvisor.ts');
    const facts = extractHealthMemoriesHeuristic('I have asthma triggered by cold air. My son is allergic to dust. What is the AQI today?');
    assert.equal(facts.length, 2);
    assert.deepEqual(extractHealthMemoriesHeuristic('Is it safe to run today?'), []);
  });
});

describe('browser compatibility', () => {
  test('no regex lookbehind in app code (breaks whole modules on Safari < 16.4)', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(entry.name)) files.push(p);
      }
    };
    walk(path.resolve(import.meta.dirname, '..', 'src'));
    const offenders = files.filter((f) => /\(\?<[=!]/.test(fs.readFileSync(f, 'utf8')));
    assert.deepEqual(offenders, []);
  });

  test('timeoutSignal works when AbortSignal.timeout is missing (older Safari)', async () => {
    const { timeoutSignal } = await import('../src/lib/net.ts');
    const original = (AbortSignal as unknown as { timeout?: unknown }).timeout;
    (AbortSignal as unknown as { timeout?: unknown }).timeout = undefined;
    try {
      const signal = timeoutSignal(10);
      assert.equal(signal.aborted, false);
      await new Promise((r) => setTimeout(r, 30));
      assert.equal(signal.aborted, true);
    } finally {
      (AbortSignal as unknown as { timeout?: unknown }).timeout = original;
    }
  });
});

describe('stored data parse cache', () => {
  test('sees writes from other tabs and is not corrupted by caller mutation', async () => {
    await samplePlusKey();
    const first = await api.getProfile();
    assert.ok(first);
    first.displayName = 'Mutated by caller';
    assert.notEqual((await api.getProfile())?.displayName, 'Mutated by caller');

    // Simulate another tab rewriting storage
    const raw = JSON.parse(storage.getItem(DATA_KEY) as string);
    raw.user.displayName = 'Renamed elsewhere';
    storage.setItem(DATA_KEY, JSON.stringify(raw));
    assert.equal((await api.getProfile())?.displayName, 'Renamed elsewhere');
  });

  test('corrupt JSON is preserved for recovery instead of silently discarded', async () => {
    storage.setItem(DATA_KEY, '{"version":1,"user":');
    assert.equal(await api.getProfile(), null);
    assert.ok(storage.getItem('breathewise:data:recovery'));
  });
});
