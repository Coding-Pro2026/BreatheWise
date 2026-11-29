/**
 * Zod schemas and defaults for the data BreatheWise stores in the browser. Every load and
 * backup import is validated against these, and corrupt items are dropped instead of crashing.
 */
import { z } from 'zod';
import type { AiActionPlan, ChatMessage, FitnessActivity, HealthConditionProfile, HealthMemoryFact, PersonalizedHealthAdvice, UserAccount, WorkspacePreferences } from '../types';

z.config({ jitless: true });

export const DATA_VERSION = 1;

export const MAX_CHAT_MESSAGES = 200;
export const MAX_HEALTH_MEMORIES = 100;
export const MAX_CUSTOM_CHALLENGES = 30;
export const MAX_ACTIVITIES = 200;
export const MAX_COMPLETIONS = 3000;
export const ACTIVITIES_SHOWN = 50;

// ---------------------------------------------------------------------------
// Stored data schema (validated on every load and on backup import)
// ---------------------------------------------------------------------------

export const str = (max: number) => z.string().max(max);
export const isoDate = z.string().max(40);

export const householdSchema = z.object({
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

export const preferencesSchema = z.object({
  theme: z.enum(['light', 'dark']),
  accent: z.enum(['teal', 'nordic', 'pine', 'amber']),
  density: z.enum(['comfortable', 'compact']),
  aqiScale: z.enum(['us', 'eu']),
  tempUnit: z.enum(['c', 'f']),
  distanceUnit: z.enum(['km', 'mi']),
  reducedMotion: z.boolean(),
});

export const privacySchema = z.object({
  leaderboardOptIn: z.boolean(),
  anonymousMode: z.boolean(),
  shareNeighborhoodOnCard: z.boolean(),
  fitnessDataOptIn: z.boolean(),
});

export const DEFAULT_PREFERENCES: WorkspacePreferences = {
  theme: 'light',
  accent: 'teal',
  density: 'comfortable',
  aqiScale: 'us',
  tempUnit: 'c',
  distanceUnit: 'km',
  reducedMotion: false,
};

export const DEFAULT_PRIVACY: UserAccount['privacy'] = {
  leaderboardOptIn: true,
  anonymousMode: false,
  shareNeighborhoodOnCard: true,
  fitnessDataOptIn: true,
};

export const DEFAULT_HOUSEHOLD: UserAccount['profile'] = {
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

export const storedUserSchema = z.object({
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
export type StoredUser = z.infer<typeof storedUserSchema>;

export const healthProfileSchema = z.object({
  conditions: z.array(str(60).min(1)).max(20),
  pollutantTriggers: z.array(str(60).min(1)).max(20),
  medications: z.array(str(80).min(1)).max(20),
  additionalNotes: str(600),
});

export const memoryCategory = z.enum(['condition', 'allergy_trigger', 'medication', 'lifestyle_constraint']);
export const memorySchema = z.object({
  id: str(80),
  category: memoryCategory,
  fact: str(180).min(1),
  source: z.enum(['chat', 'manual']),
  createdAt: isoDate,
});

export const chatSchema = z.object({
  id: str(80),
  role: z.enum(['user', 'assistant']),
  content: str(8000),
  createdAt: isoDate,
});

export const challengeCategory = z.enum(['Mobility', 'Indoor Air', 'Energy & Heating', 'Community Action']);
export const challengeDifficulty = z.enum(['Starter', 'Standard', 'High Impact']);
export const customChallengeSchema = z.object({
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
export type StoredChallenge = z.infer<typeof customChallengeSchema>;

export const completionSchema = z.object({
  challengeId: str(80),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  pointsAwarded: z.number().min(0).max(1000),
  co2SavedKg: z.number().min(0).max(100),
  title: str(90),
  createdAt: isoDate,
});

export const activitySchema = z.object({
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
export const planSchema = z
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

export const adviceSchema = z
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
export function lenientArray<T extends z.ZodTypeAny>(item: T, max: number) {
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

export const EMPTY_HEALTH: HealthConditionProfile = { conditions: [], pollutantTriggers: [], medications: [], additionalNotes: '' };

export const localDataSchema = z.object({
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

export interface LocalData {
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

export function emptyData(): LocalData {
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

export function parseData(raw: unknown): LocalData | null {
  const parsed = localDataSchema.safeParse(raw);
  return parsed.success ? (parsed.data as unknown as LocalData) : null;
}
