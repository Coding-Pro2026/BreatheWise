import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { makeClient, startTestServer, type TestServer } from './helpers/server.ts';

let server: TestServer;
let call: ReturnType<typeof makeClient>;

before(async () => {
  server = await startTestServer();
  call = makeClient(server.baseUrl);
});

after(async () => {
  await server?.stop();
});

async function demoLogin(): Promise<{ token: string; user: any }> {
  const res = await call('POST', '/api/auth/demo');
  assert.equal(res.status, 201, res.text);
  assert.ok(res.body.token);
  return res.body;
}

describe('platform & security basics', () => {
  test('health and config endpoints respond', async () => {
    const health = await call('GET', '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.body.ok, true);

    const config = await call('GET', '/api/auth/config');
    assert.equal(config.status, 200);
    assert.equal(config.body.aiConfigured, false);
    assert.equal(config.body.googleConfigured, false);
  });

  test('security headers and no-store caching on API responses', async () => {
    const res = await call('GET', '/api/auth/config');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('x-powered-by'), null);
  });

  test('unknown API route returns JSON 404', async () => {
    const res = await call('GET', '/api/does-not-exist');
    assert.equal(res.status, 404);
    assert.ok(res.body.error);
  });

  test('malformed JSON body returns a clean 400 JSON error', async () => {
    const res = await call('POST', '/api/auth/login', { rawBody: '{"email": ' });
    assert.equal(res.status, 400);
    assert.equal(res.body.error, 'Malformed request body.');
  });

  test('private routes require a bearer token', async () => {
    for (const [method, url] of [
      ['GET', '/api/auth/me'],
      ['GET', '/api/challenges'],
      ['GET', '/api/fitness/status'],
      ['GET', '/api/privacy/export'],
      ['POST', '/api/assistant/plan'],
    ] as const) {
      const res = await call(method, url);
      assert.equal(res.status, 401, `${method} ${url}`);
    }
    const bogus = await call('GET', '/api/auth/me', { token: 'not-a-real-token' });
    assert.equal(bogus.status, 401);
  });

  test('OAuth popup posts only to its own origin and carries a nonce CSP', async () => {
    const res = await call('GET', '/auth/google/callback?code=x&state=forged');
    assert.equal(res.status, 400);
    assert.match(res.text, /postMessage\(data, window\.location\.origin\)/);
    assert.doesNotMatch(res.text, /postMessage\(data, '\*'\)/);
    const csp = res.headers.get('content-security-policy') || '';
    assert.match(csp, /script-src 'nonce-[A-Za-z0-9+/=]+'/);
    const nonce = /nonce-([A-Za-z0-9+/=]+)/.exec(csp)?.[1];
    assert.ok(nonce && res.text.includes(`nonce="${nonce}"`));
  });

  test('invalid OAuth exchange code is rejected', async () => {
    const res = await call('POST', '/api/auth/exchange', { body: { exchangeCode: 'nope' } });
    assert.equal(res.status, 401);
  });
});

describe('email/password accounts', () => {
  test('registration validates, geocodes the city, and blocks duplicates', async () => {
    const weak = await call('POST', '/api/auth/register', {
      body: { email: 'weak@example.com', password: 'short', displayName: 'Weak User' },
    });
    assert.equal(weak.status, 400);

    const ok = await call('POST', '/api/auth/register', {
      body: { email: 'Priya@Example.com', password: 'correct horse battery', displayName: 'Priya Sharma', city: 'London' },
    });
    assert.equal(ok.status, 201, ok.text);
    assert.equal(ok.body.user.email, 'priya@example.com');
    assert.equal(ok.body.user.profile.city, 'London');
    assert.ok(Math.abs(ok.body.user.profile.latitude - 51.5) < 0.2, 'London coordinates, not New Delhi defaults');
    assert.equal(ok.body.user.isDemo, false);
    assert.equal('passwordHash' in ok.body.user, false);

    const dup = await call('POST', '/api/auth/register', {
      body: { email: 'priya@example.com', password: 'another password', displayName: 'Priya Again' },
    });
    assert.equal(dup.status, 409);
  });

  test('login succeeds with the right password and fails otherwise', async () => {
    const wrong = await call('POST', '/api/auth/login', { body: { email: 'priya@example.com', password: 'wrong password' } });
    assert.equal(wrong.status, 401);
    const unknown = await call('POST', '/api/auth/login', { body: { email: 'nobody@example.com', password: 'whatever123' } });
    assert.equal(unknown.status, 401);
    assert.equal(unknown.body.error, wrong.body.error, 'same message for unknown email and wrong password');

    const good = await call('POST', '/api/auth/login', { body: { email: 'PRIYA@example.com', password: 'correct horse battery' } });
    assert.equal(good.status, 200);
    const me = await call('GET', '/api/auth/me', { token: good.body.token });
    assert.equal(me.status, 200);
    assert.equal(me.body.user.displayName, 'Priya Sharma');

    const logout = await call('POST', '/api/auth/logout', { token: good.body.token });
    assert.equal(logout.status, 200);
    const after = await call('GET', '/api/auth/me', { token: good.body.token });
    assert.equal(after.status, 401, 'token revoked after logout');
  });
});

describe('live air quality', () => {
  test('rejects invalid coordinates', async () => {
    const res = await call('GET', '/api/air-quality?lat=999&lon=0&city=X');
    assert.equal(res.status, 400);
  });

  test('returns complete, gap-free series and a real daily PM10 average', async () => {
    const res = await call('GET', '/api/air-quality?lat=28.6139&lon=77.209&city=New%20Delhi&country=India');
    assert.equal(res.status, 200, res.text);
    const aq = res.body.airQuality;
    assert.equal(aq.city, 'New Delhi');
    assert.equal(aq.country, 'India');
    assert.equal(aq.hourly.length, 24);
    assert.equal(aq.hourly48.length, 48);
    assert.ok(aq.dailyTrends.length >= 5 && aq.dailyTrends.length <= 7);
    assert.ok(aq.dailyTrends.some((d: any) => d.dayLabel === 'Today'));
    for (const pt of aq.hourly48) {
      assert.ok(pt.pm25 > 0, `gap at ${pt.time} must be forward-filled, not 0`);
    }
    for (const d of aq.dailyTrends) {
      assert.equal(typeof d.avgPm10, 'number');
      assert.ok(d.avgPm10 > d.avgPm25, 'mock PM10 is 1.6x PM2.5');
    }
    assert.match(aq.bestVentilationWindow.startHour, /^\d\d:\d\d$/);
  });

  test('city search returns geocoder results and presets for short queries', async () => {
    const res = await call('GET', '/api/air-quality/cities?q=London');
    assert.equal(res.status, 200);
    assert.equal(res.body.cities[0].name, 'London');
    const presets = await call('GET', '/api/air-quality/cities?q=a');
    assert.ok(presets.body.cities.length >= 6);
  });
});

describe('AI assistant, chat & health advisor (offline fallback)', () => {
  test('plan generation works without an API key and its challenge can be added', async () => {
    const { token } = await demoLogin();
    const res = await call('POST', '/api/assistant/plan', { token });
    assert.equal(res.status, 200, res.text);
    const plan = res.body.plan;
    assert.equal(plan.engine, 'offline');
    assert.equal(plan.dailyRoutines.length, 4);
    assert.ok(plan.indoorHacks.length >= 3);
    assert.ok(plan.executiveSummary.length > 20);

    const saved = await call('GET', '/api/assistant/plan', { token });
    assert.equal(saved.body.plan.id, plan.id);

    const ch = await call('POST', '/api/challenges', {
      token,
      body: {
        title: plan.suggestedChallenge.title,
        description: plan.suggestedChallenge.description,
        category: 'Community Action',
        difficulty: 'Standard',
        points: plan.suggestedChallenge.points,
        co2SavedKg: plan.suggestedChallenge.co2SavedKg,
        pm25ImpactNote: `Tailored for ${plan.city} via BreatheWise.`,
      },
    });
    assert.equal(ch.status, 201, ch.text);
  });

  test('chat replies, remembers health facts, and returns the latest history in order', async () => {
    const { token } = await demoLogin();
    const res = await call('POST', '/api/assistant/chat', {
      token,
      body: { message: 'I have asthma triggered by cold air. Is a run safe today?' },
    });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.engine, 'offline');
    assert.ok(res.body.assistantMessage.content.length > 20);
    assert.ok(res.body.newlyRemembered.length >= 1, 'asthma statement remembered');

    const health = await call('GET', '/api/health-advisor', { token });
    assert.ok(health.body.memories.some((m: any) => /asthma/i.test(m.fact)));

    await call('POST', '/api/assistant/chat', { token, body: { message: 'When should I open windows?' } });
    const history = await call('GET', '/api/assistant/chat', { token });
    const roles = history.body.messages.map((m: any) => m.role);
    assert.deepEqual(roles, ['user', 'assistant', 'user', 'assistant']);
    assert.match(history.body.messages[2].content, /open windows/);

    const tooShort = await call('POST', '/api/assistant/chat', { token, body: { message: 'x' } });
    assert.equal(tooShort.status, 400);
  });

  test('health profile, memories, and advice are private and validated', async () => {
    const a = await demoLogin();
    const b = await demoLogin();

    const profile = await call('PUT', '/api/health-advisor/profile', {
      token: a.token,
      body: {
        conditions: ['Asthma'],
        pollutantTriggers: ['PM2.5 Fine Smoke', 'Cold Dry Winter Air'],
        medications: ['Rescue Inhaler (Albuterol / Salbutamol)'],
        additionalNotes: 'Walks to the metro at 08:15.',
      },
    });
    assert.equal(profile.status, 200, profile.text);

    const mem = await call('POST', '/api/health-advisor/memories', {
      token: a.token,
      body: { category: 'allergy_trigger', fact: 'Allergic to dust mites' },
    });
    assert.equal(mem.status, 201);
    const dup = await call('POST', '/api/health-advisor/memories', {
      token: a.token,
      body: { category: 'allergy_trigger', fact: 'allergic to DUST mites' },
    });
    assert.equal(dup.status, 409, 'duplicate memory rejected');

    // User B can neither see nor delete user A's memory
    const bView = await call('GET', '/api/health-advisor', { token: b.token });
    assert.equal(bView.body.memories.length, 0);
    const bDelete = await call('DELETE', `/api/health-advisor/memories/${mem.body.memory.id}`, { token: b.token });
    assert.equal(bDelete.status, 404);

    const advice = await call('POST', '/api/health-advisor/recommendations', { token: a.token });
    assert.equal(advice.status, 200, advice.text);
    assert.equal(advice.body.advice.engine, 'offline');
    assert.ok(advice.body.advice.dayByDayForecast.length >= 1);
    assert.ok(['Safe', 'Caution', 'Avoid Outdoors'].includes(advice.body.advice.dayByDayForecast[0].verdict));
    assert.ok(
      advice.body.advice.medicationReminders.some((r: string) => /Albuterol/i.test(r)),
      'offline advice references the saved rescue inhaler'
    );

    const ownDelete = await call('DELETE', `/api/health-advisor/memories/${mem.body.memory.id}`, { token: a.token });
    assert.equal(ownDelete.status, 200);
  });
});

describe('community challenges & leaderboard', () => {
  test('completion awards points once per day, even under concurrent submits', async () => {
    const { token, user } = await demoLogin();
    const list = await call('GET', '/api/challenges', { token });
    assert.ok(list.body.challenges.length >= 8);
    const target = list.body.challenges.find((c: any) => !c.isCustom);

    const [r1, r2] = await Promise.all([
      call('POST', `/api/challenges/${target.id}/complete`, { token }),
      call('POST', `/api/challenges/${target.id}/complete`, { token }),
    ]);
    const statuses = [r1.status, r2.status].sort();
    assert.deepEqual(statuses, [200, 409]);

    const me = await call('GET', '/api/auth/me', { token });
    assert.equal(me.body.user.points, user.points + target.points);
    assert.equal(me.body.user.completedChallengesCount, user.completedChallengesCount + 1);
    assert.ok(me.body.user.streakDays >= 1);

    const missing = await call('POST', '/api/challenges/does-not-exist/complete', { token });
    assert.equal(missing.status, 404);
  });

  test('custom challenges are validated, private to their owner, and deletable', async () => {
    const a = await demoLogin();
    const b = await demoLogin();
    const bad = await call('POST', '/api/challenges', { token: a.token, body: { title: 'x' } });
    assert.equal(bad.status, 400);

    const created = await call('POST', '/api/challenges', {
      token: a.token,
      body: {
        title: 'Walking School Bus Friday',
        description: 'Walk the kids to school together in a group.',
        category: 'Mobility',
        difficulty: 'Starter',
        points: 40,
        co2SavedKg: 1.1,
        pm25ImpactNote: 'Fewer engines idling at the school gate.',
      },
    });
    assert.equal(created.status, 201, created.text);
    const id = created.body.challenge.id;

    const bList = await call('GET', '/api/challenges', { token: b.token });
    assert.ok(!bList.body.challenges.some((c: any) => c.id === id), 'not visible to other users');
    const bComplete = await call('POST', `/api/challenges/${id}/complete`, { token: b.token });
    assert.equal(bComplete.status, 404);
    const bDelete = await call('DELETE', `/api/challenges/${id}`, { token: b.token });
    assert.equal(bDelete.status, 404);

    const del = await call('DELETE', `/api/challenges/${id}`, { token: a.token });
    assert.equal(del.status, 200);
    const seeded = (await call('GET', '/api/challenges', { token: a.token })).body.challenges.find((c: any) => !c.isCustom);
    const delSeeded = await call('DELETE', `/api/challenges/${seeded.id}`, { token: a.token });
    assert.equal(delSeeded.status, 404, 'shared seeded challenges cannot be deleted');
  });

  test('leaderboard respects opt-out and hides other sandbox users', async () => {
    const a = await demoLogin();
    const b = await demoLogin();

    const boardA = await call('GET', '/api/leaderboard?scope=global', { token: a.token });
    assert.equal(boardA.status, 200);
    const selfRows = boardA.body.entries.filter((e: any) => e.isCurrentUser);
    assert.equal(selfRows.length, 1, 'sees self');
    assert.ok(b.user.displayName.includes('Test Sandbox'));
    assert.ok(
      !boardA.body.entries.some((e: any) => !e.isCurrentUser && e.publicName.includes('Test Sandbox')),
      'other sandbox users are hidden'
    );
    for (const e of boardA.body.entries) {
      assert.equal('email' in e, false);
    }

    await call('PUT', '/api/profile', { token: a.token, body: { privacy: { leaderboardOptIn: false } } });
    const hidden = await call('GET', '/api/leaderboard?scope=global', { token: a.token });
    assert.equal(hidden.body.currentUserRank, null);
    assert.equal(hidden.body.optedIn, false);

    await call('PUT', '/api/profile', { token: a.token, body: { privacy: { leaderboardOptIn: true, anonymousMode: true } } });
    const anon = await call('GET', '/api/leaderboard?scope=city', { token: a.token });
    const me = anon.body.entries.find((e: any) => e.isCurrentUser);
    assert.equal(me.publicName, a.user.anonymousHandle);
    assert.equal(me.neighborhood, 'Private District');
  });
});

describe('profile, fitness & privacy', () => {
  test('profile updates are validated', async () => {
    const { token } = await demoLogin();
    const bad = await call('PUT', '/api/profile', { token, body: { preferences: { theme: 'neon' } } });
    assert.equal(bad.status, 400);
    const ok = await call('PUT', '/api/profile', {
      token,
      body: { preferences: { theme: 'dark', accent: 'pine' }, profile: { householdSize: 5 } },
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.user.preferences.theme, 'dark');
    assert.equal(ok.body.user.preferences.accent, 'pine');
    assert.equal(ok.body.user.profile.householdSize, 5);
  });

  test('workout import scores load, accepts plain dates, rejects future dates, isolates users', async () => {
    const a = await demoLogin();
    const b = await demoLogin();
    const workout = {
      provider: 'manual',
      title: 'Roadside Tempo Run',
      activityType: 'Running',
      durationMin: 60,
      distanceKm: 10,
      avgHeartRate: 160,
      outdoor: true,
    };
    const res = await call('POST', '/api/fitness/import', { token: a.token, body: { ...workout, recordedAt: '2025-01-15' } });
    assert.equal(res.status, 201, res.text);
    const imported = res.body.activities.find((x: any) => x.title === 'Roadside Tempo Run');
    assert.ok(imported);
    assert.equal(imported.recordedAt, '2025-01-15T00:00:00.000Z');
    assert.ok(['Elevated', 'High'].includes(imported.respiratoryLoadIndex), 'hard outdoor run in smog is a heavy load');

    const future = await call('POST', '/api/fitness/import', { token: a.token, body: { ...workout, recordedAt: '2999-01-01' } });
    assert.equal(future.status, 400);

    const bDelete = await call('DELETE', `/api/fitness/activities/${imported.id}`, { token: b.token });
    assert.equal(bDelete.status, 404);
    const aDelete = await call('DELETE', `/api/fitness/activities/${imported.id}`, { token: a.token });
    assert.equal(aDelete.status, 200);

    const status = await call('GET', '/api/fitness/status', { token: a.token });
    assert.equal(status.body.connections.length, 2);
    assert.ok(status.body.connections.every((c: any) => c.configuredOnServer === false));
    const sync = await call('POST', '/api/fitness/strava/sync', { token: a.token });
    assert.equal(sync.status, 404, 'no connection to sync');
  });

  test('export contains the user data and account deletion erases everything', async () => {
    const { token } = await demoLogin();
    await call('POST', '/api/assistant/chat', { token, body: { message: 'Is it safe to cycle today?' } });
    const exp = await call('GET', '/api/privacy/export', { token });
    assert.equal(exp.status, 200);
    assert.ok(exp.body.account.id);
    assert.ok(Array.isArray(exp.body.advisorConversations) && exp.body.advisorConversations.length === 2);
    assert.ok(Array.isArray(exp.body.customChallenges));

    const clear = await call('DELETE', '/api/privacy/chat', { token });
    assert.equal(clear.status, 200);
    const chats = await call('GET', '/api/assistant/chat', { token });
    assert.equal(chats.body.messages.length, 0);

    const del = await call('DELETE', '/api/privacy/account', { token });
    assert.equal(del.status, 200);
    const me = await call('GET', '/api/auth/me', { token });
    assert.equal(me.status, 401, 'sessions are removed with the account');
  });
});

describe('rate limiting', () => {
  test('login attempts are throttled with Retry-After', async () => {
    let last = 0;
    let retryAfter: string | null = null;
    for (let i = 0; i < 17; i++) {
      const res = await call('POST', '/api/auth/login', { body: { email: 'brute@example.com', password: `guess-${i}` } });
      last = res.status;
      retryAfter = res.headers.get('retry-after');
    }
    assert.equal(last, 429);
    assert.ok(Number(retryAfter) >= 1);
  });
});
