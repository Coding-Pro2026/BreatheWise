import 'dotenv/config';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { z } from 'zod';
import { db, initDatabase, generateAnonymousHandle, cleanupStaleData } from './server/db.ts';
import {
  createOneTimeExchangeCode,
  consumeOneTimeExchangeCode,
  createSession,
  encryptSecret,
  hashPassword,
  rateLimit,
  requireAuth,
  revokeSession,
  tryDecryptSecret,
  userRateKey,
  verifyPassword,
  type AuthenticatedRequest,
} from './server/security.ts';
import { fetchAirQuality, geocodeCity, searchCities, WINTER_SMOG_PRESETS } from './server/airQuality.ts';
import {
  extractHealthMemoriesFromMessage,
  generateAdvisorChatReply,
  generatePersonalizedHealthAdvice,
  generateTailoredAirPlan,
  isAiConfigured,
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
const IS_PROD = process.env.NODE_ENV === 'production';

// Number of reverse-proxy hops to trust for client IP / protocol (default: 1, e.g. Cloud Run, Render)
app.set('trust proxy', Number.isFinite(Number(process.env.TRUST_PROXY_HOPS)) ? Number(process.env.TRUST_PROXY_HOPS) : 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '512kb' }));

// Baseline security headers (preserving iframe embedding for AI Studio preview)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self)');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  next();
});

// API responses carry private data and must never be cached by browsers or shared proxies
app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

// Content Security Policy for the production SPA (Vite dev server needs inline scripts for HMR)
const PROD_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

/** Wraps async route handlers so rejected promises reach the Express error handler (Express 4). */
type AsyncRoute = (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<unknown>;
function asyncHandler(fn: AsyncRoute) {
  return (req: Request, res: Response, next: NextFunction): void => {
    fn(req as AuthenticatedRequest, res, next).catch(next);
  };
}

function firstHeaderValue(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  return (raw || '').split(',')[0].trim();
}

function getAppUrl(req?: Request): string {
  if (process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL') {
    return process.env.APP_URL.replace(/\/+$/, '');
  }
  if (req) {
    // req.protocol already honours X-Forwarded-Proto via the trust proxy setting
    const proto = req.protocol === 'https' ? 'https' : 'http';
    const host = firstHeaderValue(req.headers['x-forwarded-host']) || req.get('host') || `localhost:${PORT}`;
    // Reject malformed Host values so they cannot be reflected into OAuth redirect URIs
    const safeHost = /^[a-z0-9.-]+(:\d{1,5})?$/i.test(host) ? host : `localhost:${PORT}`;
    return `${proto}://${safeHost}`;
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

/** A stored streak only counts while it is unbroken (last action today or yesterday). */
function effectiveStreak(streakDays: unknown, lastCompletionDate: unknown): number {
  const streak = Number(streakDays) || 0;
  if (lastCompletionDate === null || lastCompletionDate === undefined) return streak;
  const last = String(lastCompletionDate);
  return last === getTodayIsoDate() || last === getYesterdayIsoDate() ? streak : 0;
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
        u.points, u.streak_days, u.last_completion_date, u.co2_saved_kg, u.completed_challenges_count, u.created_at,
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
    streakDays: effectiveStreak(row.streak_days, row.last_completion_date),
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

/**
 * HTML returned to the OAuth popup. The result is posted ONLY to an opener on this exact origin
 * (never '*'), so a third-party site that opened the popup cannot capture the one-time exchange code.
 */
function sendPopupResult(res: Response, status: number, payload: Record<string, unknown>, message: string): void {
  const nonce = crypto.randomBytes(16).toString('base64');
  const safeJson = JSON.stringify(payload)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  res
    .status(status)
    .setHeader('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'`)
    .setHeader('Cache-Control', 'no-store')
    .type('html')
    .send(`<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>BreatheWise Authorization</title></head>
  <body style="font-family: system-ui, sans-serif; padding: 24px; color: #0f172a; background: #f8fafc;">
    <p>${escapeHtmlAttr(message)}</p>
    <script nonce="${nonce}">
      (function () {
        var data = ${safeJson};
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage(data, window.location.origin);
          setTimeout(function () { window.close(); }, 50);
        } else {
          window.location.href = '/';
        }
      })();
    </script>
  </body>
</html>`);
}

// ============================================================================
// AUTH CONFIGURATION & PUBLIC ROUTES
// ============================================================================

app.get('/api/auth/config', (req, res) => {
  res.json({
    googleConfigured: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
    stravaConfigured: Boolean(process.env.STRAVA_CLIENT_ID && process.env.STRAVA_CLIENT_SECRET),
    fitbitConfigured: Boolean(process.env.FITBIT_CLIENT_ID && process.env.FITBIT_CLIENT_SECRET),
    aiConfigured: isAiConfigured(),
    appUrl: getAppUrl(req),
  });
});

// Liveness/readiness probe for hosting platforms
app.get('/api/health', (_req, res) => {
  try {
    db.prepare('SELECT 1').get();
    res.json({ ok: true, uptimeSec: Math.round(process.uptime()) });
  } catch {
    res.status(503).json({ ok: false });
  }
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

app.post('/api/auth/register', rateLimit('auth_register', 10, 60_000), asyncHandler(async (req, res) => {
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
    const passwordHash = await hashPassword(parsed.data.password);
    const handle = generateAnonymousHandle();

    // Resolve real coordinates for the chosen city so air quality matches the profile label
    const requestedCity = parsed.data.city || 'New Delhi';
    const geo = await geocodeCity(requestedCity);
    const city = geo?.name || requestedCity;
    const latitude = geo?.latitude ?? 28.6139;
    const longitude = geo?.longitude ?? 77.209;

    const tx = db.transaction(() => {
      db.prepare(`
        INSERT INTO users (id, email, password_hash, display_name, anonymous_handle, auth_provider, is_demo)
        VALUES (?, ?, ?, ?, ?, 'password', 0)
      `).run(userId, email, passwordHash, parsed.data.displayName, handle);

      db.prepare(`
        INSERT INTO user_profiles (user_id, city, neighborhood, latitude, longitude)
        VALUES (?, ?, ?, ?, ?)
      `).run(userId, city, parsed.data.neighborhood || 'Central District', latitude, longitude);
    });
    tx();

    const token = createSession(userId);
    const user = loadUserAccount(userId);
    res.status(201).json({ token, user });
  } catch (err) {
    if (err instanceof Error && /UNIQUE constraint failed: users\.email/.test(err.message)) {
      res.status(409).json({ error: 'An account with this email already exists. Please sign in.' });
      return;
    }
    console.error('Register error:', err);
    res.status(500).json({ error: 'Unable to create account right now.' });
  }
}));

const loginSchema = z.object({
  email: z.string().trim().email().max(160),
  password: z.string().min(1).max(128),
});

app.post('/api/auth/login', rateLimit('auth_login', 15, 60_000), asyncHandler(async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please enter a valid email and password.' });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  const row = db
    .prepare('SELECT id, password_hash FROM users WHERE email = ? AND is_demo = 0')
    .get(email) as { id: string; password_hash: string | null } | undefined;

  // verifyPassword always runs a full scrypt (against a dummy hash if needed) so response
  // timing does not reveal whether an email is registered
  const valid = await verifyPassword(parsed.data.password, row?.password_hash);
  if (!row || !valid) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }

  const token = createSession(row.id);
  const user = loadUserAccount(row.id);
  res.json({ token, user });
}));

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

app.get(['/auth/google/callback', '/auth/google/callback/'], asyncHandler(async (req, res) => {
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const state = typeof req.query.state === 'string' ? req.query.state : '';

  if (!code || !state) {
    sendPopupResult(res, 400, { type: 'GOOGLE_OAUTH_ERROR', error: 'Google sign-in was cancelled.' }, 'Authorization cancelled.');
    return;
  }

  // Atomically consume the CSRF state so it can be used exactly once
  const stateRow = db
    .prepare('DELETE FROM oauth_states WHERE state = ? AND provider = ? RETURNING expires_at')
    .get(state, 'google') as { expires_at: number } | undefined;

  if (!stateRow || stateRow.expires_at < Date.now()) {
    sendPopupResult(res, 400, { type: 'GOOGLE_OAUTH_ERROR', error: 'Expired or invalid OAuth state.' }, 'Session expired. Please retry sign-in.');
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
      id?: string;
      email?: string;
      verified_email?: boolean;
      name?: string;
    };

    if (!gProfile.id || !gProfile.email) {
      throw new Error('Google profile is missing an account id or email.');
    }
    // Only a verified Google email may be linked to (or create) an account with that address;
    // otherwise anyone could claim an existing email/password account via an unverified Google login.
    if (gProfile.verified_email !== true) {
      sendPopupResult(
        res,
        403,
        { type: 'GOOGLE_OAUTH_ERROR', error: 'Your Google email address is not verified. Please verify it with Google and try again.' },
        'Google email not verified.'
      );
      return;
    }

    const googleSub = String(gProfile.id);
    const email = gProfile.email.toLowerCase();
    const displayName = (gProfile.name || email.split('@')[0]).trim().slice(0, 60) || 'BreatheWise Member';

    const bySub = db.prepare('SELECT id FROM users WHERE google_sub = ?').get(googleSub) as { id: string } | undefined;
    const byEmail = bySub
      ? undefined
      : (db.prepare('SELECT id FROM users WHERE email = ? AND is_demo = 0').get(email) as { id: string } | undefined);

    let userId: string;
    if (bySub) {
      userId = bySub.id;
    } else if (byEmail) {
      // Link Google to the existing (verified-email) account; keep the password login working too
      userId = byEmail.id;
      db.prepare('UPDATE users SET google_sub = ? WHERE id = ?').run(googleSub, userId);
    } else {
      userId = crypto.randomUUID();
      const newUserId = userId;
      const tx = db.transaction(() => {
        db.prepare(`
          INSERT INTO users (id, email, google_sub, display_name, anonymous_handle, auth_provider, is_demo)
          VALUES (?, ?, ?, ?, ?, 'google', 0)
        `).run(newUserId, email, googleSub, displayName.length >= 2 ? displayName : 'BreatheWise Member', generateAnonymousHandle());

        db.prepare('INSERT INTO user_profiles (user_id) VALUES (?)').run(newUserId);
      });
      tx();
    }

    const sessionToken = createSession(userId);
    const exchangeCode = createOneTimeExchangeCode(sessionToken);

    sendPopupResult(
      res,
      200,
      { type: 'GOOGLE_OAUTH_SUCCESS', exchangeCode },
      'Google Sign-In successful. Returning to BreatheWise...'
    );
  } catch (err) {
    console.error('Google OAuth callback error:', err);
    sendPopupResult(
      res,
      500,
      { type: 'GOOGLE_OAUTH_ERROR', error: 'Google sign-in could not be completed.' },
      'Sign-in failed. You can close this window.'
    );
  }
}));

app.post('/api/auth/exchange', rateLimit('auth_exchange', 20, 60_000), (req, res) => {
  const code = typeof req.body?.exchangeCode === 'string' ? req.body.exchangeCode.slice(0, 128) : '';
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
      'SELECT id, category, fact, source, created_at FROM user_health_memories WHERE user_id = ? ORDER BY created_at DESC LIMIT 100'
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

const MAX_HEALTH_MEMORIES = 100;

function countUserHealthMemories(userId: string): number {
  const row = db.prepare('SELECT COUNT(*) AS n FROM user_health_memories WHERE user_id = ?').get(userId) as { n: number };
  return Number(row.n);
}

/** Only intentionally user-facing errors are echoed to clients; internal details stay in server logs. */
function publicErrorMessage(err: unknown, fallback: string): string {
  return err instanceof UpstreamError ? err.message : fallback;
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
    .prepare('SELECT role, content, created_at FROM chat_messages WHERE user_id = ? ORDER BY created_at ASC, rowid ASC')
    .all(userId);
  const healthProfile = loadUserHealthProfile(userId);
  const healthMemories = loadUserHealthMemories(userId);
  const customChallenges = db
    .prepare('SELECT title, description, category, difficulty, points, co2_saved_kg, pm25_impact_note, created_at FROM challenges WHERE created_by_user_id = ?')
    .all(userId);
  const fitnessConnections = db
    .prepare('SELECT provider, athlete_name, last_synced_at, created_at FROM fitness_connections WHERE user_id = ?')
    .all(userId);

  res.json({
    exportedAt: new Date().toISOString(),
    account: user,
    healthProfile,
    healthMemories,
    customChallenges,
    fitnessConnections,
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
  const tx = db.transaction(() => {
    // oauth_states has no FK to users, so clear pending authorizations explicitly
    db.prepare('DELETE FROM oauth_states WHERE user_id = ?').run(userId);
    // ON DELETE CASCADE removes sessions, profile, health data, chats, plans, workouts, tokens & challenges
    db.prepare('DELETE FROM users WHERE id = ?').run(userId);
  });
  tx();
  res.json({ ok: true });
});

// ============================================================================
// LIVE AIR QUALITY & CITY SEARCH
// ============================================================================

app.get('/api/air-quality/cities', rateLimit('city_search', 60, 60_000), asyncHandler(async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 80) : '';
  try {
    const cities = await searchCities(q);
    res.json({ cities });
  } catch (err) {
    console.error('City search error:', err);
    // Degrade gracefully: offer presets that match the query rather than failing the search box
    const needle = q.trim().toLowerCase();
    const matches = WINTER_SMOG_PRESETS.filter((c) => c.name.toLowerCase().includes(needle));
    res.json({ cities: matches.length > 0 ? matches : WINTER_SMOG_PRESETS });
  }
}));

app.get('/api/air-quality', rateLimit('air_quality', 60, 60_000), asyncHandler(async (req, res) => {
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
}));

/** Loads live air quality for a user's saved location, mapping upstream failures to a friendly error. */
async function loadAirQualityForAccount(account: UserAccount) {
  try {
    return await fetchAirQuality(account.profile.latitude, account.profile.longitude, account.profile.city);
  } catch (err) {
    console.error('Air quality fetch failed:', err);
    throw new UpstreamError('Live air quality data is temporarily unavailable, so personalized guidance cannot be generated. Please retry shortly.');
  }
}

class UpstreamError extends Error {}

// ============================================================================
// GENAI URBAN AIR QUALITY ASSISTANT (GEMINI, WITH OFFLINE RULE-BASED FALLBACK)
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

app.post('/api/assistant/plan', requireAuth, rateLimit('ai_plan', 10, 60_000, userRateKey), asyncHandler(async (req, res) => {
  try {
    const userId = req.authUser!.id;
    const account = loadUserAccount(userId);
    if (!account) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const airQuality = await loadAirQualityForAccount(account);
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
    res.status(502).json({ error: publicErrorMessage(err, 'Unable to generate a plan right now. Please retry shortly.') });
  }
}));

app.get('/api/assistant/chat', requireAuth, (req: AuthenticatedRequest, res) => {
  // Most recent 40 messages, returned oldest-first for display
  const rows = db
    .prepare(`
      SELECT id, role, content, created_at FROM (
        SELECT rowid AS rid, id, role, content, created_at FROM chat_messages
        WHERE user_id = ?
        ORDER BY created_at DESC, rowid DESC
        LIMIT 40
      ) ORDER BY created_at ASC, rid ASC
    `)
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

app.post('/api/assistant/chat', requireAuth, rateLimit('ai_chat', 20, 60_000, userRateKey), asyncHandler(async (req, res) => {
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
      .prepare('SELECT id, role, content, created_at FROM chat_messages WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 10')
      .all(userId) as Array<{ id: string; role: string; content: string; created_at: string }>;

    const history: ChatMessage[] = historyRows.reverse().map((r) => ({
      id: r.id,
      role: r.role === 'assistant' ? 'assistant' : 'user',
      content: r.content,
      createdAt: r.created_at,
    }));

    const airQuality = await loadAirQualityForAccount(account);
    const activities = account.privacy.fitnessDataOptIn ? getUserFitnessActivities(userId) : [];
    const healthProfile = loadUserHealthProfile(userId);
    const existingMemories = loadUserHealthMemories(userId);

    const [reply, extractedFacts] = await Promise.all([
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

    // Both messages share a timestamp; insertion order (rowid) breaks the tie so the reply
    // always sorts directly after its question, even for rapid consecutive messages.
    const exchangeTime = new Date().toISOString();
    const userMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      content: parsed.data.message,
      createdAt: exchangeTime,
    };
    const assistantMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'assistant',
      content: reply.text,
      createdAt: exchangeTime,
    };

    const newlyRemembered: HealthMemoryFact[] = [];
    const existingLower = new Set(existingMemories.map((m) => m.fact.toLowerCase()));
    const memoryCount = countUserHealthMemories(userId);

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
        if (memoryCount + newlyRemembered.length >= MAX_HEALTH_MEMORIES) break;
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

    res.json({ userMessage: userMsg, assistantMessage: assistantMsg, newlyRemembered, engine: reply.engine });
  } catch (err) {
    console.error('AI Chat error:', err);
    res.status(502).json({ error: publicErrorMessage(err, 'Unable to reach the advisor right now. Please retry shortly.') });
  }
}));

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

app.post('/api/health-advisor/memories', requireAuth, rateLimit('health_memory', 30, 60_000, userRateKey), (req: AuthenticatedRequest, res) => {
  const parsed = manualMemorySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid health note.' });
    return;
  }

  const userId = req.authUser!.id;
  if (countUserHealthMemories(userId) >= MAX_HEALTH_MEMORIES) {
    res.status(409).json({ error: `You can store up to ${MAX_HEALTH_MEMORIES} health notes. Delete an older one first.` });
    return;
  }
  const duplicate = db
    .prepare('SELECT 1 FROM user_health_memories WHERE user_id = ? AND lower(fact) = lower(?)')
    .get(userId, parsed.data.fact);
  if (duplicate) {
    res.status(409).json({ error: 'BreatheWise already remembers this health detail.' });
    return;
  }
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

app.post('/api/health-advisor/recommendations', requireAuth, rateLimit('ai_health', 10, 60_000, userRateKey), asyncHandler(async (req, res) => {
  try {
    const userId = req.authUser!.id;
    const account = loadUserAccount(userId);
    if (!account) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const airQuality = await loadAirQualityForAccount(account);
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
    res.status(502).json({ error: publicErrorMessage(err, 'Unable to generate personalized health advice right now. Please retry shortly.') });
  }
}));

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

const MAX_CUSTOM_CHALLENGES = 30;

app.post('/api/challenges', requireAuth, rateLimit('challenge_create', 20, 60_000, userRateKey), (req: AuthenticatedRequest, res) => {
  const parsed = createChallengeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid challenge fields.' });
    return;
  }

  const userId = req.authUser!.id;
  const owned = db
    .prepare('SELECT COUNT(*) AS n FROM challenges WHERE created_by_user_id = ?')
    .get(userId) as { n: number };
  if (Number(owned.n) >= MAX_CUSTOM_CHALLENGES) {
    res.status(409).json({ error: `You can keep up to ${MAX_CUSTOM_CHALLENGES} custom challenges. Remove one to add another.` });
    return;
  }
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

app.delete('/api/challenges/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const result = db
    .prepare('DELETE FROM challenges WHERE id = ? AND created_by_user_id = ?')
    .run(req.params.id, req.authUser!.id);
  if (result.changes === 0) {
    res.status(404).json({ error: 'Custom challenge not found.' });
    return;
  }
  res.json({ ok: true });
});

app.post('/api/challenges/:id/complete', requireAuth, rateLimit('challenge_complete', 60, 60_000, userRateKey), (req: AuthenticatedRequest, res) => {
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

  // The insert + point award run in one transaction; the UNIQUE(user, challenge, date) constraint
  // makes double-submits (e.g. two quick clicks) award points at most once per day.
  const tx = db.transaction((): boolean => {
    const inserted = db.prepare(`
      INSERT OR IGNORE INTO challenge_completions (id, user_id, challenge_id, completion_date, points_awarded, co2_saved_kg)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(crypto.randomUUID(), userId, challengeId, today, challenge.points, challenge.co2_saved_kg);
    if (inserted.changes === 0) return false;

    const userRow = db
      .prepare('SELECT streak_days, last_completion_date FROM users WHERE id = ?')
      .get(userId) as { streak_days: number; last_completion_date: string | null };

    let nextStreak: number;
    if (userRow.last_completion_date === today) {
      nextStreak = Math.max(1, userRow.streak_days); // another action on the same day keeps the streak
    } else if (userRow.last_completion_date === yesterday) {
      nextStreak = userRow.streak_days + 1; // consecutive day
    } else if (userRow.last_completion_date === null) {
      nextStreak = Math.max(1, userRow.streak_days); // first ever action (keeps any seeded streak)
    } else {
      nextStreak = 1; // a day was missed: streak restarts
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
    return true;
  });

  if (!tx()) {
    res.status(409).json({ error: 'You have already logged this challenge today.' });
    return;
  }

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
        u.completed_challenges_count, u.streak_days, u.last_completion_date,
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
    // Users who opted out never appear (not even to themselves); demo users only see themselves
    if (!u.leaderboard_opt_in) continue;
    const isSelf = String(u.id) === userId;

    const isAnon = Boolean(u.anonymous_mode);
    combined.push({
      publicName: isAnon ? String(u.anonymous_handle) : String(u.display_name),
      neighborhood: isAnon ? 'Private District' : String(u.neighborhood),
      city: String(u.city),
      points: Number(u.points),
      co2SavedKg: Number(Number(u.co2_saved_kg).toFixed(1)),
      completedChallenges: Number(u.completed_challenges_count),
      streakDays: effectiveStreak(u.streak_days, u.last_completion_date),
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

app.get('/api/fitness/:provider/url', requireAuth, rateLimit('fitness_oauth', 20, 60_000, userRateKey), (req: AuthenticatedRequest, res) => {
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

    db.prepare('DELETE FROM oauth_states WHERE expires_at < ?').run(Date.now());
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

  db.prepare('DELETE FROM oauth_states WHERE expires_at < ?').run(Date.now());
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

app.get(['/auth/fitness/:provider/callback', '/auth/fitness/:provider/callback/'], asyncHandler(async (req, res) => {
  const provider = req.params.provider;
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const state = typeof req.query.state === 'string' ? req.query.state : '';

  if ((provider !== 'strava' && provider !== 'fitbit') || !code || !state) {
    sendPopupResult(res, 400, { type: 'FITNESS_OAUTH_ERROR', error: 'The fitness app connection was cancelled.' }, 'Connection cancelled.');
    return;
  }

  const stateRow = db
    .prepare('DELETE FROM oauth_states WHERE state = ? AND provider = ? RETURNING user_id, expires_at')
    .get(state, provider) as { user_id: string | null; expires_at: number } | undefined;

  if (!stateRow || !stateRow.user_id || stateRow.expires_at < Date.now()) {
    sendPopupResult(res, 400, { type: 'FITNESS_OAUTH_ERROR', error: 'Expired authorization state.' }, 'Authorization expired.');
    return;
  }

  const userId = stateRow.user_id;
  const userExists = db.prepare('SELECT 1 FROM users WHERE id = ?').get(userId);
  if (!userExists) {
    sendPopupResult(res, 400, { type: 'FITNESS_OAUTH_ERROR', error: 'Account no longer exists.' }, 'Authorization expired.');
    return;
  }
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
      if (!tokenRes.ok) throw new Error(`Strava token exchange failed (${tokenRes.status}).`);
      const json = (await tokenRes.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_at?: number;
        athlete?: { firstname?: string; lastname?: string };
      };
      if (!json.access_token) throw new Error('Strava did not return an access token.');
      const athleteName = ([json.athlete?.firstname, json.athlete?.lastname].filter(Boolean).join(' ') || 'Strava Athlete').slice(0, 80);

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
      if (!tokenRes.ok) throw new Error(`Fitbit token exchange failed (${tokenRes.status}).`);
      const json = (await tokenRes.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        user_id?: string;
      };
      if (!json.access_token) throw new Error('Fitbit did not return an access token.');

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
        json.user_id ? `Fitbit (${String(json.user_id).slice(0, 40)})` : 'Fitbit Account',
        encryptSecret(json.access_token),
        json.refresh_token ? encryptSecret(json.refresh_token) : null,
        json.expires_in ? Date.now() + json.expires_in * 1000 : null
      );
    }

    sendPopupResult(
      res,
      200,
      { type: 'FITNESS_OAUTH_SUCCESS', provider },
      `${provider === 'strava' ? 'Strava' : 'Fitbit'} connected securely. Returning to BreatheWise...`
    );
  } catch (err) {
    console.error(`Fitness OAuth error (${provider}):`, err);
    sendPopupResult(
      res,
      500,
      { type: 'FITNESS_OAUTH_ERROR', provider, error: 'Unable to complete device connection.' },
      'Connection failed. Please close this window and retry.'
    );
  }
}));

/** Thrown when a provider rejects stored credentials; the user must reconnect. */
class ReconnectRequiredError extends UpstreamError {}

/**
 * Returns a valid access token for the user's provider connection, transparently refreshing
 * it (and persisting the rotated tokens) when it is expired or about to expire.
 */
async function getValidProviderAccessToken(userId: string, provider: 'strava' | 'fitbit'): Promise<string> {
  const conn = db
    .prepare('SELECT access_token_enc, refresh_token_enc, token_expires_at FROM fitness_connections WHERE user_id = ? AND provider = ?')
    .get(userId, provider) as
    | { access_token_enc: string; refresh_token_enc: string | null; token_expires_at: number | null }
    | undefined;
  if (!conn) {
    throw new UpstreamError(`No active ${provider} connection found for your account.`);
  }

  const label = provider === 'strava' ? 'Strava' : 'Fitbit';
  const accessToken = tryDecryptSecret(conn.access_token_enc);
  const stillValid = conn.token_expires_at === null || conn.token_expires_at > Date.now() + 60_000;
  if (accessToken && stillValid) return accessToken;

  const refreshToken = tryDecryptSecret(conn.refresh_token_enc);
  if (!refreshToken) {
    throw new ReconnectRequiredError(`Your ${label} authorization has expired. Please disconnect and reconnect ${label}.`);
  }

  let tokenRes: globalThis.Response;
  if (provider === 'strava') {
    tokenRes = await fetch('https://www.strava.com/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: process.env.STRAVA_CLIENT_ID,
        client_secret: process.env.STRAVA_CLIENT_SECRET,
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } else {
    const basic = Buffer.from(`${process.env.FITBIT_CLIENT_ID}:${process.env.FITBIT_CLIENT_SECRET}`).toString('base64');
    tokenRes = await fetch('https://api.fitbit.com/oauth2/token', {
      method: 'POST',
      headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }),
      signal: AbortSignal.timeout(10_000),
    });
  }

  if (!tokenRes.ok) {
    throw new ReconnectRequiredError(`${label} rejected the stored authorization (${tokenRes.status}). Please reconnect ${label}.`);
  }
  const json = (await tokenRes.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_at?: number;
    expires_in?: number;
  };
  if (!json.access_token) {
    throw new ReconnectRequiredError(`${label} did not return a new access token. Please reconnect ${label}.`);
  }

  const expiresAt = json.expires_at
    ? json.expires_at * 1000
    : json.expires_in
    ? Date.now() + json.expires_in * 1000
    : null;
  db.prepare(`
    UPDATE fitness_connections
    SET access_token_enc = ?, refresh_token_enc = COALESCE(?, refresh_token_enc), token_expires_at = ?
    WHERE user_id = ? AND provider = ?
  `).run(
    encryptSecret(json.access_token),
    json.refresh_token ? encryptSecret(json.refresh_token) : null,
    expiresAt,
    userId,
    provider
  );
  return json.access_token;
}

/** Normalizes provider timestamps to ISO-8601 UTC so activity ordering is consistent. */
function normalizeTimestamp(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number') {
    const t = new Date(value).getTime();
    if (Number.isFinite(t)) return new Date(t).toISOString();
  }
  return new Date().toISOString();
}

app.post('/api/fitness/:provider/sync', requireAuth, rateLimit('fitness_sync', 10, 60_000, userRateKey), asyncHandler(async (req, res) => {
  const provider = req.params.provider;
  if (provider !== 'strava' && provider !== 'fitbit') {
    res.status(400).json({ error: 'Unsupported provider.' });
    return;
  }

  const userId = req.authUser!.id;
  const hasConnection = db
    .prepare('SELECT 1 FROM fitness_connections WHERE user_id = ? AND provider = ?')
    .get(userId, provider);

  if (!hasConnection) {
    res.status(404).json({ error: `No active ${provider} connection found for your account.` });
    return;
  }

  try {
    const accessToken = await getValidProviderAccessToken(userId, provider);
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
      // Keep a conservative PM2.5 estimate if the air quality feed is briefly unreachable
    }
    let importedCount = 0;
    const existsStmt = db.prepare('SELECT 1 FROM fitness_activities WHERE user_id = ? AND external_id = ?');

    if (provider === 'strava') {
      const apiRes = await fetch('https://www.strava.com/api/v3/athlete/activities?per_page=10', {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (!apiRes.ok) {
        throw new UpstreamError(`Strava API returned ${apiRes.status}. Please reconnect your Strava account.`);
      }
      const rawItems = (await apiRes.json()) as unknown;
      const items = (Array.isArray(rawItems) ? rawItems : []) as Array<{
        id: number;
        name?: string;
        type?: string;
        moving_time?: number;
        distance?: number;
        average_heartrate?: number;
        trainer?: boolean;
        start_date?: string;
      }>;

      const insertAll = db.transaction(() => {
      for (const act of items) {
        if (act?.id === undefined || act?.id === null) continue;
        const extId = `strava_${act.id}`;
        if (existsStmt.get(userId, extId)) continue;

        const durationMin = Math.min(1440, Math.max(1, Math.round((act.moving_time || 600) / 60)));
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
          (act.name || 'Strava Activity').slice(0, 100),
          (act.type || 'Workout').slice(0, 40),
          durationMin,
          distanceKm,
          avgHr,
          outdoor ? 1 : 0,
          normalizeTimestamp(act.start_date),
          pm25,
          load.index,
          load.note
        );
        importedCount += 1;
      }
      });
      insertAll();
    } else {
      const apiRes = await fetch(
        'https://api.fitbit.com/1/user/-/activities/list.json?beforeDate=2030-01-01&sort=desc&limit=10&offset=0',
        {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: AbortSignal.timeout(10_000),
        }
      );
      if (!apiRes.ok) {
        throw new UpstreamError(`Fitbit API returned ${apiRes.status}. Please reconnect your Fitbit account.`);
      }
      const json = (await apiRes.json()) as {
        activities?: Array<{
          logId: number;
          activityName?: string;
          activeDuration?: number;
          distance?: number;
          distanceUnit?: string;
          averageHeartRate?: number;
          startTime?: string;
        }>;
      };

      const insertAll = db.transaction(() => {
      for (const act of Array.isArray(json.activities) ? json.activities : []) {
        if (act?.logId === undefined || act?.logId === null) continue;
        const extId = `fitbit_${act.logId}`;
        if (existsStmt.get(userId, extId)) continue;

        const durationMin = Math.min(1440, Math.max(1, Math.round((act.activeDuration || 600_000) / 60_000)));
        // Fitbit reports distance in the account's unit system (km by default, miles for en_US)
        const rawDistance = Number(act.distance) || 0;
        const distanceKm = Number((act.distanceUnit === 'Mile' ? rawDistance * 1.609344 : rawDistance).toFixed(2));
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
          normalizeTimestamp(act.startTime),
          pm25,
          load.index,
          load.note
        );
        importedCount += 1;
      }
      });
      insertAll();
    }

    db.prepare(`UPDATE fitness_connections SET last_synced_at = datetime('now') WHERE user_id = ? AND provider = ?`).run(
      userId,
      provider
    );

    res.json({ importedCount, activities: getUserFitnessActivities(userId) });
  } catch (err) {
    console.error(`Fitness sync failed (${provider}):`, err);
    res.status(502).json({ error: publicErrorMessage(err, 'Unable to sync fitness data right now. Please retry shortly.') });
  }
}));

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
  recordedAt: z
    .string()
    .max(64)
    .refine((v) => Number.isFinite(Date.parse(v)), 'Workout date is not a valid date.')
    .refine((v) => Date.parse(v) <= Date.now() + 24 * 3600_000, 'Workout date cannot be in the future.')
    .optional(),
});

app.post('/api/fitness/import', requireAuth, rateLimit('fitness_import', 60, 60_000, userRateKey), asyncHandler(async (req, res) => {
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
  const recordedAt = normalizeTimestamp(d.recordedAt || Date.now());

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
}));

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

function registerErrorHandler(): void {
  // Global error handler (registered last so it also covers static/Vite middleware)
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    const status =
      err && typeof err === 'object' && 'status' in err && typeof (err as { status: unknown }).status === 'number'
        ? (err as { status: number }).status
        : 500;
    if (status >= 500) {
      console.error('Unhandled server error:', err);
    }
    if (res.headersSent) {
      res.end();
      return;
    }
    // body-parser errors (malformed JSON, payload too large) carry a 4xx status
    const message =
      status === 400 ? 'Malformed request body.' : status === 413 ? 'Request body is too large.' : status < 500 ? 'Invalid request.' : 'Internal server error.';
    if (req.path.startsWith('/api') || req.path.startsWith('/auth')) {
      res.status(status).json({ error: message });
    } else {
      res.status(status).type('text').send(message);
    }
  });
}

async function startServer() {
  if (!IS_PROD) {
    // Vite is a dev-only dependency path: import lazily so production never loads it
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const indexFile = path.join(distDir, 'index.html');
    if (!fs.existsSync(indexFile)) {
      console.warn('[startup] dist/index.html not found. Run "npm run build" before starting in production.');
    }
    app.use((_req, res, next) => {
      res.setHeader('Content-Security-Policy', PROD_CSP);
      next();
    });
    app.use(
      express.static(distDir, {
        index: false,
        setHeaders: (res, filePath) => {
          // Fingerprinted bundles are immutable; everything else revalidates
          if (filePath.includes(`${path.sep}assets${path.sep}`) && !filePath.includes(`${path.sep}src${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      if (fs.existsSync(indexFile)) {
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(indexFile);
      } else {
        res.status(503).type('text').send('Build output not found. Run "npm run build" first.');
      }
    });
  }

  registerErrorHandler();

  // Hourly housekeeping: expired sessions/OAuth state, stale sandbox users, old cached AI output
  const cleanupTimer = setInterval(() => {
    try {
      cleanupStaleData();
    } catch (err) {
      console.error('Periodic cleanup failed:', err);
    }
  }, 60 * 60 * 1000);
  cleanupTimer.unref();

  const host = process.env.HOST || '0.0.0.0';
  const server = app.listen(PORT, host, () => {
    console.log(`BreatheWise server listening on http://${host}:${PORT} (${IS_PROD ? 'production' : 'development'})`);
    if (!isAiConfigured()) {
      console.log('GEMINI_API_KEY is not set: AI features will use the built-in offline advisor.');
    }
  });

  const shutdown = (signal: string) => {
    console.log(`${signal} received, shutting down gracefully...`);
    server.close(() => {
      try {
        db.close();
      } catch {
        // already closed
      }
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
