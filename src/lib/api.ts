/**
 * BreatheWise local data layer.
 *
 * Everything is stored in this browser (localStorage) and live data is fetched directly
 * from Open-Meteo and, when the user adds their own key, Google Gemini. There is no
 * BreatheWise backend, so the app deploys as static files (e.g. Netlify) and needs no
 * server-side secrets. Method names mirror the previous REST client so views stay simple.
 */
import { z } from 'zod';

// Our CSP forbids eval. Zod otherwise probes `new Function` for a JIT fast path, which strict CSPs
// report as a violation even though the error is caught. Validation results are identical.
z.config({ jitless: true });
import type {
  AiActionPlan,
  AirQualityData,
  ChallengeItem,
  ChatMessage,
  CitySearchResult,
  FitnessActivity,
  GuidanceEngine,
  HealthConditionProfile,
  HealthMemoryFact,
  LeaderboardEntry,
  PersonalizedHealthAdvice,
  UserAccount,
  WorkspacePreferences,
} from '../types';
import { readJson, reloadSettings, removeKey, resetStorageState, SETTINGS_KEY, writeJson } from './storage.ts';
import { fetchAirQuality, geocodeCity, searchCities, WINTER_SMOG_PRESETS } from './airQuality.ts';
// The Gemini SDK is large: load the AI module only when advice is actually generated
const loadAi = () => import('./ai.ts');
import {
  COMMUNITY_PEERS,
  computeRespiratoryLoad,
  DEFAULT_CHALLENGES,
  effectiveStreak,
  generateAnonymousHandle,
  localDateString,
  newId,
  nextStreak,
} from './community.ts';

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export const DATA_KEY = 'breathewise:data:v1';
export const DATA_VERSION = 1;

const MAX_CHAT_MESSAGES = 200;
const MAX_HEALTH_MEMORIES = 100;
const MAX_CUSTOM_CHALLENGES = 30;
const MAX_ACTIVITIES = 200;
const MAX_COMPLETIONS = 3000;
const ACTIVITIES_SHOWN = 50;

// ---------------------------------------------------------------------------
// Stored data schema (validated on every load and on backup import)
// ---------------------------------------------------------------------------

const str = (max: number) => z.string().max(max);
const isoDate = z.string().max(40);

const householdSchema = z.object({
  city: str(80).min(1),
  neighborhood: str(80).min(1),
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
});

const preferencesSchema = z.object({
  theme: z.enum(['light', 'dark']),
  accent: z.enum(['teal', 'nordic', 'pine', 'amber']),
  density: z.enum(['comfortable', 'compact']),
  aqiScale: z.enum(['us', 'eu']),
  tempUnit: z.enum(['c', 'f']),
  distanceUnit: z.enum(['km', 'mi']),
  reducedMotion: z.boolean(),
});

const privacySchema = z.object({
  leaderboardOptIn: z.boolean(),
  anonymousMode: z.boolean(),
  shareNeighborhoodOnCard: z.boolean(),
  fitnessDataOptIn: z.boolean(),
});

const DEFAULT_PREFERENCES: WorkspacePreferences = {
  theme: 'light',
  accent: 'teal',
  density: 'comfortable',
  aqiScale: 'us',
  tempUnit: 'c',
  distanceUnit: 'km',
  reducedMotion: false,
};

const DEFAULT_PRIVACY: UserAccount['privacy'] = {
  leaderboardOptIn: true,
  anonymousMode: false,
  shareNeighborhoodOnCard: true,
  fitnessDataOptIn: true,
};

const DEFAULT_HOUSEHOLD: UserAccount['profile'] = {
  city: 'New Delhi',
  neighborhood: 'Central District',
  latitude: 28.6139,
  longitude: 77.209,
  householdSize: 3,
  hasChildren: false,
  hasSeniors: false,
  respiratorySensitivity: 'mild',
  commuteMode: 'public_transit',
  homeHeating: 'electric_heat_pump',
  hasAirPurifier: false,
  cookingFuel: 'gas',
};

const storedUserSchema = z.object({
  id: str(80).min(1),
  displayName: str(60).min(1),
  anonymousHandle: str(40).min(1),
  isDemo: z.boolean(),
  points: z.number().int().min(0).max(10_000_000),
  streakDays: z.number().int().min(0).max(100_000),
  lastCompletionDate: z.string().max(10).nullable(),
  co2SavedKg: z.number().min(0).max(10_000_000),
  completedChallengesCount: z.number().int().min(0).max(10_000_000),
  createdAt: isoDate,
  profile: householdSchema.catch(DEFAULT_HOUSEHOLD),
  preferences: preferencesSchema.catch(DEFAULT_PREFERENCES),
  privacy: privacySchema.catch(DEFAULT_PRIVACY),
});
type StoredUser = z.infer<typeof storedUserSchema>;

const healthProfileSchema = z.object({
  conditions: z.array(str(60).min(1)).max(20),
  pollutantTriggers: z.array(str(60).min(1)).max(20),
  medications: z.array(str(80).min(1)).max(20),
  additionalNotes: str(600),
});

const memoryCategory = z.enum(['condition', 'allergy_trigger', 'medication', 'lifestyle_constraint']);
const memorySchema = z.object({
  id: str(80),
  category: memoryCategory,
  fact: str(180).min(1),
  source: z.enum(['chat', 'manual']),
  createdAt: isoDate,
});

const chatSchema = z.object({
  id: str(80),
  role: z.enum(['user', 'assistant']),
  content: str(8000),
  createdAt: isoDate,
});

const challengeCategory = z.enum(['Mobility', 'Indoor Air', 'Energy & Heating', 'Community Action']);
const challengeDifficulty = z.enum(['Starter', 'Standard', 'High Impact']);
const customChallengeSchema = z.object({
  id: str(80),
  title: str(90).min(4),
  description: str(320).min(10),
  category: challengeCategory,
  difficulty: challengeDifficulty,
  points: z.number().int().min(15).max(150),
  co2SavedKg: z.number().min(0.1).max(25),
  pm25ImpactNote: str(240).min(6),
  createdAt: isoDate,
});
type StoredChallenge = z.infer<typeof customChallengeSchema>;

const completionSchema = z.object({
  challengeId: str(80),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  pointsAwarded: z.number().min(0).max(1000),
  co2SavedKg: z.number().min(0).max(100),
  title: str(90),
  createdAt: isoDate,
});

const activitySchema = z.object({
  id: str(80),
  provider: z.enum(['gpx_import', 'csv_import', 'ble_sensor', 'manual', 'sample']),
  title: str(100).min(1),
  activityType: str(40).min(1),
  durationMin: z.number().int().min(1).max(1440),
  distanceKm: z.number().min(0).max(1000),
  avgHeartRate: z.number().int().min(30).max(240).nullable(),
  outdoor: z.boolean(),
  recordedAt: isoDate,
  ambientPm25: z.number().min(0).max(2000),
  respiratoryLoadIndex: z.enum(['Low', 'Moderate', 'Elevated', 'High']),
  guidanceNote: str(600),
});

// Generated plans/advice are re-rendered as-is; check their outline and drop them if malformed.
const planSchema = z
  .object({
    id: z.string(),
    generatedAt: z.string(),
    city: z.string(),
    aqiSnapshot: z.number(),
    executiveSummary: z.string(),
    dailyRoutines: z.array(z.object({ title: z.string(), action: z.string() }).passthrough()),
    indoorHacks: z.array(z.object({ title: z.string(), steps: z.array(z.string()) }).passthrough()),
    sustainableAlternatives: z.array(z.object({ currentHabit: z.string() }).passthrough()),
    suggestedChallenge: z.object({ title: z.string(), description: z.string(), points: z.number(), co2SavedKg: z.number() }),
  })
  .passthrough();

const adviceSchema = z
  .object({
    id: z.string(),
    generatedAt: z.string(),
    city: z.string(),
    headline: z.string(),
    overallRiskNote: z.string(),
    medicationReminders: z.array(z.string()),
    triggerExposureBreakdown: z.array(z.object({ trigger: z.string(), status: z.string(), forecastNote: z.string() })),
    dayByDayForecast: z.array(
      z
        .object({ dayLabel: z.string(), verdict: z.string(), carryChecklist: z.array(z.string()), triggerAlerts: z.array(z.string()) })
        .passthrough()
    ),
    clinicalDisclaimer: z.string(),
  })
  .passthrough();

/** Keeps the valid items of an array and silently drops corrupt ones. */
function lenientArray<T extends z.ZodTypeAny>(item: T, max: number) {
  return z
    .array(z.unknown())
    .catch([])
    .transform((items) =>
      items
        .map((it) => item.safeParse(it))
        .filter((r): r is z.ZodSafeParseSuccess<z.infer<T>> => r.success)
        .map((r) => r.data)
        .slice(-max)
    );
}

const EMPTY_HEALTH: HealthConditionProfile = { conditions: [], pollutantTriggers: [], medications: [], additionalNotes: '' };

const localDataSchema = z.object({
  version: z.literal(DATA_VERSION),
  user: storedUserSchema.nullable().catch(null),
  healthProfile: healthProfileSchema.catch(EMPTY_HEALTH),
  healthMemories: lenientArray(memorySchema, MAX_HEALTH_MEMORIES),
  chat: lenientArray(chatSchema, MAX_CHAT_MESSAGES),
  plan: planSchema.nullable().catch(null),
  advice: adviceSchema.nullable().catch(null),
  customChallenges: lenientArray(customChallengeSchema, MAX_CUSTOM_CHALLENGES),
  completions: lenientArray(completionSchema, MAX_COMPLETIONS),
  activities: lenientArray(activitySchema, MAX_ACTIVITIES),
});

interface LocalData {
  version: typeof DATA_VERSION;
  user: StoredUser | null;
  healthProfile: HealthConditionProfile;
  healthMemories: HealthMemoryFact[];
  chat: ChatMessage[];
  plan: AiActionPlan | null;
  advice: PersonalizedHealthAdvice | null;
  customChallenges: StoredChallenge[];
  completions: z.infer<typeof completionSchema>[];
  activities: FitnessActivity[];
}

function emptyData(): LocalData {
  return {
    version: DATA_VERSION,
    user: null,
    healthProfile: { ...EMPTY_HEALTH },
    healthMemories: [],
    chat: [],
    plan: null,
    advice: null,
    customChallenges: [],
    completions: [],
    activities: [],
  };
}

function parseData(raw: unknown): LocalData | null {
  const parsed = localDataSchema.safeParse(raw);
  return parsed.success ? (parsed.data as unknown as LocalData) : null;
}

export const RECOVERY_KEY = 'breathewise:data:recovery';

/**
 * Before falling back to empty data, keep an untouched copy of anything we couldn't read, so a
 * later save can never silently destroy a user's history. (One copy; the first is kept.)
 */
function preserveUnreadable(raw: unknown): void {
  try {
    if (readJson<unknown>(RECOVERY_KEY) === null) writeJson(RECOVERY_KEY, { savedAt: new Date().toISOString(), raw });
  } catch {
    // storage full: nothing more we can do safely
  }
}

/** Reads the latest data from storage (always fresh, so multiple tabs stay consistent). */
function load(): LocalData {
  const raw = readJson<unknown>(DATA_KEY);
  if (!raw) return emptyData();
  const parsed = parseData(raw);
  const hadUser = typeof raw === 'object' && raw !== null && (raw as { user?: unknown }).user != null;
  if (!parsed || (hadUser && !parsed.user)) {
    console.warn('[storage] Saved data could not be fully read; a recovery copy was kept.');
    preserveUnreadable(raw);
  }
  return parsed ?? emptyData();
}

function save(data: LocalData): void {
  writeJson(DATA_KEY, data);
}

/** Load -> mutate -> save in one synchronous step (no awaits inside, so no lost updates). */
function update<T>(fn: (data: LocalData) => T): T {
  const data = load();
  const result = fn(data);
  save(data);
  return result;
}

function requireUser(data: LocalData): StoredUser {
  if (!data.user) {
    throw new ApiError('No profile found on this device. Create a profile to continue.', 401);
  }
  return data.user;
}

function toAccount(u: StoredUser): UserAccount {
  const { lastCompletionDate, ...rest } = u;
  return {
    ...rest,
    co2SavedKg: Number(u.co2SavedKg.toFixed(1)),
    streakDays: effectiveStreak(u.streakDays, lastCompletionDate),
  };
}

function firstIssue(err: z.ZodError, fallback: string): string {
  const issue = err.issues[0];
  if (!issue) return fallback;
  const field = issue.path.length > 0 ? `${String(issue.path[issue.path.length - 1])}: ` : '';
  return `${field}${issue.message}`;
}

function validate<T extends z.ZodTypeAny>(schema: T, input: unknown, fallback: string): z.infer<T> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new ApiError(firstIssue(parsed.error, fallback), 400);
  return parsed.data;
}

async function loadAirQualityFor(user: StoredUser): Promise<AirQualityData> {
  try {
    return await fetchAirQuality(user.profile.latitude, user.profile.longitude, user.profile.city);
  } catch (err) {
    const msg = err instanceof Error && /API key/i.test(err.message) ? err.message : null;
    throw new ApiError(
      msg || 'Live air quality data is temporarily unavailable, so personalized guidance cannot be generated. Please retry shortly.',
      502
    );
  }
}

function recentActivities(data: LocalData): FitnessActivity[] {
  return [...data.activities].sort((a, b) => b.recordedAt.localeCompare(a.recordedAt)).slice(0, ACTIVITIES_SHOWN);
}

function normalizeTimestamp(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number') {
    const t = new Date(value).getTime();
    if (Number.isFinite(t)) return new Date(t).toISOString();
  }
  return new Date().toISOString();
}

// ---------------------------------------------------------------------------
// Input schemas
// ---------------------------------------------------------------------------

const createProfileSchema = z.object({
  displayName: z.string().trim().min(2, 'Name must be at least 2 characters').max(60),
  cityName: z.string().trim().min(2, 'Please enter your city').max(80),
  neighborhood: z.string().trim().max(80).optional(),
});

const profileUpdateSchema = z.object({
  displayName: z.string().trim().min(2).max(60).optional(),
  profile: householdSchema
    .extend({ city: z.string().trim().min(1).max(80), neighborhood: z.string().trim().min(1).max(80) })
    .partial()
    .optional(),
  preferences: preferencesSchema.partial().optional(),
  privacy: privacySchema.partial().optional(),
});

const healthProfileInputSchema = z.object({
  conditions: z.array(z.string().trim().min(1).max(60)).max(20),
  pollutantTriggers: z.array(z.string().trim().min(1).max(60)).max(20),
  medications: z.array(z.string().trim().min(1).max(80)).max(20),
  additionalNotes: z.string().trim().max(600),
});

const manualMemorySchema = z.object({
  category: memoryCategory,
  fact: z.string().trim().min(4, 'Please enter at least 4 characters.').max(180),
});

const chatInputSchema = z.string().trim().min(2, 'Please type a question for the assistant.').max(1200);

const createChallengeSchema = z.object({
  title: z.string().trim().min(4).max(90),
  description: z.string().trim().min(10).max(320),
  category: challengeCategory,
  difficulty: challengeDifficulty,
  points: z.number().int().min(15).max(150),
  co2SavedKg: z.number().min(0.1).max(25),
  pm25ImpactNote: z.string().trim().min(6).max(240),
});

const importActivitySchema = z.object({
  provider: z.enum(['gpx_import', 'csv_import', 'ble_sensor', 'manual']),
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

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export const api = {
  /** The profile stored in this browser, or null on first visit. */
  getProfile: async (): Promise<UserAccount | null> => {
    const data = load();
    return data.user ? toAccount(data.user) : null;
  },

  createProfile: async (payload: {
    displayName: string;
    cityName: string;
    city?: CitySearchResult | null;
    neighborhood?: string;
  }): Promise<{ user: UserAccount }> => {
    const input = validate(createProfileSchema, payload, 'Invalid profile details.');
    // Resolve real coordinates so the air data matches the chosen city
    const geo = payload.city ?? (await geocodeCity(input.cityName));
    const fresh = emptyData();
    fresh.user = {
      id: newId('user_'),
      displayName: input.displayName,
      anonymousHandle: generateAnonymousHandle(),
      isDemo: false,
      points: 0,
      streakDays: 0,
      lastCompletionDate: null,
      co2SavedKg: 0,
      completedChallengesCount: 0,
      createdAt: new Date().toISOString(),
      profile: {
        ...DEFAULT_HOUSEHOLD,
        city: (geo?.name || input.cityName).slice(0, 80),
        neighborhood: input.neighborhood || 'Central District',
        latitude: geo?.latitude ?? DEFAULT_HOUSEHOLD.latitude,
        longitude: geo?.longitude ?? DEFAULT_HOUSEHOLD.longitude,
      },
      preferences: { ...DEFAULT_PREFERENCES },
      privacy: { ...DEFAULT_PRIVACY },
    };
    save(fresh);
    return { user: toAccount(fresh.user) };
  },

  /** Creates a profile pre-filled with sample activity so the app can be explored instantly. */
  createSampleProfile: async (): Promise<{ user: UserAccount }> => {
    const fresh = emptyData();
    const now = Date.now();
    fresh.user = {
      id: newId('sample_'),
      displayName: 'Alex Rivera (Sample)',
      anonymousHandle: generateAnonymousHandle(),
      isDemo: true,
      points: 185,
      streakDays: 3,
      lastCompletionDate: null,
      co2SavedKg: 7.6,
      completedChallengesCount: 3,
      createdAt: new Date().toISOString(),
      profile: {
        ...DEFAULT_HOUSEHOLD,
        neighborhood: 'South District',
        householdSize: 4,
        hasChildren: true,
        hasSeniors: true,
        commuteMode: 'car_petrol',
        hasAirPurifier: true,
      },
      preferences: { ...DEFAULT_PREFERENCES },
      privacy: { ...DEFAULT_PRIVACY },
    };
    fresh.activities = [
      {
        id: newId('act_'),
        provider: 'sample',
        title: 'Indoor Trainer Tempo Session',
        activityType: 'Indoor Cycling',
        durationMin: 38,
        distanceKm: 14.2,
        avgHeartRate: 136,
        outdoor: false,
        recordedAt: new Date(now - 3600_000 * 6).toISOString(),
        ambientPm25: 92,
        respiratoryLoadIndex: 'Low',
        guidanceNote: 'Indoor filtered setting kept respiratory particulate load minimal despite high winter haze.',
      },
      {
        id: newId('act_'),
        provider: 'sample',
        title: 'Afternoon Park Loop',
        activityType: 'Brisk Walk',
        durationMin: 28,
        distanceKm: 2.4,
        avgHeartRate: 108,
        outdoor: true,
        recordedAt: new Date(now - 3600_000 * 24).toISOString(),
        ambientPm25: 74,
        respiratoryLoadIndex: 'Elevated',
        guidanceNote: 'Elevated inhaled dose during 28 min exertion at 74 µg/m³ PM2.5. Shift outdoor walks to the lowest afternoon PM2.5 window.',
      },
    ];
    save(fresh);
    return { user: toAccount(fresh.user) };
  },

  updateProfile: async (payload: {
    displayName?: string;
    profile?: Partial<UserAccount['profile']>;
    preferences?: Partial<UserAccount['preferences']>;
    privacy?: Partial<UserAccount['privacy']>;
  }): Promise<{ user: UserAccount }> => {
    const patch = validate(profileUpdateSchema, payload, 'Invalid profile update.');
    const user = update((data) => {
      const u = requireUser(data);
      if (patch.displayName) u.displayName = patch.displayName;
      u.profile = { ...u.profile, ...(patch.profile || {}) };
      u.preferences = { ...u.preferences, ...(patch.preferences || {}) };
      u.privacy = { ...u.privacy, ...(patch.privacy || {}) };
      return u;
    });
    return { user: toAccount(user) };
  },

  searchCities: async (q: string): Promise<{ cities: CitySearchResult[] }> => {
    try {
      return { cities: await searchCities(q) };
    } catch {
      // Offline or rate limited: offer matching presets instead of failing the search box
      const needle = q.trim().toLowerCase();
      const matches = WINTER_SMOG_PRESETS.filter((c) => c.name.toLowerCase().includes(needle));
      return { cities: matches.length > 0 ? matches : WINTER_SMOG_PRESETS };
    }
  },

  getAirQuality: async (
    lat: number,
    lon: number,
    city: string,
    country = '',
    options: { force?: boolean } = {}
  ): Promise<{ airQuality: AirQualityData }> => {
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      throw new ApiError('Valid latitude and longitude are required.', 400);
    }
    try {
      return { airQuality: await fetchAirQuality(lat, lon, city.slice(0, 80) || 'Your city', country.slice(0, 80), options) };
    } catch (err) {
      const msg = err instanceof Error && /API key/i.test(err.message) ? err.message : null;
      throw new ApiError(msg || 'Live atmospheric feed temporarily unreachable. Please retry shortly.', 502);
    }
  },

  // ----- GenAI assistant ---------------------------------------------------

  getSavedPlan: async (): Promise<{ plan: AiActionPlan | null }> => ({ plan: load().plan }),

  generatePlan: async (): Promise<{ plan: AiActionPlan }> => {
    const data = load();
    const user = requireUser(data);
    const airQuality = await loadAirQualityFor(user);
    const { generateTailoredAirPlan } = await loadAi();
    const generated = await generateTailoredAirPlan(
      user.profile,
      airQuality,
      user.privacy.fitnessDataOptIn ? recentActivities(data) : [],
      data.healthProfile,
      data.healthMemories
    );
    const plan: AiActionPlan = { id: newId('plan_'), generatedAt: new Date().toISOString(), ...generated };
    update((fresh) => {
      requireUser(fresh);
      fresh.plan = plan;
    });
    return { plan };
  },

  getChatHistory: async (): Promise<{ messages: ChatMessage[] }> => ({ messages: load().chat.slice(-40) }),

  sendChatMessage: async (
    message: string
  ): Promise<{
    userMessage: ChatMessage;
    assistantMessage: ChatMessage;
    newlyRemembered: HealthMemoryFact[];
    engine: GuidanceEngine;
    fallbackReason?: string;
  }> => {
    const content = validate(chatInputSchema, message, 'Invalid message.');
    const data = load();
    const user = requireUser(data);
    const airQuality = await loadAirQualityFor(user);
    const { generateAdvisorChatReply, extractHealthMemoriesFromMessage } = await loadAi();
    const [reply, extracted] = await Promise.all([
      generateAdvisorChatReply(
        content,
        data.chat.slice(-10),
        user.profile,
        airQuality,
        user.privacy.fitnessDataOptIn ? recentActivities(data) : [],
        data.healthProfile,
        data.healthMemories
      ),
      extractHealthMemoriesFromMessage(content, data.healthMemories),
    ]);

    const now = new Date().toISOString();
    const userMessage: ChatMessage = { id: newId('msg_'), role: 'user', content, createdAt: now };
    const assistantMessage: ChatMessage = { id: newId('msg_'), role: 'assistant', content: reply.text, createdAt: now };

    // Re-read before writing: the user may have changed data while the AI was responding
    const newlyRemembered = update((fresh) => {
      requireUser(fresh);
      fresh.chat = [...fresh.chat, userMessage, assistantMessage].slice(-MAX_CHAT_MESSAGES);
      const known = new Set(fresh.healthMemories.map((m) => m.fact.toLowerCase()));
      const added: HealthMemoryFact[] = [];
      for (const item of extracted) {
        if (fresh.healthMemories.length + added.length >= MAX_HEALTH_MEMORIES) break;
        const key = item.fact.toLowerCase();
        if (known.has(key)) continue;
        known.add(key);
        added.push({ id: newId('mem_'), category: item.category, fact: item.fact, source: 'chat', createdAt: now });
      }
      fresh.healthMemories = [...added, ...fresh.healthMemories];
      return added;
    });

    return { userMessage, assistantMessage, newlyRemembered, engine: reply.engine, fallbackReason: reply.fallbackReason };
  },

  // ----- Health advisor ------------------------------------------------------

  getHealthAdvisor: async (): Promise<{
    healthProfile: HealthConditionProfile;
    memories: HealthMemoryFact[];
    advice: PersonalizedHealthAdvice | null;
  }> => {
    const data = load();
    return { healthProfile: data.healthProfile, memories: data.healthMemories, advice: data.advice };
  },

  updateHealthProfile: async (profile: HealthConditionProfile): Promise<{ healthProfile: HealthConditionProfile }> => {
    const input = validate(healthProfileInputSchema, profile, 'Invalid health profile.');
    const unique = (items: string[]) => Array.from(new Set(items));
    const next: HealthConditionProfile = {
      conditions: unique(input.conditions),
      pollutantTriggers: unique(input.pollutantTriggers),
      medications: unique(input.medications),
      additionalNotes: input.additionalNotes,
    };
    update((data) => {
      requireUser(data);
      data.healthProfile = next;
    });
    return { healthProfile: next };
  },

  addHealthMemory: async (payload: {
    category: HealthMemoryFact['category'];
    fact: string;
  }): Promise<{ memory: HealthMemoryFact; memories: HealthMemoryFact[] }> => {
    const input = validate(manualMemorySchema, payload, 'Invalid health note.');
    return update((data) => {
      requireUser(data);
      if (data.healthMemories.length >= MAX_HEALTH_MEMORIES) {
        throw new ApiError(`You can store up to ${MAX_HEALTH_MEMORIES} health notes. Delete an older one first.`, 409);
      }
      if (data.healthMemories.some((m) => m.fact.toLowerCase() === input.fact.toLowerCase())) {
        throw new ApiError('BreatheWise already remembers this health detail.', 409);
      }
      const memory: HealthMemoryFact = {
        id: newId('mem_'),
        category: input.category,
        fact: input.fact,
        source: 'manual',
        createdAt: new Date().toISOString(),
      };
      data.healthMemories = [memory, ...data.healthMemories];
      return { memory, memories: data.healthMemories };
    });
  },

  deleteHealthMemory: async (id: string): Promise<{ ok: boolean }> =>
    update((data) => {
      const before = data.healthMemories.length;
      data.healthMemories = data.healthMemories.filter((m) => m.id !== id);
      if (data.healthMemories.length === before) throw new ApiError('Health memory not found.', 404);
      return { ok: true };
    }),

  generateHealthRecommendations: async (): Promise<{ advice: PersonalizedHealthAdvice }> => {
    const data = load();
    const user = requireUser(data);
    const airQuality = await loadAirQualityFor(user);
    const { generatePersonalizedHealthAdvice } = await loadAi();
    const generated = await generatePersonalizedHealthAdvice(user.profile, data.healthProfile, data.healthMemories, airQuality);
    const advice: PersonalizedHealthAdvice = { id: newId('advice_'), generatedAt: new Date().toISOString(), ...generated };
    update((fresh) => {
      requireUser(fresh);
      fresh.advice = advice;
    });
    return { advice };
  },

  // ----- Challenges & leaderboard ------------------------------------------

  getChallenges: async (): Promise<{ challenges: ChallengeItem[] }> => {
    const data = load();
    const today = localDateString();
    const decorate = (c: Omit<ChallengeItem, 'isCustom' | 'completedToday' | 'totalCompletions'>, isCustom: boolean): ChallengeItem => ({
      id: c.id,
      title: c.title,
      description: c.description,
      category: c.category,
      difficulty: c.difficulty,
      points: c.points,
      co2SavedKg: c.co2SavedKg,
      pm25ImpactNote: c.pm25ImpactNote,
      isCustom,
      completedToday: data.completions.some((x) => x.challengeId === c.id && x.date === today),
      totalCompletions: data.completions.filter((x) => x.challengeId === c.id).length,
    });
    const custom = [...data.customChallenges].reverse().map((c) => decorate(c, true));
    const seeded = [...DEFAULT_CHALLENGES].sort((a, b) => b.points - a.points).map((c) => decorate(c, false));
    return { challenges: [...custom, ...seeded] };
  },

  createChallenge: async (payload: {
    title: string;
    description: string;
    category: ChallengeItem['category'];
    difficulty: ChallengeItem['difficulty'];
    points: number;
    co2SavedKg: number;
    pm25ImpactNote: string;
  }): Promise<{ challenge: ChallengeItem }> => {
    const input = validate(createChallengeSchema, payload, 'Invalid challenge fields.');
    return update((data) => {
      requireUser(data);
      if (data.customChallenges.length >= MAX_CUSTOM_CHALLENGES) {
        throw new ApiError(`You can keep up to ${MAX_CUSTOM_CHALLENGES} custom challenges. Remove one to add another.`, 409);
      }
      const stored: StoredChallenge = { id: newId('custom-'), ...input, createdAt: new Date().toISOString() };
      data.customChallenges.push(stored);
      return { challenge: { ...input, id: stored.id, isCustom: true, completedToday: false, totalCompletions: 0 } };
    });
  },

  deleteChallenge: async (id: string): Promise<{ ok: boolean }> =>
    update((data) => {
      const before = data.customChallenges.length;
      data.customChallenges = data.customChallenges.filter((c) => c.id !== id);
      if (data.customChallenges.length === before) throw new ApiError('Custom challenge not found.', 404);
      return { ok: true };
    }),

  completeChallenge: async (id: string): Promise<{ user: UserAccount; awardedPoints: number; co2SavedKg: number }> =>
    update((data) => {
      const user = requireUser(data);
      const challenge = data.customChallenges.find((c) => c.id === id) || DEFAULT_CHALLENGES.find((c) => c.id === id);
      if (!challenge) throw new ApiError('Challenge not found.', 404);
      const today = localDateString();
      if (data.completions.some((c) => c.challengeId === id && c.date === today)) {
        throw new ApiError('You have already logged this challenge today.', 409);
      }
      data.completions = [
        ...data.completions,
        {
          challengeId: id,
          date: today,
          pointsAwarded: challenge.points,
          co2SavedKg: challenge.co2SavedKg,
          title: challenge.title.slice(0, 90),
          createdAt: new Date().toISOString(),
        },
      ].slice(-MAX_COMPLETIONS);
      user.streakDays = nextStreak(user.streakDays, user.lastCompletionDate);
      user.lastCompletionDate = today;
      user.points += challenge.points;
      user.co2SavedKg = Number((user.co2SavedKg + challenge.co2SavedKg).toFixed(2));
      user.completedChallengesCount += 1;
      return { user: toAccount(user), awardedPoints: challenge.points, co2SavedKg: challenge.co2SavedKg };
    }),

  getLeaderboard: async (
    scope: 'global' | 'city'
  ): Promise<{
    entries: LeaderboardEntry[];
    currentUserRank: number | null;
    optedIn: boolean;
    communityTotalCo2Kg: number;
    communityTotalChallenges: number;
  }> => {
    const data = load();
    const user = requireUser(data);
    const account = toAccount(user);
    const rows: Array<Omit<LeaderboardEntry, 'rank'>> = COMMUNITY_PEERS.map((p) => ({ ...p, isCurrentUser: false }));
    if (user.privacy.leaderboardOptIn) {
      const anon = user.privacy.anonymousMode;
      rows.push({
        publicName: anon ? user.anonymousHandle : user.displayName,
        neighborhood: anon ? 'Private District' : user.profile.neighborhood,
        city: user.profile.city,
        points: user.points,
        co2SavedKg: account.co2SavedKg,
        completedChallenges: user.completedChallengesCount,
        streakDays: account.streakDays,
        isCurrentUser: true,
        isAnonymous: anon,
      });
    }
    const filtered =
      scope === 'city' ? rows.filter((r) => r.city.toLowerCase() === user.profile.city.toLowerCase()) : rows;
    // Ties keep the current user above peers with the same score
    filtered.sort((a, b) => b.points - a.points || b.co2SavedKg - a.co2SavedKg || Number(b.isCurrentUser) - Number(a.isCurrentUser));
    const entries = filtered.map((e, i) => ({ rank: i + 1, ...e }));
    return {
      entries,
      currentUserRank: entries.find((e) => e.isCurrentUser)?.rank ?? null,
      optedIn: user.privacy.leaderboardOptIn,
      communityTotalCo2Kg: Number(entries.reduce((s, e) => s + e.co2SavedKg, 0).toFixed(1)),
      communityTotalChallenges: entries.reduce((s, e) => s + e.completedChallenges, 0),
    };
  },

  // ----- Fitness --------------------------------------------------------------

  getFitnessStatus: async (): Promise<{ activities: FitnessActivity[] }> => ({ activities: recentActivities(load()) }),

  importFitnessActivity: async (payload: {
    provider: 'gpx_import' | 'csv_import' | 'ble_sensor' | 'manual';
    title: string;
    activityType: string;
    durationMin: number;
    distanceKm: number;
    avgHeartRate: number | null;
    outdoor: boolean;
    recordedAt?: string;
  }): Promise<{ activities: FitnessActivity[] }> => {
    const input = validate(importActivitySchema, payload, 'Invalid workout entry.');
    const user = requireUser(load());
    let pm25 = 42; // conservative estimate if live data is briefly unreachable
    try {
      pm25 = (await fetchAirQuality(user.profile.latitude, user.profile.longitude, user.profile.city)).current.pm25;
    } catch {
      // keep estimate
    }
    const load_ = computeRespiratoryLoad(pm25, input.outdoor, input.durationMin, input.avgHeartRate);
    return update((data) => {
      requireUser(data);
      data.activities = [
        ...data.activities,
        {
          id: newId('act_'),
          provider: input.provider,
          title: input.title,
          activityType: input.activityType,
          durationMin: input.durationMin,
          distanceKm: Number(input.distanceKm.toFixed(2)),
          avgHeartRate: input.avgHeartRate,
          outdoor: input.outdoor,
          recordedAt: normalizeTimestamp(input.recordedAt ?? Date.now()),
          ambientPm25: pm25,
          respiratoryLoadIndex: load_.index,
          guidanceNote: load_.note,
        },
      ]
        .sort((a, b) => a.recordedAt.localeCompare(b.recordedAt))
        .slice(-MAX_ACTIVITIES);
      return { activities: recentActivities(data) };
    });
  },

  deleteFitnessActivity: async (id: string): Promise<{ ok: boolean }> =>
    update((data) => {
      const before = data.activities.length;
      data.activities = data.activities.filter((a) => a.id !== id);
      if (data.activities.length === before) throw new ApiError('Workout record not found.', 404);
      return { ok: true };
    }),

  // ----- Privacy & data portability ----------------------------------------

  /** Full backup of this browser's BreatheWise data (API keys are never included). */
  exportPrivacyData: async (): Promise<Record<string, unknown>> => {
    const recovery = readJson<unknown>(RECOVERY_KEY);
    return {
      app: 'BreatheWise',
      exportedAt: new Date().toISOString(),
      data: load(),
      ...(recovery ? { unreadableDataRecovered: recovery } : {}),
    };
  },

  /** Restores a backup produced by exportPrivacyData, replacing data in this browser. */
  importPrivacyData: async (raw: unknown): Promise<{ user: UserAccount }> => {
    const candidate =
      raw && typeof raw === 'object' && 'data' in (raw as Record<string, unknown>) ? (raw as { data: unknown }).data : raw;
    const parsed = parseData(candidate);
    if (!parsed || !parsed.user) {
      throw new ApiError('This file is not a valid BreatheWise backup.', 400);
    }
    save(parsed);
    return { user: toAccount(parsed.user) };
  },

  clearChatHistory: async (): Promise<{ ok: boolean }> =>
    update((data) => {
      data.chat = [];
      return { ok: true };
    }),

  /** Erases the profile and all records from this browser; optionally the saved API keys too. */
  deleteAllData: async (options: { includeKeys?: boolean } = {}): Promise<{ ok: boolean }> => {
    removeKey(DATA_KEY);
    removeKey(RECOVERY_KEY);
    if (options.includeKeys) {
      removeKey(SETTINGS_KEY);
      resetStorageState();
      reloadSettings(); // notify listeners that the keys are gone
    }
    return { ok: true };
  },
};

export function formatTemp(tempC: number, unit: WorkspacePreferences['tempUnit']): string {
  if (unit === 'f') {
    return `${Math.round((tempC * 9) / 5 + 32)}°F`;
  }
  return `${tempC.toFixed(1)}°C`;
}

export function formatDistance(km: number, unit: WorkspacePreferences['distanceUnit']): string {
  if (unit === 'mi') {
    return `${(km * 0.621371).toFixed(1)} mi`;
  }
  return `${km.toFixed(1)} km`;
}

export function formatSpeed(kmh: number, unit: WorkspacePreferences['distanceUnit']): string {
  if (unit === 'mi') {
    return `${(kmh * 0.621371).toFixed(1)} mph`;
  }
  return `${kmh.toFixed(1)} km/h`;
}

export function getRiskStyle(level: AirQualityData['riskLevel']): {
  textClass: string;
  surfaceClass: string;
  barColor: string;
  summary: string;
} {
  switch (level) {
    case 'Good':
      return {
        textClass: 'text-emerald-700 dark:text-emerald-400',
        surfaceClass: 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-900',
        barColor: '#16a34a',
        summary: 'Clean dispersion conditions. Normal outdoor movement and natural ventilation are safe.',
      };
    case 'Moderate':
      return {
        textClass: 'text-amber-700 dark:text-amber-400',
        surfaceClass: 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900',
        barColor: '#d97706',
        summary: 'Acceptable overall; sensitive individuals should avoid vigorous roadside exercise.',
      };
    case 'Sensitive':
      return {
        textClass: 'text-orange-700 dark:text-orange-400',
        surfaceClass: 'bg-orange-50 dark:bg-orange-950/40 border-orange-200 dark:border-orange-900',
        barColor: '#ea580c',
        summary: 'Children, older adults, and asthma households should shorten outdoor exertion and run filtration.',
      };
    case 'Unhealthy':
      return {
        textClass: 'text-rose-700 dark:text-rose-400',
        surfaceClass: 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-900',
        barColor: '#dc2626',
        summary: 'Winter haze spike. Shift cardio indoors, keep windows sealed during peaks, and cut idling.',
      };
    case 'Very Unhealthy':
      return {
        textClass: 'text-red-800 dark:text-red-400',
        surfaceClass: 'bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-900',
        barColor: '#b91c1c',
        summary: 'Severe smog alert. Wear sealed N95/FFP2 masks outdoors and run HEPA filtration continuously.',
      };
    case 'Hazardous':
      return {
        textClass: 'text-red-900 dark:text-red-300',
        surfaceClass: 'bg-red-100 dark:bg-red-950/70 border-red-300 dark:border-red-800',
        barColor: '#991b1b',
        summary: 'Emergency air episode. Stay indoors in filtered rooms and postpone non-essential trips.',
      };
  }
}
