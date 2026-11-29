export type AccentTheme = 'teal' | 'nordic' | 'pine' | 'amber';
export type LayoutDensity = 'comfortable' | 'compact';
export type AqiScale = 'us' | 'eu';
export type TempUnit = 'c' | 'f';
export type DistanceUnit = 'km' | 'mi';

export interface WorkspacePreferences {
  theme: 'light' | 'dark';
  accent: AccentTheme;
  density: LayoutDensity;
  aqiScale: AqiScale;
  tempUnit: TempUnit;
  distanceUnit: DistanceUnit;
  reducedMotion: boolean;
}

export interface PrivacySettings {
  leaderboardOptIn: boolean;
  anonymousMode: boolean;
  shareNeighborhoodOnCard: boolean;
  fitnessDataOptIn: boolean;
}

export interface HouseholdProfile {
  city: string;
  neighborhood: string;
  latitude: number;
  longitude: number;
  householdSize: number;
  hasChildren: boolean;
  hasSeniors: boolean;
  respiratorySensitivity: 'none' | 'mild' | 'asthma_copd';
  commuteMode: 'car_petrol' | 'car_ev' | 'public_transit' | 'bicycle_walk' | 'remote';
  homeHeating: 'gas_furnace' | 'wood_stove' | 'electric_heat_pump' | 'district_heating';
  hasAirPurifier: boolean;
  cookingFuel: 'gas' | 'induction_electric' | 'biomass';
}

/** A local, browser-stored profile (BreatheWise has no server accounts). */
export interface UserAccount {
  id: string;
  displayName: string;
  anonymousHandle: string;
  /** True for the "explore with sample data" profile. */
  isDemo: boolean;
  points: number;
  streakDays: number;
  co2SavedKg: number;
  completedChallengesCount: number;
  createdAt: string;
  profile: HouseholdProfile;
  preferences: WorkspacePreferences;
  privacy: PrivacySettings;
}

export interface HourlyAirPoint {
  time: string;
  hourLabel: string;
  dateLabel?: string;
  pm25: number;
  pm10: number;
  usAqi: number;
  euAqi: number;
  no2: number;
  ozone: number;
  so2?: number;
  windSpeedKmh?: number;
}

export interface DailyAirTrend {
  date: string;
  dayLabel: string;
  isForecast: boolean;
  avgPm25: number;
  maxPm25: number;
  minPm25: number;
  avgPm10: number;
  avgUsAqi: number;
  maxUsAqi: number;
  avgEuAqi: number;
  avgNo2: number;
  avgOzone: number;
  dominantPollutant: 'PM2.5' | 'PM10' | 'NO₂' | 'Ozone';
  riskLevel: 'Good' | 'Moderate' | 'Sensitive' | 'Unhealthy' | 'Very Unhealthy' | 'Hazardous';
}

export interface AirTrendSummary {
  direction: 'Improving' | 'Worsening' | 'Stable';
  pm25DeltaPct: number;
  whoPm25Ratio: number;
  peakHourLabel: string;
  peakPm25: number;
  cleanestHourLabel: string;
  cleanestPm25: number;
}

export interface AirQualityData {
  city: string;
  country: string;
  latitude: number;
  longitude: number;
  fetchedAt: string;
  current: {
    usAqi: number;
    euAqi: number;
    pm25: number;
    pm10: number;
    no2: number;
    so2: number;
    ozone: number;
    co: number;
    temperatureC: number;
    humidityPct: number;
    windSpeedKmh: number;
  };
  riskLevel: 'Good' | 'Moderate' | 'Sensitive' | 'Unhealthy' | 'Very Unhealthy' | 'Hazardous';
  bestVentilationWindow: {
    startHour: string;
    endHour: string;
    avgPm25: number;
    guidance: string;
  };
  hourly: HourlyAirPoint[];
  hourly48: HourlyAirPoint[];
  dailyTrends: DailyAirTrend[];
  trendSummary: AirTrendSummary;
}

export interface CitySearchResult {
  name: string;
  admin1?: string;
  country: string;
  latitude: number;
  longitude: number;
}

/** Which engine produced a generated response: the Gemini model or the built-in rule-based advisor. */
export type GuidanceEngine = 'gemini' | 'offline';

export interface AiDailyRoutine {
  timeWindow: string;
  title: string;
  action: string;
  lowEmissionSwap: string;
  exposureReductionPct: number;
  co2SavedKg: number;
  directImpactExplanation: string;
}

export interface AiIndoorHack {
  title: string;
  costTier: 'Free' | 'Budget' | 'Moderate';
  difficulty: 'Easy' | 'Medium';
  steps: string[];
  scienceExplanation: string;
  estimatedPm25Drop: string;
}

export interface AiSustainableAlternative {
  currentHabit: string;
  sustainableAlternative: string;
  monthlyCo2SavedKg: number;
  communityImpact: string;
}

export interface AiActionPlan {
  id: string;
  generatedAt: string;
  city: string;
  aqiSnapshot: number;
  executiveSummary: string;
  dailyRoutines: AiDailyRoutine[];
  indoorHacks: AiIndoorHack[];
  sustainableAlternatives: AiSustainableAlternative[];
  suggestedChallenge: {
    title: string;
    description: string;
    points: number;
    co2SavedKg: number;
  };
  engine?: GuidanceEngine;
  /** Why built-in guidance was used instead of Gemini (missing key, rejected key, quota...). */
  fallbackReason?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
}

export interface ChallengeItem {
  id: string;
  title: string;
  description: string;
  category: 'Mobility' | 'Indoor Air' | 'Energy & Heating' | 'Community Action';
  difficulty: 'Starter' | 'Standard' | 'High Impact';
  points: number;
  co2SavedKg: number;
  pm25ImpactNote: string;
  isCustom: boolean;
  completedToday: boolean;
  totalCompletions: number;
}

export interface LeaderboardEntry {
  rank: number;
  publicName: string;
  neighborhood: string;
  city: string;
  points: number;
  co2SavedKg: number;
  completedChallenges: number;
  streakDays: number;
  isCurrentUser: boolean;
  isAnonymous: boolean;
}

export interface FitnessActivity {
  id: string;
  provider: 'gpx_import' | 'csv_import' | 'ble_sensor' | 'manual' | 'sample';
  title: string;
  activityType: string;
  durationMin: number;
  distanceKm: number;
  avgHeartRate: number | null;
  outdoor: boolean;
  recordedAt: string;
  ambientPm25: number;
  respiratoryLoadIndex: 'Low' | 'Moderate' | 'Elevated' | 'High';
  guidanceNote: string;
}

export interface HealthConditionProfile {
  conditions: string[];
  pollutantTriggers: string[];
  medications: string[];
  additionalNotes: string;
}

export interface HealthMemoryFact {
  id: string;
  category: 'condition' | 'allergy_trigger' | 'medication' | 'lifestyle_constraint';
  fact: string;
  source: 'chat' | 'manual';
  createdAt: string;
}

export interface HealthDayAdvisory {
  date: string;
  dayLabel: string;
  verdict: 'Safe' | 'Caution' | 'Avoid Outdoors';
  summary: string;
  carryChecklist: string[];
  avoidWindow: string;
  triggerAlerts: string[];
  indoorAlternative: string;
}

export interface PersonalizedHealthAdvice {
  id: string;
  generatedAt: string;
  city: string;
  headline: string;
  overallRiskNote: string;
  medicationReminders: string[];
  triggerExposureBreakdown: Array<{
    trigger: string;
    status: 'Low' | 'Elevated' | 'High';
    forecastNote: string;
  }>;
  dayByDayForecast: HealthDayAdvisory[];
  clinicalDisclaimer: string;
  engine?: GuidanceEngine;
  fallbackReason?: string;
}

/** User-supplied keys and model choice (bring-your-own-key). Stored only in this browser. */
export interface AppSettings {
  geminiApiKey: string;
  geminiModel: string;
  openMeteoApiKey: string;
  /** Persist keys in localStorage; when false they live only in memory for this tab. */
  rememberKeys: boolean;
}

