import 'dotenv/config';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';
import { db, initDatabase, generateAnonymousHandle } from './server/db.ts';
import {
  createOneTimeExchangeCode,
  consumeOneTimeExchangeCode,
  createSession,
  decryptSecret,
  encryptSecret,
  hashPassword,
  rateLimit,
  requireAuth,
  revokeSession,
  verifyPassword,
  type AuthenticatedRequest,
} from './server/security.ts';
import { fetchAirQuality, searchCities, WINTER_SMOG_PRESETS } from './server/airQuality.ts';
import {
  extractHealthMemoriesFromMessage,
  generateAdvisorChatReply,
  generatePersonalizedHealthAdvice,
  generateTailoredAirPlan,
} from './server/gemini.ts';
import type {
  AiActionPlan,
  ChallengeItem,
  ChatMessage,
  FitnessActivity,
  FitnessConnection,
  HealthConditionProfile,
  HealthMemoryFact,
  LeaderboardEntry,
  PersonalizedHealthAdvice,
  UserAccount,
} from './src/types.ts';

initDatabase();

const app = express();
const PORT = Number(process.env.PORT || 3000);

app.set('trust proxy', 1);
app.use(express.json({ limit: '512kb' }));

// Baseline security headers (preserving iframe embedding for AI Studio preview)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self)');
  next();
});

function getAppUrl(req?: Request): string {
  if (process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL') {
    return process.env.APP_URL.replace(/\/+$/, '');
  }
  if (req) {
    const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
    const host = req.headers['x-forwarded-host'] || req.get('host') || `localhost:${PORT}`;
    return `${proto}://${host}`.replace(/\/+$/, '');
  }
  return `http://localhost:${PORT}`;
}

function getTodayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function getYesterdayIsoDate(): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

function computeRespiratoryLoad(
  pm25: number,
  outdoor: boolean,
  durationMin: number,
  avgHr: number | null
): { index: FitnessActivity['respiratoryLoadIndex']; note: string } {
  const effectivePm25 = outdoor ? pm25 : pm25 * 0.35;
  const exertionFactor = avgHr ? (avgHr >= 150 ? 1.6 : avgHr >= 125 ? 1.25 : 1.0) : 1.15;
  const doseScore = effectivePm25 * exertionFactor * (Math.min(durationMin, 120) / 35);

  if (doseScore < 20) {
    return {
      index: 'Low',
      note: outdoor
        ? `Low particulate inhalation dose (${pm25} µg/m³ PM2.5). Safe outdoor exertion window.`
        : 'Indoor filtered setting kept respiratory particulate load minimal.',
    };
  }
  if (doseScore < 55) {
    return {
      index: 'Moderate',
      note: outdoor
        ? `Moderate ambient PM2.5 (${pm25} µg/m³). Keep routes off major arterial roads and favor nasal breathing.`
        : 'Moderate background infiltration; run HEPA purifier on medium during recovery.',
    };
  }
  if (doseScore < 105) {
    return {
      index: 'Elevated',
      note: `Elevated inhaled dose during ${durationMin} min exertion at ${pm25} µg/m³ PM2.5. Shift high-intensity intervals indoors on similar winter smog days.`,
    };
  }
  return {
    index: 'High',
    note: `High particulate exposure (${pm25} µg/m³ PM2.5 outdoors). Move vigorous sessions indoors or wear a well-sealed N95/FFP2 respirator during severe haze.`,
  };
}

function loadUserAccount(userId: string): UserAccount | null {
  const row = db
    .prepare(`
      SELECT
        u.id, u.email, u.display_name, u.anonymous_handle, u.auth_provider, u.is_demo,
        u.points, u.streak_days, u.co2_saved_kg, u.completed_challenges_count, u.created_at,
        p.city, p.neighborhood, p.latitude, p.longitude, p.household_size,
        p.has_children, p.has_seniors, p.respiratory_sensitivity, p.commute_mode,
        p.home_heating, p.has_air_purifier, p.cooking_fuel,
        p.theme, p.accent, p.density, p.aqi_scale, p.temp_unit, p.distance_unit, p.reduced_motion,
        p.leaderboard_opt_in, p.anonymous_mode, p.share_neighborhood_on_card, p.fitness_data_opt_in
      FROM users u
      JOIN user_profiles p ON p.user_id = u.id
      WHERE u.id = ?
    `)
    .get(userId) as Record<string, unknown> | undefined;

  if (!row) return null;

  return {
    id: String(row.id),
    email: String(row.email),
    displayName: String(row.display_name),
    anonymousHandle: String(row.anonymous_handle),
    authProvider: row.auth_provider as UserAccount['authProvider'],
    isDemo: Boolean(row.is_demo),
    points: Number(row.points),
    streakDays: Number(row.streak_days),
    co2SavedKg: Number(Number(row.co2_saved_kg).toFixed(1)),
    completedChallengesCount: Number(row.completed_challenges_count),
    createdAt: String(row.created_at),
    profile: {
      city: String(row.city),
      neighborhood: String(row.neighborhood),
      latitude: Number(row.latitude),
      longitude: Number(row.longitude),
      householdSize: Number(row.household_size),
      hasChildren: Boolean(row.has_children),
      hasSeniors: Boolean(row.has_seniors),
      respiratorySensitivity: row.respiratory_sensitivity as UserAccount['profile']['respiratorySensitivity'],
      commuteMode: row.commute_mode as UserAccount['profile']['commuteMode'],
      homeHeating: row.home_heating as UserAccount['profile']['homeHeating'],
      hasAirPurifier: Boolean(row.has_air_purifier),
      cookingFuel: row.cooking_fuel as UserAccount['profile']['cookingFuel'],
    },
    preferences: {
      theme: row.theme === 'dark' ? 'dark' : 'light',
      accent: (['teal', 'nordic', 'pine', 'amber'].includes(String(row.accent))
        ? row.accent
        : 'teal') as UserAccount['preferences']['accent'],
      density: row.density === 'compact' ? 'compact' : 'comfortable',
      aqiScale: row.aqi_scale === 'eu' ? 'eu' : 'us',
      tempUnit: row.temp_unit === 'f' ? 'f' : 'c',
      distanceUnit: row.distance_unit === 'mi' ? 'mi' : 'km',
      reducedMotion: Boolean(row.reduced_motion),
    },
    privacy: {
      leaderboardOptIn: Boolean(row.leaderboard_opt_in),
      anonymousMode: Boolean(row.anonymous_mode),
      shareNeighborhoodOnCard: Boolean(row.share_neighborhood_on_card),
      fitnessDataOptIn: Boolean(row.fitness_data_opt_in),
    },
  };
}

function getUserFitnessActivities(userId: string): FitnessActivity[] {
  const rows = db
    .prepare(`
      SELECT id, provider, title, activity_type, duration_min, distance_km, avg_heart_rate,
             outdoor, recorded_at, ambient_pm25, respiratory_load_index, guidance_note
      FROM fitness_activities
      WHERE user_id = ?
      ORDER BY recorded_at DESC
      LIMIT 30
    `)
    .all(userId) as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: String(r.id),
    provider: r.provider as FitnessActivity['provider'],
    title: String(r.title),
    activityType: String(r.activity_type),
    durationMin: Number(r.duration_min),
    distanceKm: Number(r.distance_km),
    avgHeartRate: r.avg_heart_rate !== null ? Number(r.avg_heart_rate) : null,
    outdoor: Boolean(r.outdoor),
    recordedAt: String(r.recorded_at),
    ambientPm25: Number(r.ambient_pm25),
    respiratoryLoadIndex: r.respiratory_load_index as FitnessActivity['respiratoryLoadIndex'],
    guidanceNote: String(r.guidance_note),
  }));
}

function escapeHtmlAttr(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderPopupResultHtml(payload: Record<string, unknown>, message: string): string {
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>BreatheWise Authorization</title></head>
  <body style="font-family: system-ui, sans-serif; padding: 24px; color: #0f172a; background: #f8fafc;">
    <p>${escapeHtmlAttr(message)}</p>
    <script>
      (function () {
        var data = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(data, '*');
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
  </body>
</html>`;
}

// ============================================================================
// AUTH CONFIGURATION & PUBLIC ROUTES
// ============================================================================

app.get('/api/auth/config', (req, res) => {
  res.json({
    googleConfigured: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
    stravaConfigured: Boolean(process.env.STRAVA_CLIENT_ID && process.env.STRAVA_CLIENT_SECRET),
    fitbitConfigured: Boolean(process.env.FITBIT_CLIENT_ID && process.env.FITBIT_CLIENT_SECRET),
    appUrl: getAppUrl(req),
  });
});

// Quick isolated test sandbox login (strictly per-session private user)
app.post('/api/auth/demo', rateLimit('auth_demo', 20, 60_000), (_req, res) => {
  try {
    const userId = `demo_${crypto.randomUUID()}`;
    const email = `sandbox_${userId.slice(5, 13)}@breathewise.local`;
    const handle = generateAnonymousHandle();

    const tx = db.transaction(() => {
      db.prepare(`
        INSERT INTO users (
          id, email, display_name, anonymous_handle, auth_provider, is_demo,
          points, streak_days, co2_saved_kg, completed_challenges_count
        ) VALUES (?, ?, ?, ?, 'demo', 1, 185, 3, 7.6, 3)
      `).run(userId, email, 'Alex Rivera (Test Sandbox)', handle);

      db.prepare(`
        INSERT INTO user_profiles (
          user_id, city, neighborhood, latitude, longitude, household_size,
          has_children, has_seniors, respiratory_sensitivity, commute_mode,
          home_heating, has_air_purifier, cooking_fuel
        ) VALUES (?, 'New Delhi', 'South District', 28.6139, 77.209, 4, 1, 1, 'mild', 'car_petrol', 'electric_heat_pump', 1, 'gas')
      `).run(userId);

      // Seed 2 realistic sample activities scoped solely to this private test user
      const now = Date.now();
      db.prepare(`
        INSERT INTO fitness_activities (
          id, user_id, provider, title, activity_type, duration_min, distance_km,
          avg_heart_rate, outdoor, recorded_at, ambient_pm25, respiratory_load_index, guidance_note
        ) VALUES (?, ?, 'manual', ?, 'Indoor Cycling', 38, 14.2, 136, 0, ?, 92, 'Low', ?)
      `).run(
        crypto.randomUUID(),
        userId,
        'Indoor Trainer Tempo Session',
        new Date(now - 3600_000 * 6).toISOString(),
        'Indoor filtered setting kept respiratory particulate load minimal despite high winter haze.'
      );

      db.prepare(`
        INSERT INTO fitness_activities (
          id, user_id, provider, title, activity_type, duration_min, distance_km,
          avg_heart_rate, outdoor, recorded_at, ambient_pm25, respiratory_load_index, guidance_note
        ) VALUES (?, ?, 'manual', ?, 'Brisk Walk', 28, 2.4, 108, 1, ?, 74, 'Elevated', ?)
      `).run(
        crypto.randomUUID(),
        userId,
        'Afternoon Park Loop',
        new Date(now - 3600_000 * 24).toISOString(),
        'Elevated inhaled dose during 28 min exertion at 74 µg/m³ PM2.5. Shift outdoor walks to lowest afternoon PM2.5 window.'
      );
    });
    tx();

    const token = createSession(userId);
    const user = loadUserAccount(userId);
    res.status(201).json({ token, user });
  } catch (err) {
    console.error('Demo login failed:', err);
    res.status(500).json({ error: 'Unable to start test sandbox session.' });
  }
});

const registerSchema = z.object({
  email: z.string().trim().email().max(160),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
  displayName: z.string().trim().min(2).max(60),
  city: z.string().trim().min(2).max(80).optional(),
  neighborhood: z.string().trim().min(2).max(80).optional(),
});

app.post('/api/auth/register', rateLimit('auth_register', 10, 60_000), (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration data.' });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (existing) {
    res.status(409).json({ error: 'An account with this email already exists. Please sign in.' });
    return;
  }

  try {
    const userId = crypto.randomUUID();
    const passwordHash = hashPassword(parsed.data.password);
    const handle = generateAnonymousHandle();

    const tx = db.transaction(() => {
      db.prepare(`
        INSERT INTO users (id, email, password_hash, display_name, anonymous_handle, auth_provider, is_demo)
        VALUES (?, ?, ?, ?, ?, 'password', 0)
      `).run(userId, email, passwordHash, parsed.data.displayName, handle);

      db.prepare(`
        INSERT INTO user_profiles (user_id, city, neighborhood)
        VALUES (?, ?, ?)
      `).run(userId, parsed.data.city || 'New Delhi', parsed.data.neighborhood || 'Central District');
    });
    tx();

    const token = createSession(userId);
    const user = loadUserAccount(userId);
    res.status(201).json({ token, user });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ error: 'Unable to create account right now.' });
  }
});

const loginSchema = z.object({
  email: z.string().trim().email().max(160),
  password: z.string().min(1).max(128),
});

app.post('/api/auth/login', rateLimit('auth_login', 15, 60_000), (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please enter a valid email and password.' });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  const row = db
    .prepare('SELECT id, password_hash FROM users WHERE email = ? AND is_demo = 0')
    .get(email) as { id: string; password_hash: string | null } | undefined;

  if (!row || !row.password_hash || !verifyPassword(parsed.data.password, row.password_hash)) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }

  const token = createSession(row.id);
  const user = loadUserAccount(row.id);
  res.json({ token, user });
});

app.post('/api/auth/logout', requireAuth, (req: AuthenticatedRequest, res) => {
  if (req.sessionTokenHash) {
    revokeSession(req.sessionTokenHash);
  }
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = loadUserAccount(req.authUser!.id);
  if (!user) {
    res.status(404).json({ error: 'Account not found.' });
    return;
  }
  res.json({ user });
});

// ============================================================================
// GOOGLE OAUTH 2.0 POPUP SIGN-IN
// ============================================================================

app.get('/api/auth/google/url', rateLimit('auth_google', 20, 60_000), (req, res) => {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    res.status(503).json({
      error: 'Google Sign-In requires GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Settings → Secrets.',
      callbackUrl: `${getAppUrl(req)}/auth/google/callback`,
    });
    return;
  }

  const state = crypto.randomBytes(24).toString('base64url');
  db.prepare('DELETE FROM oauth_states WHERE expires_at < ?').run(Date.now());
  db.prepare('INSERT INTO oauth_states (state, provider, user_id, expires_at) VALUES (?, ?, NULL, ?)').run(
    state,
    'google',
    Date.now() + 10 * 60_000
  );

  const redirectUri = `${getAppUrl(req)}/auth/google/callback`;
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account',
  });

  res.json({ url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}` });
});

app.get(['/auth/google/callback', '/auth/google/callback/'], async (req, res) => {
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const state = typeof req.query.state === 'string' ? req.query.state : '';

  if (!code || !state) {
    res.status(400).send(renderPopupResultHtml({ type: 'GOOGLE_OAUTH_ERROR', error: 'Missing authorization parameters.' }, 'Authorization cancelled.'));
    return;
  }

  const stateRow = db
    .prepare('SELECT state, expires_at FROM oauth_states WHERE state = ? AND provider = ?')
    .get(state, 'google') as { state: string; expires_at: number } | undefined;

  db.prepare('DELETE FROM oauth_states WHERE state = ?').run(state);

  if (!stateRow || stateRow.expires_at < Date.now()) {
    res.status(400).send(renderPopupResultHtml({ type: 'GOOGLE_OAUTH_ERROR', error: 'Expired or invalid OAuth state.' }, 'Session expired. Please retry sign-in.'));
    return;
  }

  try {
    const redirectUri = `${getAppUrl(req)}/auth/google/callback`;
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: process.env.GOOGLE_CLIENT_ID || '',
        client_secret: process.env.GOOGLE_CLIENT_SECRET || '',
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!tokenRes.ok) {
      throw new Error('Google token exchange failed.');
    }

    const tokenJson = (await tokenRes.json()) as { access_token?: string };
    if (!tokenJson.access_token) {
      throw new Error('Google access token missing.');
    }

    const profileRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { Authorization: `Bearer ${tokenJson.access_token}` },
      signal: AbortSignal.timeout(10_000),
    });

    if (!profileRes.ok) {
      throw new Error('Unable to load Google profile.');
    }

    const gProfile = (await profileRes.json()) as {
      id: string;
      email: string;
      name?: string;
    };

    const email = gProfile.email.toLowerCase();
    let userRow = db
      .prepare('SELECT id FROM users WHERE google_sub = ? OR email = ?')
      .get(gProfile.id, email) as { id: string } | undefined;

    let userId: string;
    if (!userRow) {
      userId = crypto.randomUUID();
      const tx = db.transaction(() => {
        db.prepare(`
          INSERT INTO users (id, email, google_sub, display_name, anonymous_handle, auth_provider, is_demo)
          VALUES (?, ?, ?, ?, ?, 'google', 0)
        `).run(userId, email, gProfile.id, gProfile.name || email.split('@')[0], generateAnonymousHandle());

        db.prepare('INSERT INTO user_profiles (user_id) VALUES (?)').run(userId);
      });
      tx();
    } else {
      userId = userRow.id;
      db.prepare('UPDATE users SET google_sub = ?, auth_provider = ? WHERE id = ?').run(
        gProfile.id,
        'google',
        userId
      );
    }

    const sessionToken = createSession(userId);
    const exchangeCode = createOneTimeExchangeCode(sessionToken);

    res.send(
      renderPopupResultHtml(
        { type: 'GOOGLE_OAUTH_SUCCESS', exchangeCode },
        'Google Sign-In successful. Returning to BreatheWise...'
      )
    );
  } catch (err) {
    console.error('Google OAuth callback error:', err);
    res
      .status(500)
      .send(
        renderPopupResultHtml(
          { type: 'GOOGLE_OAUTH_ERROR', error: 'Google sign-in could not be completed.' },
          'Sign-in failed. You can close this window.'
        )
      );
  }
});

app.post('/api/auth/exchange', rateLimit('auth_exchange', 20, 60_000), (req, res) => {
  const code = typeof req.body?.exchangeCode === 'string' ? req.body.exchangeCode : '';
  if (!code) {
    res.status(400).json({ error: 'Missing exchange code.' });
    return;
  }
  const token = consumeOneTimeExchangeCode(code);
  if (!token) {
    res.status(401).json({ error: 'Invalid or expired authorization code.' });
    return;
  }

  res.json({ token });
});

// ============================================================================
// USER PROFILE, WORKSPACE CUSTOMIZATION & PRIVACY CONTROLS
// ============================================================================

const profileUpdateSchema = z.object({
  displayName: z.string().trim().min(2).max(60).optional(),
  profile: z
    .object({
      city: z.string().trim().min(1).max(80),
      neighborhood: z.string().trim().min(1).max(80),
      latitude: z.number().min(-90).max(90),
      longitude: z.number().min(-180).max(180),
      householdSize: z.number().int().min(1).max(20),
      hasChildren: z.boolean(),
      hasSeniors: z.boolean(),
      respiratorySensitivity: z.enum(['none', 'mild', 'asthma_copd']),
      commuteMode: z.enum(['car_petrol', 'car_ev', 'public_transit', 'bicycle_walk', 'remote']),
      homeHeating: z.enum(['gas_furnace', 'wood_stove', 'electric_heat_pump', 'district_heating']),
      hasAirPurifier: z.boolean(),
      cookingFuel: z.enum(['gas', 'induction_electric', 'biomass']),
    })
    .partial()
    .optional(),
  preferences: z
    .object({
      theme: z.enum(['light', 'dark']),
      accent: z.enum(['teal', 'nordic', 'pine', 'amber']),
      density: z.enum(['comfortable', 'compact']),
      aqiScale: z.enum(['us', 'eu']),
      tempUnit: z.enum(['c', 'f']),
      distanceUnit: z.enum(['km', 'mi']),
      reducedMotion: z.boolean(),
    })
    .partial()
    .optional(),
  privacy: z
    .object({
      leaderboardOptIn: z.boolean(),
      anonymousMode: z.boolean(),
      shareNeighborhoodOnCard: z.boolean(),
      fitnessDataOptIn: z.boolean(),
    })
    .partial()
    .optional(),
});

app.put('/api/profile', requireAuth, (req: AuthenticatedRequest, res) => {
  const parsed = profileUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid profile update.' });
    return;
  }

  const userId = req.authUser!.id;
  const current = loadUserAccount(userId);
  if (!current) {
    res.status(404).json({ error: 'Account not found.' });
    return;
  }

  const nextProfile = { ...current.profile, ...(parsed.data.profile || {}) };
  const nextPrefs = { ...current.preferences, ...(parsed.data.preferences || {}) };
  const nextPrivacy = { ...current.privacy, ...(parsed.data.privacy || {}) };

  const tx = db.transaction(() => {
    if (parsed.data.displayName) {
      db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(parsed.data.displayName, userId);
    }
    db.prepare(`
      UPDATE user_profiles SET
        city = ?, neighborhood = ?, latitude = ?, longitude = ?,
        household_size = ?, has_children = ?, has_seniors = ?,
        respiratory_sensitivity = ?, commute_mode = ?, home_heating = ?,
        has_air_purifier = ?, cooking_fuel = ?,
        theme = ?, accent = ?, density = ?, aqi_scale = ?, temp_unit = ?, distance_unit = ?, reduced_motion = ?,
        leaderboard_opt_in = ?, anonymous_mode = ?, share_neighborhood_on_card = ?, fitness_data_opt_in = ?,
        updated_at = datetime('now')
      WHERE user_id = ?
    `).run(
      nextProfile.city,
      nextProfile.neighborhood,
      nextProfile.latitude,
      nextProfile.longitude,
      nextProfile.householdSize,
      nextProfile.hasChildren ? 1 : 0,
      nextProfile.hasSeniors ? 1 : 0,
      nextProfile.respiratorySensitivity,
      nextProfile.commuteMode,
      nextProfile.homeHeating,
      nextProfile.hasAirPurifier ? 1 : 0,
      nextProfile.cookingFuel,
      nextPrefs.theme,
      nextPrefs.accent,
      nextPrefs.density,
      nextPrefs.aqiScale,
      nextPrefs.tempUnit,
      nextPrefs.distanceUnit,
      nextPrefs.reducedMotion ? 1 : 0,
      nextPrivacy.leaderboardOptIn ? 1 : 0,
      nextPrivacy.anonymousMode ? 1 : 0,
      nextPrivacy.shareNeighborhoodOnCard ? 1 : 0,
      nextPrivacy.fitnessDataOptIn ? 1 : 0,
      userId
    );
  });
  tx();

  res.json({ user: loadUserAccount(userId) });
});

function loadUserHealthProfile(userId: string): HealthConditionProfile {
  const row = db
    .prepare(
      'SELECT conditions_json, pollutant_triggers_json, medications_json, additional_notes FROM user_health_profiles WHERE user_id = ?'
    )
    .get(userId) as
    | {
        conditions_json: string;
        pollutant_triggers_json: string;
        medications_json: string;
        additional_notes: string;
      }
    | undefined;

  if (!row) {
    return {
      conditions: [],
      pollutantTriggers: [],
      medications: [],
      additionalNotes: '',
    };
  }

  const safeArray = (raw: string): string[] => {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  };

  return {
    conditions: safeArray(row.conditions_json),
    pollutantTriggers: safeArray(row.pollutant_triggers_json),
    medications: safeArray(row.medications_json),
    additionalNotes: row.additional_notes || '',
  };
}

function loadUserHealthMemories(userId: string): HealthMemoryFact[] {
  const rows = db
    .prepare(
      'SELECT id, category, fact, source, created_at FROM user_health_memories WHERE user_id = ? ORDER BY created_at DESC LIMIT 40'
    )
    .all(userId) as Array<{
    id: string;
    category: string;
    fact: string;
    source: string;
    created_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    category: r.category as HealthMemoryFact['category'],
    fact: r.fact,
    source: r.source === 'manual' ? 'manual' : 'chat',
    createdAt: r.created_at,
  }));
}

app.get('/api/privacy/export', requireAuth, (req: AuthenticatedRequest, res) => {
  const userId = req.authUser!.id;
  const user = loadUserAccount(userId);
  const completions = db
    .prepare(`
      SELECT c.title, cc.completion_date, cc.points_awarded, cc.co2_saved_kg
      FROM challenge_completions cc
      JOIN challenges c ON c.id = cc.challenge_id
      WHERE cc.user_id = ?
      ORDER BY cc.created_at DESC
    `)
    .all(userId);
  const activities = getUserFitnessActivities(userId);
  const chats = db
    .prepare('SELECT role, content, created_at FROM chat_messages WHERE user_id = ? ORDER BY created_at ASC')
    .all(userId);
  const healthProfile = loadUserHealthProfile(userId);
  const healthMemories = loadUserHealthMemories(userId);

  res.json({
    exportedAt: new Date().toISOString(),
    account: user,
    healthProfile,
    healthMemories,
    challengeHistory: completions,
    fitnessActivities: activities,
    advisorConversations: chats,
  });
});

app.delete('/api/privacy/chat', requireAuth, (req: AuthenticatedRequest, res) => {
  db.prepare('DELETE FROM chat_messages WHERE user_id = ?').run(req.authUser!.id);
  res.json({ ok: true });
});

app.delete('/api/privacy/account', requireAuth, (req: AuthenticatedRequest, res) => {
  const userId = req.authUser!.id;
  db.prepare('DELETE FROM users WHERE id = ?').run(userId);
  res.json({ ok: true });
});

// ============================================================================
// LIVE AIR QUALITY & CITY SEARCH
// ============================================================================

app.get('/api/air-quality/cities', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  try {
    const cities = await searchCities(q);
    res.json({ cities });
  } catch (err) {
    console.error('City search error:', err);
    res.json({ cities: WINTER_SMOG_PRESETS });
  }
});

app.get('/api/air-quality', async (req, res) => {
  const lat = Number(req.query.lat);
  const lon = Number(req.query.lon);
  const city = typeof req.query.city === 'string' && req.query.city.trim() ? req.query.city.trim().slice(0, 80) : 'New Delhi';
  const country = typeof req.query.country === 'string' ? req.query.country.trim().slice(0, 80) : '';

  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    res.status(400).json({ error: 'Valid latitude and longitude are required.' });
    return;
  }

  try {
    const airQuality = await fetchAirQuality(lat, lon, city, country);
    res.json({ airQuality });
  } catch (err) {
    console.error('Air quality fetch failed:', err);
    res.status(502).json({ error: 'Live atmospheric feed temporarily unreachable. Please retry shortly.' });
  }
});

// ============================================================================
// GENAI URBAN AIR QUALITY ASSISTANT (GEMINI 4 HYDROGEN)
// ============================================================================

app.get('/api/assistant/plan', requireAuth, (req: AuthenticatedRequest, res) => {
  const row = db
    .prepare('SELECT id, plan_json, created_at FROM ai_plans WHERE user_id = ? ORDER BY created_at DESC LIMIT 1')
    .get(req.authUser!.id) as { id: string; plan_json: string; created_at: string } | undefined;

  if (!row) {
    res.json({ plan: null });
    return;
  }

  try {
    const parsed = JSON.parse(row.plan_json) as Omit<AiActionPlan, 'id' | 'generatedAt'>;
    res.json({
      plan: {
        id: row.id,
        generatedAt: row.created_at,
        ...parsed,
      },
    });
  } catch {
    res.json({ plan: null });
  }
});

app.post('/api/assistant/plan', requireAuth, rateLimit('ai_plan', 10, 60_000), async (req: AuthenticatedRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const account = loadUserAccount(userId);
    if (!account) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const airQuality = await fetchAirQuality(
      account.profile.latitude,
      account.profile.longitude,
      account.profile.city
    );
    const activities = account.privacy.fitnessDataOptIn ? getUserFitnessActivities(userId) : [];
    const healthProfile = loadUserHealthProfile(userId);
    const healthMemories = loadUserHealthMemories(userId);

    const generated = await generateTailoredAirPlan(
      account.profile,
      airQuality,
      activities,
      healthProfile,
      healthMemories
    );
    const id = crypto.randomUUID();
    const generatedAt = new Date().toISOString();

    db.prepare(`
      INSERT INTO ai_plans (id, user_id, city, aqi_snapshot, plan_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(id, userId, generated.city, generated.aqiSnapshot, JSON.stringify(generated), generatedAt);

    res.json({
      plan: {
        id,
        generatedAt,
        ...generated,
      },
    });
  } catch (err) {
    console.error('AI Plan generation error:', err);
    const msg = err instanceof Error ? err.message : 'Unable to generate AI plan right now.';
    res.status(502).json({ error: msg });
  }
});

app.get('/api/assistant/chat', requireAuth, (req: AuthenticatedRequest, res) => {
  const rows = db
    .prepare('SELECT id, role, content, created_at FROM chat_messages WHERE user_id = ? ORDER BY created_at ASC LIMIT 40')
    .all(req.authUser!.id) as Array<{ id: string; role: string; content: string; created_at: string }>;

  const messages: ChatMessage[] = rows.map((r) => ({
    id: r.id,
    role: r.role === 'assistant' ? 'assistant' : 'user',
    content: r.content,
    createdAt: r.created_at,
  }));
  res.json({ messages });
});

const chatInputSchema = z.object({
  message: z.string().trim().min(2, 'Please type a question for the assistant.').max(1200),
});

app.post('/api/assistant/chat', requireAuth, rateLimit('ai_chat', 20, 60_000), async (req: AuthenticatedRequest, res) => {
  const parsed = chatInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid message.' });
    return;
  }

  try {
    const userId = req.authUser!.id;
    const account = loadUserAccount(userId);
    if (!account) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const historyRows = db
      .prepare('SELECT id, role, content, created_at FROM chat_messages WHERE user_id = ? ORDER BY created_at DESC LIMIT 10')
      .all(userId) as Array<{ id: string; role: string; content: string; created_at: string }>;

    const history: ChatMessage[] = historyRows.reverse().map((r) => ({
      id: r.id,
      role: r.role === 'assistant' ? 'assistant' : 'user',
      content: r.content,
      createdAt: r.created_at,
    }));

    const airQuality = await fetchAirQuality(
      account.profile.latitude,
      account.profile.longitude,
      account.profile.city
    );
    const activities = account.privacy.fitnessDataOptIn ? getUserFitnessActivities(userId) : [];
    const healthProfile = loadUserHealthProfile(userId);
    const existingMemories = loadUserHealthMemories(userId);

    const [replyText, extractedFacts] = await Promise.all([
      generateAdvisorChatReply(
        parsed.data.message,
        history,
        account.profile,
        airQuality,
        activities,
        healthProfile,
        existingMemories
      ),
      extractHealthMemoriesFromMessage(parsed.data.message, existingMemories),
    ]);

    const userMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      content: parsed.data.message,
      createdAt: new Date().toISOString(),
    };
    const assistantMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'assistant',
      content: replyText,
      createdAt: new Date(Date.now() + 10).toISOString(),
    };

    const newlyRemembered: HealthMemoryFact[] = [];
    const existingLower = new Set(existingMemories.map((m) => m.fact.toLowerCase()));

    const tx = db.transaction(() => {
      db.prepare('INSERT INTO chat_messages (id, user_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)').run(
        userMsg.id,
        userId,
        userMsg.role,
        userMsg.content,
        userMsg.createdAt
      );
      db.prepare('INSERT INTO chat_messages (id, user_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)').run(
        assistantMsg.id,
        userId,
        assistantMsg.role,
        assistantMsg.content,
        assistantMsg.createdAt
      );

      for (const item of extractedFacts) {
        if (existingLower.has(item.fact.toLowerCase())) continue;
        existingLower.add(item.fact.toLowerCase());
        const mem: HealthMemoryFact = {
          id: crypto.randomUUID(),
          category: item.category,
          fact: item.fact,
          source: 'chat',
          createdAt: new Date().toISOString(),
        };
        db.prepare(
          'INSERT INTO user_health_memories (id, user_id, category, fact, source, created_at) VALUES (?, ?, ?, ?, ?, ?)'
        ).run(mem.id, userId, mem.category, mem.fact, mem.source, mem.createdAt);
        newlyRemembered.push(mem);
      }
    });
    tx();

    res.json({ userMessage: userMsg, assistantMessage: assistantMsg, newlyRemembered });
  } catch (err) {
    console.error('AI Chat error:', err);
    const msg = err instanceof Error ? err.message : 'Unable to reach AI advisor right now.';
    res.status(502).json({ error: msg });
  }
});

// ============================================================================
// PERSONALIZED HEALTH ADVISOR & PERSISTENT HEALTH MEMORY
// ============================================================================

app.get('/api/health-advisor', requireAuth, (req: AuthenticatedRequest, res) => {
  const userId = req.authUser!.id;
  const healthProfile = loadUserHealthProfile(userId);
  const memories = loadUserHealthMemories(userId);

  const cached = db
    .prepare('SELECT id, advice_json, created_at FROM health_advice_cache WHERE user_id = ? ORDER BY created_at DESC LIMIT 1')
    .get(userId) as { id: string; advice_json: string; created_at: string } | undefined;

  let advice: PersonalizedHealthAdvice | null = null;
  if (cached) {
    try {
      const parsed = JSON.parse(cached.advice_json) as Omit<PersonalizedHealthAdvice, 'id' | 'generatedAt'>;
      advice = {
        id: cached.id,
        generatedAt: cached.created_at,
        ...parsed,
      };
    } catch {
      advice = null;
    }
  }

  res.json({ healthProfile, memories, advice });
});

const healthProfileSchema = z.object({
  conditions: z.array(z.string().trim().min(1).max(60)).max(20),
  pollutantTriggers: z.array(z.string().trim().min(1).max(60)).max(20),
  medications: z.array(z.string().trim().min(1).max(80)).max(20),
  additionalNotes: z.string().trim().max(600),
});

app.put('/api/health-advisor/profile', requireAuth, (req: AuthenticatedRequest, res) => {
  const parsed = healthProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid health profile.' });
    return;
  }

  const userId = req.authUser!.id;
  const d = parsed.data;
  db.prepare(`
    INSERT INTO user_health_profiles (
      user_id, conditions_json, pollutant_triggers_json, medications_json, additional_notes, updated_at
    ) VALUES (?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(user_id) DO UPDATE SET
      conditions_json = excluded.conditions_json,
      pollutant_triggers_json = excluded.pollutant_triggers_json,
      medications_json = excluded.medications_json,
      additional_notes = excluded.additional_notes,
      updated_at = datetime('now')
  `).run(
    userId,
    JSON.stringify(d.conditions),
    JSON.stringify(d.pollutantTriggers),
    JSON.stringify(d.medications),
    d.additionalNotes
  );

  res.json({ healthProfile: loadUserHealthProfile(userId) });
});

const manualMemorySchema = z.object({
  category: z.enum(['condition', 'allergy_trigger', 'medication', 'lifestyle_constraint']),
  fact: z.string().trim().min(4, 'Please enter at least 4 characters.').max(180),
});

app.post('/api/health-advisor/memories', requireAuth, (req: AuthenticatedRequest, res) => {
  const parsed = manualMemorySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid health note.' });
    return;
  }

  const userId = req.authUser!.id;
  const mem: HealthMemoryFact = {
    id: crypto.randomUUID(),
    category: parsed.data.category,
    fact: parsed.data.fact,
    source: 'manual',
    createdAt: new Date().toISOString(),
  };

  db.prepare(
    'INSERT INTO user_health_memories (id, user_id, category, fact, source, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(mem.id, userId, mem.category, mem.fact, mem.source, mem.createdAt);

  res.status(201).json({ memory: mem, memories: loadUserHealthMemories(userId) });
});

app.delete('/api/health-advisor/memories/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const result = db
    .prepare('DELETE FROM user_health_memories WHERE id = ? AND user_id = ?')
    .run(req.params.id, req.authUser!.id);

  if (result.changes === 0) {
    res.status(404).json({ error: 'Health memory not found.' });
    return;
  }
  res.json({ ok: true });
});

app.post('/api/health-advisor/recommendations', requireAuth, rateLimit('ai_health', 10, 60_000), async (req: AuthenticatedRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const account = loadUserAccount(userId);
    if (!account) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const airQuality = await fetchAirQuality(
      account.profile.latitude,
      account.profile.longitude,
      account.profile.city
    );
    const healthProfile = loadUserHealthProfile(userId);
    const memories = loadUserHealthMemories(userId);

    const generated = await generatePersonalizedHealthAdvice(
      account.profile,
      healthProfile,
      memories,
      airQuality
    );

    const id = crypto.randomUUID();
    const generatedAt = new Date().toISOString();
    db.prepare(
      'INSERT INTO health_advice_cache (id, user_id, city, advice_json, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(id, userId, generated.city, JSON.stringify(generated), generatedAt);

    res.json({
      advice: {
        id,
        generatedAt,
        ...generated,
      },
    });
  } catch (err) {
    console.error('Personalized health advice error:', err);
    const msg = err instanceof Error ? err.message : 'Unable to generate personalized health advice right now.';
    res.status(502).json({ error: msg });
  }
});

// ============================================================================
// COMMUNITY CHALLENGES & LEADERBOARD
// ============================================================================

app.get('/api/challenges', requireAuth, (req: AuthenticatedRequest, res) => {
  const userId = req.authUser!.id;
  const today = getTodayIsoDate();

  const rows = db
    .prepare(`
      SELECT
        c.id, c.title, c.description, c.category, c.difficulty,
        c.points, c.co2_saved_kg, c.pm25_impact_note, c.created_by_user_id,
        EXISTS(
          SELECT 1 FROM challenge_completions cc
          WHERE cc.challenge_id = c.id AND cc.user_id = ? AND cc.completion_date = ?
        ) AS completed_today,
        (
          SELECT COUNT(*) FROM challenge_completions cc2
          WHERE cc2.challenge_id = c.id AND cc2.user_id = ?
        ) AS total_completions
      FROM challenges c
      WHERE c.created_by_user_id IS NULL OR c.created_by_user_id = ?
      ORDER BY c.created_by_user_id IS NOT NULL DESC, c.points DESC
    `)
    .all(userId, today, userId, userId) as Array<Record<string, unknown>>;

  const challenges: ChallengeItem[] = rows.map((r) => ({
    id: String(r.id),
    title: String(r.title),
    description: String(r.description),
    category: r.category as ChallengeItem['category'],
    difficulty: r.difficulty as ChallengeItem['difficulty'],
    points: Number(r.points),
    co2SavedKg: Number(r.co2_saved_kg),
    pm25ImpactNote: String(r.pm25_impact_note),
    isCustom: r.created_by_user_id !== null,
    completedToday: Boolean(r.completed_today),
    totalCompletions: Number(r.total_completions),
  }));

  res.json({ challenges });
});

const createChallengeSchema = z.object({
  title: z.string().trim().min(4).max(90),
  description: z.string().trim().min(10).max(320),
  category: z.enum(['Mobility', 'Indoor Air', 'Energy & Heating', 'Community Action']),
  difficulty: z.enum(['Starter', 'Standard', 'High Impact']),
  points: z.number().int().min(15).max(150),
  co2SavedKg: z.number().min(0.1).max(25),
  pm25ImpactNote: z.string().trim().min(6).max(240),
});

app.post('/api/challenges', requireAuth, (req: AuthenticatedRequest, res) => {
  const parsed = createChallengeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid challenge fields.' });
    return;
  }

  const userId = req.authUser!.id;
  const id = `custom-${crypto.randomUUID()}`;
  const d = parsed.data;

  db.prepare(`
    INSERT INTO challenges (
      id, title, description, category, difficulty, points, co2_saved_kg, pm25_impact_note, created_by_user_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, d.title, d.description, d.category, d.difficulty, d.points, d.co2SavedKg, d.pm25ImpactNote, userId);

  res.status(201).json({
    challenge: {
      id,
      ...d,
      isCustom: true,
      completedToday: false,
      totalCompletions: 0,
    } satisfies ChallengeItem,
  });
});

app.post('/api/challenges/:id/complete', requireAuth, (req: AuthenticatedRequest, res) => {
  const userId = req.authUser!.id;
  const challengeId = req.params.id;
  const today = getTodayIsoDate();
  const yesterday = getYesterdayIsoDate();

  const challenge = db
    .prepare(`
      SELECT id, points, co2_saved_kg
      FROM challenges
      WHERE id = ? AND (created_by_user_id IS NULL OR created_by_user_id = ?)
    `)
    .get(challengeId, userId) as { id: string; points: number; co2_saved_kg: number } | undefined;

  if (!challenge) {
    res.status(404).json({ error: 'Challenge not found.' });
    return;
  }

  const already = db
    .prepare('SELECT id FROM challenge_completions WHERE user_id = ? AND challenge_id = ? AND completion_date = ?')
    .get(userId, challengeId, today);

  if (already) {
    res.status(409).json({ error: 'You have already logged this challenge today.' });
    return;
  }

  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO challenge_completions (id, user_id, challenge_id, completion_date, points_awarded, co2_saved_kg)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(crypto.randomUUID(), userId, challengeId, today, challenge.points, challenge.co2_saved_kg);

    const userRow = db
      .prepare('SELECT streak_days, last_completion_date FROM users WHERE id = ?')
      .get(userId) as { streak_days: number; last_completion_date: string | null };

    let nextStreak = userRow.streak_days;
    if (userRow.last_completion_date === yesterday) {
      nextStreak += 1;
    } else if (userRow.last_completion_date !== today) {
      nextStreak = Math.max(1, nextStreak);
    }

    db.prepare(`
      UPDATE users SET
        points = points + ?,
        co2_saved_kg = ROUND(co2_saved_kg + ?, 2),
        completed_challenges_count = completed_challenges_count + 1,
        streak_days = ?,
        last_completion_date = ?
      WHERE id = ?
    `).run(challenge.points, challenge.co2_saved_kg, nextStreak, today, userId);
  });
  tx();

  res.json({
    user: loadUserAccount(userId),
    awardedPoints: challenge.points,
    co2SavedKg: challenge.co2_saved_kg,
  });
});

app.get('/api/leaderboard', requireAuth, (req: AuthenticatedRequest, res) => {
  const userId = req.authUser!.id;
  const scope = req.query.scope === 'city' ? 'city' : 'global';
  const currentUser = loadUserAccount(userId);
  if (!currentUser) {
    res.status(404).json({ error: 'Account not found.' });
    return;
  }

  // Strictly select public-safe fields only (never email, password, or health fields!)
  const realUsers = db
    .prepare(`
      SELECT
        u.id, u.display_name, u.anonymous_handle, u.points, u.co2_saved_kg,
        u.completed_challenges_count, u.streak_days,
        p.neighborhood, p.city, p.anonymous_mode, p.leaderboard_opt_in
      FROM users u
      JOIN user_profiles p ON p.user_id = u.id
      WHERE (p.leaderboard_opt_in = 1 AND u.is_demo = 0) OR u.id = ?
    `)
    .all(userId) as Array<Record<string, unknown>>;

  const peers = db
    .prepare('SELECT id, public_name, neighborhood, city, points, co2_saved_kg, completed_challenges, streak_days, is_anonymous FROM community_peers')
    .all() as Array<Record<string, unknown>>;

  const combined: Array<Omit<LeaderboardEntry, 'rank'>> = [];

  for (const u of realUsers) {
    const isSelf = String(u.id) === userId;
    if (!isSelf && !Boolean(u.leaderboard_opt_in)) continue;
    if (isSelf && !Boolean(u.leaderboard_opt_in)) continue;

    const isAnon = Boolean(u.anonymous_mode);
    combined.push({
      publicName: isAnon ? String(u.anonymous_handle) : String(u.display_name),
      neighborhood: isAnon ? 'Private District' : String(u.neighborhood),
      city: String(u.city),
      points: Number(u.points),
      co2SavedKg: Number(Number(u.co2_saved_kg).toFixed(1)),
      completedChallenges: Number(u.completed_challenges_count),
      streakDays: Number(u.streak_days),
      isCurrentUser: isSelf,
      isAnonymous: isAnon,
    });
  }

  for (const p of peers) {
    combined.push({
      publicName: String(p.public_name),
      neighborhood: String(p.neighborhood),
      city: String(p.city),
      points: Number(p.points),
      co2SavedKg: Number(Number(p.co2_saved_kg).toFixed(1)),
      completedChallenges: Number(p.completed_challenges),
      streakDays: Number(p.streak_days),
      isCurrentUser: false,
      isAnonymous: Boolean(p.is_anonymous),
    });
  }

  const filtered =
    scope === 'city'
      ? combined.filter((item) => item.city.toLowerCase() === currentUser.profile.city.toLowerCase())
      : combined;

  filtered.sort((a, b) => b.points - a.points || b.co2SavedKg - a.co2SavedKg);

  const entries: LeaderboardEntry[] = filtered.map((entry, idx) => ({
    rank: idx + 1,
    ...entry,
  }));

  const currentUserRank = entries.find((e) => e.isCurrentUser)?.rank ?? null;
  const communityTotalCo2Kg = Number(
    entries.reduce((sum, e) => sum + e.co2SavedKg, 0).toFixed(1)
  );
  const communityTotalChallenges = entries.reduce((sum, e) => sum + e.completedChallenges, 0);

  res.json({
    entries,
    currentUserRank,
    optedIn: currentUser.privacy.leaderboardOptIn,
    communityTotalCo2Kg,
    communityTotalChallenges,
  });
});

// ============================================================================
// DIRECT FITNESS APP INTEGRATION (STRAVA, FITBIT, GPX/CSV IMPORT, WEARABLE)
// ============================================================================

app.get('/api/fitness/status', requireAuth, (req: AuthenticatedRequest, res) => {
  const userId = req.authUser!.id;
  const rows = db
    .prepare('SELECT provider, athlete_name, last_synced_at FROM fitness_connections WHERE user_id = ?')
    .all(userId) as Array<{ provider: string; athlete_name: string | null; last_synced_at: string | null }>;

  const byProvider = new Map(rows.map((r) => [r.provider, r]));

  const connections: FitnessConnection[] = [
    {
      provider: 'strava',
      connected: byProvider.has('strava'),
      configuredOnServer: Boolean(process.env.STRAVA_CLIENT_ID && process.env.STRAVA_CLIENT_SECRET),
      athleteName: byProvider.get('strava')?.athlete_name || undefined,
      lastSyncedAt: byProvider.get('strava')?.last_synced_at || undefined,
    },
    {
      provider: 'fitbit',
      connected: byProvider.has('fitbit'),
      configuredOnServer: Boolean(process.env.FITBIT_CLIENT_ID && process.env.FITBIT_CLIENT_SECRET),
      athleteName: byProvider.get('fitbit')?.athlete_name || undefined,
      lastSyncedAt: byProvider.get('fitbit')?.last_synced_at || undefined,
    },
  ];

  const activities = getUserFitnessActivities(userId);
  res.json({ connections, activities });
});

app.get('/api/fitness/:provider/url', requireAuth, (req: AuthenticatedRequest, res) => {
  const provider = req.params.provider;
  if (provider !== 'strava' && provider !== 'fitbit') {
    res.status(400).json({ error: 'Unsupported fitness provider.' });
    return;
  }

  const redirectUri = `${getAppUrl(req)}/auth/fitness/${provider}/callback`;
  const state = crypto.randomBytes(24).toString('base64url');

  if (provider === 'strava') {
    const clientId = process.env.STRAVA_CLIENT_ID;
    const clientSecret = process.env.STRAVA_CLIENT_SECRET;
    if (!clientId || !clientSecret) {
      res.status(503).json({
        error: 'Strava sync requires STRAVA_CLIENT_ID and STRAVA_CLIENT_SECRET in Settings → Secrets.',
        callbackUrl: redirectUri,
      });
      return;
    }

    db.prepare('INSERT INTO oauth_states (state, provider, user_id, expires_at) VALUES (?, ?, ?, ?)').run(
      state,
      'strava',
      req.authUser!.id,
      Date.now() + 10 * 60_000
    );

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      approval_prompt: 'auto',
      scope: 'read,activity:read',
      state,
    });
    res.json({ url: `https://www.strava.com/oauth/authorize?${params.toString()}` });
    return;
  }

  // Fitbit
  const clientId = process.env.FITBIT_CLIENT_ID;
  const clientSecret = process.env.FITBIT_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    res.status(503).json({
      error: 'Fitbit sync requires FITBIT_CLIENT_ID and FITBIT_CLIENT_SECRET in Settings → Secrets.',
      callbackUrl: redirectUri,
    });
    return;
  }

  db.prepare('INSERT INTO oauth_states (state, provider, user_id, expires_at) VALUES (?, ?, ?, ?)').run(
    state,
    'fitbit',
    req.authUser!.id,
    Date.now() + 10 * 60_000
  );

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'activity heartrate profile',
    state,
  });
  res.json({ url: `https://www.fitbit.com/oauth2/authorize?${params.toString()}` });
});

app.get(['/auth/fitness/:provider/callback', '/auth/fitness/:provider/callback/'], async (req, res) => {
  const provider = req.params.provider;
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const state = typeof req.query.state === 'string' ? req.query.state : '';

  if ((provider !== 'strava' && provider !== 'fitbit') || !code || !state) {
    res.status(400).send(renderPopupResultHtml({ type: 'FITNESS_OAUTH_ERROR', error: 'Invalid callback parameters.' }, 'Connection cancelled.'));
    return;
  }

  const stateRow = db
    .prepare('SELECT user_id, expires_at FROM oauth_states WHERE state = ? AND provider = ?')
    .get(state, provider) as { user_id: string | null; expires_at: number } | undefined;

  db.prepare('DELETE FROM oauth_states WHERE state = ?').run(state);

  if (!stateRow || !stateRow.user_id || stateRow.expires_at < Date.now()) {
    res.status(400).send(renderPopupResultHtml({ type: 'FITNESS_OAUTH_ERROR', error: 'Expired authorization state.' }, 'Authorization expired.'));
    return;
  }

  const userId = stateRow.user_id;
  const redirectUri = `${getAppUrl(req)}/auth/fitness/${provider}/callback`;

  try {
    if (provider === 'strava') {
      const tokenRes = await fetch('https://www.strava.com/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: process.env.STRAVA_CLIENT_ID,
          client_secret: process.env.STRAVA_CLIENT_SECRET,
          code,
          grant_type: 'authorization_code',
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!tokenRes.ok) throw new Error('Strava token exchange failed.');
      const json = (await tokenRes.json()) as {
        access_token: string;
        refresh_token?: string;
        expires_at?: number;
        athlete?: { firstname?: string; lastname?: string };
      };
      const athleteName = [json.athlete?.firstname, json.athlete?.lastname].filter(Boolean).join(' ') || 'Strava Athlete';

      db.prepare(`
        INSERT INTO fitness_connections (id, user_id, provider, athlete_name, access_token_enc, refresh_token_enc, token_expires_at, last_synced_at)
        VALUES (?, ?, 'strava', ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(user_id, provider) DO UPDATE SET
          athlete_name = excluded.athlete_name,
          access_token_enc = excluded.access_token_enc,
          refresh_token_enc = excluded.refresh_token_enc,
          token_expires_at = excluded.token_expires_at,
          last_synced_at = datetime('now')
      `).run(
        crypto.randomUUID(),
        userId,
        athleteName,
        encryptSecret(json.access_token),
        json.refresh_token ? encryptSecret(json.refresh_token) : null,
        json.expires_at ? json.expires_at * 1000 : null
      );
    } else {
      const basic = Buffer.from(`${process.env.FITBIT_CLIENT_ID}:${process.env.FITBIT_CLIENT_SECRET}`).toString('base64');
      const tokenRes = await fetch('https://api.fitbit.com/oauth2/token', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basic}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: redirectUri,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!tokenRes.ok) throw new Error('Fitbit token exchange failed.');
      const json = (await tokenRes.json()) as {
        access_token: string;
        refresh_token?: string;
        expires_in?: number;
        user_id?: string;
      };

      db.prepare(`
        INSERT INTO fitness_connections (id, user_id, provider, athlete_name, access_token_enc, refresh_token_enc, token_expires_at, last_synced_at)
        VALUES (?, ?, 'fitbit', ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(user_id, provider) DO UPDATE SET
          athlete_name = excluded.athlete_name,
          access_token_enc = excluded.access_token_enc,
          refresh_token_enc = excluded.refresh_token_enc,
          token_expires_at = excluded.token_expires_at,
          last_synced_at = datetime('now')
      `).run(
        crypto.randomUUID(),
        userId,
        json.user_id ? `Fitbit (${json.user_id})` : 'Fitbit Account',
        encryptSecret(json.access_token),
        json.refresh_token ? encryptSecret(json.refresh_token) : null,
        json.expires_in ? Date.now() + json.expires_in * 1000 : null
      );
    }

    res.send(
      renderPopupResultHtml(
        { type: 'FITNESS_OAUTH_SUCCESS', provider },
        `${provider.toUpperCase()} connected securely. Returning to BreatheWise...`
      )
    );
  } catch (err) {
    console.error(`Fitness OAuth error (${provider}):`, err);
    res
      .status(500)
      .send(
        renderPopupResultHtml(
          { type: 'FITNESS_OAUTH_ERROR', provider, error: 'Unable to complete device connection.' },
          'Connection failed. Please close this window and retry.'
        )
      );
  }
});

app.post('/api/fitness/:provider/sync', requireAuth, async (req: AuthenticatedRequest, res) => {
  const provider = req.params.provider;
  if (provider !== 'strava' && provider !== 'fitbit') {
    res.status(400).json({ error: 'Unsupported provider.' });
    return;
  }

  const userId = req.authUser!.id;
  const conn = db
    .prepare('SELECT access_token_enc FROM fitness_connections WHERE user_id = ? AND provider = ?')
    .get(userId, provider) as { access_token_enc: string } | undefined;

  if (!conn) {
    res.status(404).json({ error: `No active ${provider} connection found for your account.` });
    return;
  }

  try {
    const accessToken = decryptSecret(conn.access_token_enc);
    const account = loadUserAccount(userId)!;
    const aq = await fetchAirQuality(account.profile.latitude, account.profile.longitude, account.profile.city);
    const pm25 = aq.current.pm25;
    let importedCount = 0;

    if (provider === 'strava') {
      const apiRes = await fetch('https://www.strava.com/api/v3/athlete/activities?per_page=10', {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (!apiRes.ok) {
        throw new Error(`Strava API returned ${apiRes.status}. Please reconnect your Strava account.`);
      }
      const items = (await apiRes.json()) as Array<{
        id: number;
        name: string;
        type: string;
        moving_time: number;
        distance: number;
        average_heartrate?: number;
        trainer?: boolean;
        start_date: string;
      }>;

      for (const act of items) {
        const extId = `strava_${act.id}`;
        const exists = db
          .prepare('SELECT id FROM fitness_activities WHERE user_id = ? AND external_id = ?')
          .get(userId, extId);
        if (exists) continue;

        const durationMin = Math.max(1, Math.round((act.moving_time || 600) / 60));
        const distanceKm = Number(((act.distance || 0) / 1000).toFixed(2));
        const avgHr = act.average_heartrate ? Math.round(act.average_heartrate) : null;
        const outdoor = !act.trainer && !/indoor|treadmill|yoga/i.test(act.type || '');
        const load = computeRespiratoryLoad(pm25, outdoor, durationMin, avgHr);

        db.prepare(`
          INSERT INTO fitness_activities (
            id, user_id, provider, external_id, title, activity_type, duration_min,
            distance_km, avg_heart_rate, outdoor, recorded_at, ambient_pm25,
            respiratory_load_index, guidance_note
          ) VALUES (?, ?, 'strava', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          crypto.randomUUID(),
          userId,
          extId,
          act.name.slice(0, 100),
          (act.type || 'Workout').slice(0, 40),
          durationMin,
          distanceKm,
          avgHr,
          outdoor ? 1 : 0,
          act.start_date || new Date().toISOString(),
          pm25,
          load.index,
          load.note
        );
        importedCount += 1;
      }
    } else {
      const apiRes = await fetch(
        'https://api.fitbit.com/1/user/-/activities/list.json?beforeDate=2030-01-01&sort=desc&limit=10&offset=0',
        {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: AbortSignal.timeout(10_000),
        }
      );
      if (!apiRes.ok) {
        throw new Error(`Fitbit API returned ${apiRes.status}. Please reconnect your Fitbit account.`);
      }
      const json = (await apiRes.json()) as {
        activities?: Array<{
          logId: number;
          activityName: string;
          activeDuration: number;
          distance?: number;
          averageHeartRate?: number;
          startTime: string;
        }>;
      };

      for (const act of json.activities || []) {
        const extId = `fitbit_${act.logId}`;
        const exists = db
          .prepare('SELECT id FROM fitness_activities WHERE user_id = ? AND external_id = ?')
          .get(userId, extId);
        if (exists) continue;

        const durationMin = Math.max(1, Math.round((act.activeDuration || 600_000) / 60_000));
        const distanceKm = Number((act.distance || 0).toFixed(2));
        const avgHr = act.averageHeartRate ? Math.round(act.averageHeartRate) : null;
        const outdoor = !/indoor|treadmill|yoga|weights|elliptical/i.test(act.activityName || '');
        const load = computeRespiratoryLoad(pm25, outdoor, durationMin, avgHr);

        db.prepare(`
          INSERT INTO fitness_activities (
            id, user_id, provider, external_id, title, activity_type, duration_min,
            distance_km, avg_heart_rate, outdoor, recorded_at, ambient_pm25,
            respiratory_load_index, guidance_note
          ) VALUES (?, ?, 'fitbit', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          crypto.randomUUID(),
          userId,
          extId,
          (act.activityName || 'Fitbit Workout').slice(0, 100),
          (act.activityName || 'Workout').slice(0, 40),
          durationMin,
          distanceKm,
          avgHr,
          outdoor ? 1 : 0,
          act.startTime || new Date().toISOString(),
          pm25,
          load.index,
          load.note
        );
        importedCount += 1;
      }
    }

    db.prepare(`UPDATE fitness_connections SET last_synced_at = datetime('now') WHERE user_id = ? AND provider = ?`).run(
      userId,
      provider
    );

    res.json({ importedCount, activities: getUserFitnessActivities(userId) });
  } catch (err) {
    console.error(`Fitness sync failed (${provider}):`, err);
    res.status(502).json({ error: err instanceof Error ? err.message : 'Unable to sync fitness data.' });
  }
});

app.delete('/api/fitness/:provider', requireAuth, (req: AuthenticatedRequest, res) => {
  const provider = req.params.provider;
  if (provider !== 'strava' && provider !== 'fitbit') {
    res.status(400).json({ error: 'Unsupported provider.' });
    return;
  }
  db.prepare('DELETE FROM fitness_connections WHERE user_id = ? AND provider = ?').run(req.authUser!.id, provider);
  res.json({ ok: true });
});

const importActivitySchema = z.object({
  provider: z.enum(['gpx_import', 'ble_sensor', 'manual']),
  title: z.string().trim().min(2).max(100),
  activityType: z.string().trim().min(2).max(40),
  durationMin: z.number().int().min(1).max(600),
  distanceKm: z.number().min(0).max(250),
  avgHeartRate: z.number().int().min(40).max(230).nullable(),
  outdoor: z.boolean(),
  recordedAt: z.string().datetime().optional(),
});

app.post('/api/fitness/import', requireAuth, async (req: AuthenticatedRequest, res) => {
  const parsed = importActivitySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid workout entry.' });
    return;
  }

  const userId = req.authUser!.id;
  const account = loadUserAccount(userId);
  if (!account) {
    res.status(404).json({ error: 'Account not found.' });
    return;
  }

  let pm25 = 42;
  try {
    const aq = await fetchAirQuality(account.profile.latitude, account.profile.longitude, account.profile.city);
    pm25 = aq.current.pm25;
  } catch {
    // Keep conservative fallback PM2.5 if Open-Meteo is transiently unreachable
  }

  const d = parsed.data;
  const load = computeRespiratoryLoad(pm25, d.outdoor, d.durationMin, d.avgHeartRate);
  const id = crypto.randomUUID();
  const recordedAt = d.recordedAt || new Date().toISOString();

  db.prepare(`
    INSERT INTO fitness_activities (
      id, user_id, provider, title, activity_type, duration_min, distance_km,
      avg_heart_rate, outdoor, recorded_at, ambient_pm25, respiratory_load_index, guidance_note
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    userId,
    d.provider,
    d.title,
    d.activityType,
    d.durationMin,
    Number(d.distanceKm.toFixed(2)),
    d.avgHeartRate,
    d.outdoor ? 1 : 0,
    recordedAt,
    pm25,
    load.index,
    load.note
  );

  res.status(201).json({ activities: getUserFitnessActivities(userId) });
});

app.delete('/api/fitness/activities/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const result = db
    .prepare('DELETE FROM fitness_activities WHERE id = ? AND user_id = ?')
    .run(req.params.id, req.authUser!.id);

  if (result.changes === 0) {
    res.status(404).json({ error: 'Workout record not found.' });
    return;
  }
  res.json({ ok: true });
});

// JSON 404 for unknown API routes
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

// Global error handler
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  console.error('Unhandled server error:', err);
  res.status(500).json({ error: 'Internal server error.' });
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`BreatheWise server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
