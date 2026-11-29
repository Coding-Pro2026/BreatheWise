import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';

// DATA_DIR can be overridden (e.g. to a mounted persistent volume or an isolated test directory)
export const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(process.cwd(), 'data'));
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'breathewise.sqlite');

export const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

const DEMO_ACCOUNT_TTL_MS = 1000 * 60 * 60 * 24 * 7; // sandbox users expire alongside their 7-day session
const MAX_PLANS_PER_USER = 10;
const MAX_ADVICE_PER_USER = 10;

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT,
      google_sub TEXT UNIQUE,
      display_name TEXT NOT NULL,
      anonymous_handle TEXT NOT NULL,
      auth_provider TEXT NOT NULL DEFAULT 'password',
      is_demo INTEGER NOT NULL DEFAULT 0,
      points INTEGER NOT NULL DEFAULT 0,
      streak_days INTEGER NOT NULL DEFAULT 1,
      co2_saved_kg REAL NOT NULL DEFAULT 0,
      completed_challenges_count INTEGER NOT NULL DEFAULT 0,
      last_completion_date TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS user_profiles (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      city TEXT NOT NULL DEFAULT 'New Delhi',
      neighborhood TEXT NOT NULL DEFAULT 'South District',
      latitude REAL NOT NULL DEFAULT 28.6139,
      longitude REAL NOT NULL DEFAULT 77.2090,
      household_size INTEGER NOT NULL DEFAULT 3,
      has_children INTEGER NOT NULL DEFAULT 1,
      has_seniors INTEGER NOT NULL DEFAULT 0,
      respiratory_sensitivity TEXT NOT NULL DEFAULT 'mild',
      commute_mode TEXT NOT NULL DEFAULT 'car_petrol',
      home_heating TEXT NOT NULL DEFAULT 'electric_heat_pump',
      has_air_purifier INTEGER NOT NULL DEFAULT 1,
      cooking_fuel TEXT NOT NULL DEFAULT 'gas',
      theme TEXT NOT NULL DEFAULT 'light',
      accent TEXT NOT NULL DEFAULT 'teal',
      density TEXT NOT NULL DEFAULT 'comfortable',
      aqi_scale TEXT NOT NULL DEFAULT 'us',
      temp_unit TEXT NOT NULL DEFAULT 'c',
      distance_unit TEXT NOT NULL DEFAULT 'km',
      reduced_motion INTEGER NOT NULL DEFAULT 0,
      leaderboard_opt_in INTEGER NOT NULL DEFAULT 1,
      anonymous_mode INTEGER NOT NULL DEFAULT 0,
      share_neighborhood_on_card INTEGER NOT NULL DEFAULT 1,
      fitness_data_opt_in INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS oauth_states (
      state TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      user_id TEXT,
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS oauth_exchange_codes (
      code_hash TEXT PRIMARY KEY,
      session_token TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS challenges (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      category TEXT NOT NULL,
      difficulty TEXT NOT NULL,
      points INTEGER NOT NULL,
      co2_saved_kg REAL NOT NULL,
      pm25_impact_note TEXT NOT NULL,
      created_by_user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS challenge_completions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      challenge_id TEXT NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
      completion_date TEXT NOT NULL,
      points_awarded INTEGER NOT NULL,
      co2_saved_kg REAL NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, challenge_id, completion_date)
    );

    CREATE TABLE IF NOT EXISTS ai_plans (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      city TEXT NOT NULL,
      aqi_snapshot INTEGER NOT NULL,
      plan_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS fitness_connections (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      provider TEXT NOT NULL,
      athlete_name TEXT,
      access_token_enc TEXT NOT NULL,
      refresh_token_enc TEXT,
      token_expires_at INTEGER,
      last_synced_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, provider)
    );

    CREATE TABLE IF NOT EXISTS fitness_activities (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      provider TEXT NOT NULL,
      external_id TEXT,
      title TEXT NOT NULL,
      activity_type TEXT NOT NULL,
      duration_min INTEGER NOT NULL,
      distance_km REAL NOT NULL DEFAULT 0,
      avg_heart_rate INTEGER,
      outdoor INTEGER NOT NULL DEFAULT 1,
      recorded_at TEXT NOT NULL,
      ambient_pm25 REAL NOT NULL DEFAULT 35,
      respiratory_load_index TEXT NOT NULL DEFAULT 'Moderate',
      guidance_note TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS community_peers (
      id TEXT PRIMARY KEY,
      public_name TEXT NOT NULL,
      neighborhood TEXT NOT NULL,
      city TEXT NOT NULL,
      points INTEGER NOT NULL,
      co2_saved_kg REAL NOT NULL,
      completed_challenges INTEGER NOT NULL,
      streak_days INTEGER NOT NULL,
      is_anonymous INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS user_health_profiles (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      conditions_json TEXT NOT NULL DEFAULT '[]',
      pollutant_triggers_json TEXT NOT NULL DEFAULT '[]',
      medications_json TEXT NOT NULL DEFAULT '[]',
      additional_notes TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS user_health_memories (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      category TEXT NOT NULL,
      fact TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'chat',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS health_advice_cache (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      city TEXT NOT NULL,
      advice_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_completions_user ON challenge_completions(user_id, completion_date);
    CREATE INDEX IF NOT EXISTS idx_chat_user ON chat_messages(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_fitness_user ON fitness_activities(user_id, recorded_at);
    CREATE INDEX IF NOT EXISTS idx_health_mem_user ON user_health_memories(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_fitness_external ON fitness_activities(user_id, external_id);
    CREATE INDEX IF NOT EXISTS idx_ai_plans_user ON ai_plans(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_health_advice_user ON health_advice_cache(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_challenges_owner ON challenges(created_by_user_id);
  `);

  seedChallenges();
  seedCommunityPeers();
  cleanupStaleData();
}

/**
 * Housekeeping: removes expired sessions/OAuth artifacts, abandoned sandbox accounts,
 * and old cached AI generations so the database does not grow without bound.
 */
export function cleanupStaleData(now = Date.now()): void {
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now);
    db.prepare('DELETE FROM oauth_states WHERE expires_at < ?').run(now);
    db.prepare('DELETE FROM oauth_exchange_codes WHERE expires_at < ?').run(now);

    // Sandbox (demo) users are throwaway: drop them once no live session remains and they are past the TTL
    const cutoffIso = new Date(now - DEMO_ACCOUNT_TTL_MS).toISOString().replace('T', ' ').slice(0, 19);
    db.prepare(`
      DELETE FROM users
      WHERE is_demo = 1
        AND created_at < ?
        AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.user_id = users.id)
    `).run(cutoffIso);

    db.prepare(`
      DELETE FROM ai_plans WHERE id IN (
        SELECT id FROM (
          SELECT id, ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY created_at DESC) AS rn FROM ai_plans
        ) WHERE rn > ?
      )
    `).run(MAX_PLANS_PER_USER);
    db.prepare(`
      DELETE FROM health_advice_cache WHERE id IN (
        SELECT id FROM (
          SELECT id, ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY created_at DESC) AS rn FROM health_advice_cache
        ) WHERE rn > ?
      )
    `).run(MAX_ADVICE_PER_USER);
  });
  tx();
}

function seedChallenges(): void {
  const existing = db.prepare('SELECT COUNT(*) as count FROM challenges WHERE created_by_user_id IS NULL').get() as { count: number };
  if (existing.count > 0) return;

  const insert = db.prepare(`
    INSERT OR IGNORE INTO challenges (
      id, title, description, category, difficulty, points, co2_saved_kg, pm25_impact_note, created_by_user_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)
  `);

  const defaults = [
    [
      'ch-no-idle-dropoff',
      'Zero-Idling School & Errand Run',
      'Turn off the engine whenever parked for more than 30 seconds during morning drop-offs and winter warm-ups.',
      'Mobility',
      'Starter',
      45,
      1.4,
      'Cuts localized curb-level NO2 and ultra-fine exhaust particles around children by up to 40%.',
    ],
    [
      'ch-ventilation-window',
      'Timed Low-PM2.5 Ventilation Flush',
      'Cross-ventilate your home for 15 minutes exclusively during today’s lowest outdoor PM2.5 afternoon window, then seal drafts.',
      'Indoor Air',
      'Starter',
      40,
      0.3,
      'Flushes indoor CO2 and VOCs while avoiding peak morning inversion smog spikes.',
    ],
    [
      'ch-transit-cycle-swap',
      'Clean Commute Swap (Transit, Walk, or E-Bike)',
      'Replace at least one solo petrol/diesel urban trip with metro, bus, carpool, or protected walking/cycling.',
      'Mobility',
      'High Impact',
      90,
      3.8,
      'Prevents tailpipe PM2.5 and tire/brake particulate emissions across congested winter corridors.',
    ],
    [
      'ch-clean-cooking-hood',
      'High-Capture Clean Cooking Session',
      'Cook on back burners with the exhaust hood vented outdoors or switch to induction/electric kettle + lid cooking.',
      'Indoor Air',
      'Standard',
      55,
      0.9,
      'Lowers indoor kitchen PM2.5 and nitrogen dioxide bursts by 55% to 75%.',
    ],
    [
      'ch-hepa-filter-audit',
      'HEPA & Door-Seal Indoor Check',
      'Inspect purifier pre-filters, vacuum dust with a damp microfiber cloth instead of dry sweeping, and seal hallway door gaps.',
      'Indoor Air',
      'Standard',
      60,
      0.4,
      'Maintains 99.97% fine-particulate capture efficiency and stops resuspended settled dust.',
    ],
    [
      'ch-thermostat-setback',
      '1°C Winter Heating Optimization',
      'Lower home space heating by 1°C overnight or shift laundry/dishwashing to off-peak clean-grid hours.',
      'Energy & Heating',
      'Standard',
      65,
      2.6,
      'Reduces peak winter thermal power-plant load and neighborhood residential combustion emissions.',
    ],
    [
      'ch-indoor-cardio-shift',
      'Smog-Safe Indoor Movement Session',
      'When outdoor AQI exceeds 150, move high-intensity cardio indoors near filtered air instead of running roadside.',
      'Indoor Air',
      'Starter',
      50,
      0.2,
      'Avoids 5x to 8x elevated deep-lung PM2.5 deposition during heavy aerobic breathing.',
    ],
    [
      'ch-neighborhood-carpool',
      'Organize a 3-Family Neighborhood Carpool',
      'Coordinate a shared commute or grocery run with neighbors to take two winter cold-start engines off the street.',
      'Community Action',
      'High Impact',
      110,
      5.2,
      'Eliminates high-emission cold-start catalytic converter warm-up cycles across your block.',
    ],
  ];

  const tx = db.transaction(() => {
    for (const row of defaults) {
      insert.run(...row);
    }
  });
  tx();
}

function seedCommunityPeers(): void {
  const existing = db.prepare('SELECT COUNT(*) as count FROM community_peers').get() as { count: number };
  if (existing.count > 0) return;

  const insert = db.prepare(`
    INSERT INTO community_peers (
      id, public_name, neighborhood, city, points, co2_saved_kg, completed_challenges, streak_days, is_anonymous
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const peers = [
    ['peer-1', 'Ananya Mehta', 'South District', 'New Delhi', 840, 41.2, 14, 12, 0],
    ['peer-2', 'ClearSky-482', 'Central Park West', 'New Delhi', 765, 36.8, 12, 9, 1],
    ['peer-3', 'Kamil Nowak', 'Stare Miasto', 'Krakow', 710, 34.1, 11, 10, 0],
    ['peer-4', 'Elena Rossi', 'Porta Romana', 'Milan', 645, 29.5, 10, 8, 0],
    ['peer-5', 'Rohan Verma', 'South District', 'New Delhi', 590, 27.4, 9, 7, 0],
    ['peer-6', 'PineBreeze-109', 'Sugar House', 'Salt Lake City', 530, 24.8, 8, 6, 1],
    ['peer-7', 'Mei-Ling Zhou', 'Chaoyang', 'Beijing', 485, 22.1, 7, 6, 0],
    ['peer-8', 'Tariq Hassan', 'Gulberg', 'Lahore', 430, 19.6, 7, 5, 0],
    ['peer-9', 'Hannah Lindqvist', 'South District', 'New Delhi', 355, 15.9, 6, 4, 0],
    ['peer-10', 'QuietCedar-771', 'Downtown Core', 'Salt Lake City', 290, 12.4, 5, 3, 1],
  ];

  const tx = db.transaction(() => {
    for (const row of peers) {
      insert.run(...row);
    }
  });
  tx();
}

export function generateAnonymousHandle(): string {
  const prefixes = ['ClearSky', 'PineBreeze', 'QuietCedar', 'AlpineAir', 'CrispDawn', 'CleanPath'];
  const prefix = prefixes[crypto.randomInt(0, prefixes.length)];
  const num = crypto.randomInt(100, 999);
  return `${prefix}-${num}`;
}
