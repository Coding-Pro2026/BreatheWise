/**
 * Browser persistence for BreatheWise. All user data lives in this browser only.
 * Falls back to in-memory storage when localStorage is unavailable (private mode, blocked
 * site data, sandboxed previews), so the app keeps working for the current session.
 */
import type { AppSettings } from '../types';

type KeyValueStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const memoryStore = new Map<string, string>();
const memoryBackend: KeyValueStore = {
  getItem: (k) => memoryStore.get(k) ?? null,
  setItem: (k, v) => {
    memoryStore.set(k, v);
  },
  removeItem: (k) => {
    memoryStore.delete(k);
  },
};

let cachedBackend: KeyValueStore | null = null;
let persistent = false;

function backend(): KeyValueStore {
  if (cachedBackend) return cachedBackend;
  try {
    const ls = (globalThis as { localStorage?: Storage }).localStorage;
    if (ls) {
      const probe = '__breathewise_probe__';
      ls.setItem(probe, '1');
      ls.removeItem(probe);
      cachedBackend = ls;
      persistent = true;
      return ls;
    }
  } catch {
    // Access denied (e.g. third-party iframe or disabled site data)
  }
  cachedBackend = memoryBackend;
  persistent = false;
  return memoryBackend;
}

/** Whether data survives a page reload (false when only in-memory storage is available). */
export function isStoragePersistent(): boolean {
  backend();
  return persistent;
}

export function readJson<T>(key: string): T | null {
  try {
    const raw = backend().getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

/** Raw stored string (or null), for callers that cache on exact content. */
export function readRaw(key: string): string | null {
  try {
    return backend().getItem(key);
  } catch {
    return null;
  }
}

export function writeJson(key: string, value: unknown): void {
  try {
    backend().setItem(key, JSON.stringify(value));
  } catch (err) {
    const quota = err instanceof Error && /quota/i.test(`${err.name} ${err.message}`);
    throw new Error(
      quota
        ? 'Browser storage is full. Export a backup, then clear old chats or workouts to free space.'
        : 'Unable to save data in this browser.'
    );
  }
}

export function removeKey(key: string): void {
  try {
    backend().removeItem(key);
  } catch {
    // ignore
  }
}

/** Forgets cached storage state and in-memory keys (used by "delete all data" and tests). */
export function resetStorageState(): void {
  cachedBackend = null;
  memoryStore.clear();
  inMemorySettings = null;
}

// ---------------------------------------------------------------------------
// Bring-your-own-key settings
// ---------------------------------------------------------------------------

export const SETTINGS_KEY = 'breathewise:settings:v1';
export const DEFAULT_SETTINGS: AppSettings = {
  geminiApiKey: '',
  geminiModel: '',
  openMeteoApiKey: '',
  rememberKeys: true,
};

let inMemorySettings: AppSettings | null = null;
const settingsListeners = new Set<(s: AppSettings) => void>();

function sanitizeSettings(raw: Partial<AppSettings> | null | undefined): AppSettings {
  const s = raw || {};
  return {
    geminiApiKey: typeof s.geminiApiKey === 'string' ? s.geminiApiKey.trim().slice(0, 200) : '',
    geminiModel: typeof s.geminiModel === 'string' ? s.geminiModel.trim().slice(0, 100) : '',
    openMeteoApiKey: typeof s.openMeteoApiKey === 'string' ? s.openMeteoApiKey.trim().slice(0, 200) : '',
    rememberKeys: typeof s.rememberKeys === 'boolean' ? s.rememberKeys : true,
  };
}

export function getSettings(): AppSettings {
  if (inMemorySettings) return inMemorySettings;
  inMemorySettings = sanitizeSettings(readJson<Partial<AppSettings>>(SETTINGS_KEY));
  return inMemorySettings;
}

export function saveSettings(patch: Partial<AppSettings>): AppSettings {
  const next = sanitizeSettings({ ...getSettings(), ...patch });
  inMemorySettings = next;
  if (next.rememberKeys) {
    writeJson(SETTINGS_KEY, next);
  } else {
    // Keep only the non-secret preference on disk; keys stay in memory for this tab
    writeJson(SETTINGS_KEY, { ...DEFAULT_SETTINGS, geminiModel: next.geminiModel, rememberKeys: false });
  }
  for (const fn of settingsListeners) fn(next);
  return next;
}

export function subscribeSettings(fn: (s: AppSettings) => void): () => void {
  settingsListeners.add(fn);
  return () => {
    settingsListeners.delete(fn);
  };
}

/** Re-read settings from storage (e.g. after another tab changed them). */
export function reloadSettings(): AppSettings {
  const previous = inMemorySettings;
  const stored = sanitizeSettings(readJson<Partial<AppSettings>>(SETTINGS_KEY));
  // Session-only keys are not on disk: keep the ones this tab already holds
  inMemorySettings =
    !stored.rememberKeys && previous
      ? { ...stored, geminiApiKey: previous.geminiApiKey, openMeteoApiKey: previous.openMeteoApiKey }
      : stored;
  const current = inMemorySettings;
  for (const fn of settingsListeners) fn(current);
  return current;
}
