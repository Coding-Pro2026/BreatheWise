import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import type { Request, Response, NextFunction } from 'express';
import { db, DATA_DIR } from './db.ts';

const scryptAsync = promisify(crypto.scrypt) as (
  password: crypto.BinaryLike,
  salt: crypto.BinaryLike,
  keylen: number
) => Promise<Buffer>;

const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days
const SCRYPT_KEYLEN = 64;

/**
 * Resolves the server secret used for HMAC session hashing and AES-256-GCM encryption.
 * Priority: SESSION_SECRET env var -> secret persisted in DATA_DIR -> freshly generated (and persisted).
 * Persisting the generated secret keeps sessions and encrypted fitness tokens valid across restarts.
 */
function resolveRuntimeSecret(): string {
  const fromEnv = process.env.SESSION_SECRET;
  if (fromEnv && fromEnv.length >= 32) {
    return fromEnv;
  }
  if (fromEnv) {
    console.warn('[security] SESSION_SECRET is shorter than 32 characters and was ignored.');
  }

  const secretFile = path.join(DATA_DIR, '.session-secret');
  try {
    const existing = fs.readFileSync(secretFile, 'utf8').trim();
    if (existing.length >= 32) return existing;
  } catch {
    // Not created yet
  }

  const generated = crypto.randomBytes(32).toString('hex');
  try {
    fs.writeFileSync(secretFile, generated, { encoding: 'utf8', mode: 0o600 });
  } catch (err) {
    console.warn('[security] Could not persist generated session secret; sessions will reset on restart.', err);
  }
  return generated;
}

const RUNTIME_SECRET = resolveRuntimeSecret();
const ENC_KEY = crypto.createHash('sha256').update(RUNTIME_SECRET).digest();

export interface AuthenticatedRequest extends Request {
  authUser?: {
    id: string;
    email: string;
    isDemo: boolean;
  };
  sessionTokenHash?: string;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await scryptAsync(password, salt, SCRYPT_KEYLEN);
  return `${salt}:${derived.toString('hex')}`;
}

// Pre-computed hash used to equalize timing when the account does not exist (prevents user enumeration)
const DUMMY_HASH_PROMISE = hashPassword(crypto.randomBytes(16).toString('hex'));

export async function verifyPassword(password: string, storedHash: string | null | undefined): Promise<boolean> {
  const hash = storedHash || (await DUMMY_HASH_PROMISE);
  const parts = hash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex || !/^[0-9a-f]+$/i.test(keyHex)) return false;
  const storedBuf = Buffer.from(keyHex, 'hex');
  const derived = await scryptAsync(password, salt, storedBuf.length || SCRYPT_KEYLEN);
  if (derived.length !== storedBuf.length) return false;
  const match = crypto.timingSafeEqual(derived, storedBuf);
  return Boolean(storedHash) && match;
}

export function hashToken(rawToken: string): string {
  return crypto.createHmac('sha256', RUNTIME_SECRET).update(rawToken).digest('hex');
}

export function createSession(userId: string): string {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashToken(rawToken);
  const expiresAt = Date.now() + SESSION_TTL_MS;

  // Prune expired sessions opportunistically
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(
    tokenHash,
    userId,
    expiresAt
  );

  return rawToken;
}

export function revokeSession(tokenHash: string): void {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

export function createOneTimeExchangeCode(sessionToken: string): string {
  const code = crypto.randomBytes(24).toString('base64url');
  const codeHash = hashToken(code);
  const expiresAt = Date.now() + 60_000; // 60 seconds
  db.prepare('DELETE FROM oauth_exchange_codes WHERE expires_at < ?').run(Date.now());
  db.prepare('INSERT INTO oauth_exchange_codes (code_hash, session_token, expires_at) VALUES (?, ?, ?)').run(
    codeHash,
    encryptSecret(sessionToken),
    expiresAt
  );
  return code;
}

export function consumeOneTimeExchangeCode(code: string): string | null {
  if (!code || code.length > 128) return null;
  const codeHash = hashToken(code);
  // Atomic read-and-delete so a code can never be redeemed twice, even under concurrent requests
  const row = db
    .prepare('DELETE FROM oauth_exchange_codes WHERE code_hash = ? RETURNING session_token, expires_at')
    .get(codeHash) as { session_token: string; expires_at: number } | undefined;

  if (!row || row.expires_at < Date.now()) {
    return null;
  }
  return tryDecryptSecret(row.session_token);
}

export function encryptSecret(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', ENC_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptSecret(payload: string): string {
  const parts = payload.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed encrypted payload');
  }
  const [ivB64, tagB64, dataB64] = parts;
  const decipher = crypto.createDecipheriv('aes-256-gcm', ENC_KEY, Buffer.from(ivB64, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
  const decrypted = Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64url')), decipher.final()]);
  return decrypted.toString('utf8');
}

/** Like decryptSecret but returns null instead of throwing (e.g. after a secret rotation). */
export function tryDecryptSecret(payload: string | null | undefined): string | null {
  if (!payload) return null;
  try {
    return decryptSecret(payload);
  } catch {
    return null;
  }
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !/^Bearer\s+/i.test(header)) {
    res.status(401).json({ error: 'Authentication required. Please sign in to access your private workspace.' });
    return;
  }

  const rawToken = header.replace(/^Bearer\s+/i, '').trim();
  if (!rawToken || rawToken.length > 256) {
    res.status(401).json({ error: 'Invalid session token.' });
    return;
  }

  const tokenHash = hashToken(rawToken);
  const row = db
    .prepare(`
      SELECT s.user_id, s.expires_at, u.email, u.is_demo
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?
    `)
    .get(tokenHash) as { user_id: string; expires_at: number; email: string; is_demo: number } | undefined;

  if (!row || row.expires_at < Date.now()) {
    if (row) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    }
    res.status(401).json({ error: 'Session expired. Please sign in again.' });
    return;
  }

  req.authUser = {
    id: row.user_id,
    email: row.email,
    isDemo: Boolean(row.is_demo),
  };
  req.sessionTokenHash = tokenHash;
  next();
}

// Lightweight sliding-window rate limiter per client key + route bucket
const rateBuckets = new Map<string, number[]>();
const MAX_TRACKED_KEYS = 50_000;
let longestWindowMs = 60_000;

// Periodically drop idle keys so the map cannot grow without bound
setInterval(() => {
  const cutoff = Date.now() - longestWindowMs;
  for (const [key, stamps] of rateBuckets) {
    if (stamps.length === 0 || stamps[stamps.length - 1] <= cutoff) {
      rateBuckets.delete(key);
    }
  }
}, 60_000).unref();

export function rateLimit(
  bucket: string,
  maxRequests: number,
  windowMs: number,
  keyFn?: (req: Request) => string | undefined
) {
  longestWindowMs = Math.max(longestWindowMs, windowMs);
  return (req: Request, res: Response, next: NextFunction): void => {
    const clientKey = keyFn?.(req) || req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${bucket}:${clientKey}`;
    const now = Date.now();
    const cutoff = now - windowMs;
    const timestamps = (rateBuckets.get(key) || []).filter((t) => t > cutoff);

    if (timestamps.length >= maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((timestamps[0] + windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: 'Too many requests. Please pause briefly and try again.',
      });
      return;
    }

    timestamps.push(now);
    if (rateBuckets.size >= MAX_TRACKED_KEYS && !rateBuckets.has(key)) {
      // Evict the oldest tracked key (Map preserves insertion order)
      const oldest = rateBuckets.keys().next().value;
      if (oldest !== undefined) rateBuckets.delete(oldest);
    }
    rateBuckets.set(key, timestamps);
    next();
  };
}

/** Rate-limit key for authenticated routes: per user rather than per IP (shared NATs, proxies). */
export function userRateKey(req: Request): string | undefined {
  return (req as AuthenticatedRequest).authUser?.id;
}
