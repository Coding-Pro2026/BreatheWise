import type {
  AirQualityData,
  AiActionPlan,
  AuthConfigStatus,
  ChallengeItem,
  ChatMessage,
  CitySearchResult,
  FitnessActivity,
  FitnessConnection,
  GuidanceEngine,
  HealthConditionProfile,
  HealthMemoryFact,
  LeaderboardEntry,
  PersonalizedHealthAdvice,
  UserAccount,
  WorkspacePreferences,
} from '../types';

// Strictly in-memory session bearer token (never stored in localStorage/sessionStorage)
let inMemoryToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
}

/** Registers a callback fired when an authenticated request is rejected (expired/revoked session). */
export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export class ApiError extends Error {
  status: number;
  details?: Record<string, unknown>;

  constructor(message: string, status: number, details?: Record<string, unknown>) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  const sentToken = inMemoryToken;
  if (sentToken) {
    headers.set('Authorization', `Bearer ${sentToken}`);
  }

  let response: Response;
  try {
    response = await fetch(url, {
      ...options,
      headers,
    });
  } catch {
    throw new ApiError('Network error: unable to reach BreatheWise. Check your connection and try again.', 0);
  }

  const isJson = response.headers.get('content-type')?.includes('application/json');
  let data: any = null;
  if (isJson) {
    try {
      data = await response.json();
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    // A rejected session token means the session expired or was revoked elsewhere
    if (response.status === 401 && sentToken && sentToken === inMemoryToken && unauthorizedHandler) {
      unauthorizedHandler();
    }
    const message =
      (data && typeof data.error === 'string' && data.error) ||
      (response.status === 429
        ? 'Too many requests. Please wait a moment and try again.'
        : `Request failed with status ${response.status}`);
    throw new ApiError(message, response.status, data || undefined);
  }

  return data as T;
}

export const api = {
  getAuthConfig: () => request<AuthConfigStatus>('/api/auth/config'),

  loginDemo: () =>
    request<{ token: string; user: UserAccount }>('/api/auth/demo', {
      method: 'POST',
    }),

  register: (payload: {
    email: string;
    password: string;
    displayName: string;
    city?: string;
    neighborhood?: string;
  }) =>
    request<{ token: string; user: UserAccount }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  login: (payload: { email: string; password: string }) =>
    request<{ token: string; user: UserAccount }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  getMe: () => request<{ user: UserAccount }>('/api/auth/me'),

  getGoogleAuthUrl: () => request<{ url: string }>('/api/auth/google/url'),

  exchangeOAuthCode: (exchangeCode: string) =>
    request<{ token: string }>('/api/auth/exchange', {
      method: 'POST',
      body: JSON.stringify({ exchangeCode }),
    }),

  updateProfile: (payload: {
    displayName?: string;
    profile?: Partial<UserAccount['profile']>;
    preferences?: Partial<UserAccount['preferences']>;
    privacy?: Partial<UserAccount['privacy']>;
  }) =>
    request<{ user: UserAccount }>('/api/profile', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  exportPrivacyData: () => request<Record<string, unknown>>('/api/privacy/export'),

  clearChatHistory: () => request<{ ok: boolean }>('/api/privacy/chat', { method: 'DELETE' }),

  deleteAccount: () => request<{ ok: boolean }>('/api/privacy/account', { method: 'DELETE' }),

  searchCities: (q: string) =>
    request<{ cities: CitySearchResult[] }>(`/api/air-quality/cities?q=${encodeURIComponent(q)}`),

  getAirQuality: (lat: number, lon: number, city: string, country = '') =>
    request<{ airQuality: AirQualityData }>(
      `/api/air-quality?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}&city=${encodeURIComponent(city)}&country=${encodeURIComponent(country)}`
    ),

  getSavedPlan: () => request<{ plan: AiActionPlan | null }>('/api/assistant/plan'),

  generatePlan: () =>
    request<{ plan: AiActionPlan }>('/api/assistant/plan', {
      method: 'POST',
    }),

  getChatHistory: () => request<{ messages: ChatMessage[] }>('/api/assistant/chat'),

  sendChatMessage: (message: string) =>
    request<{
      userMessage: ChatMessage;
      assistantMessage: ChatMessage;
      newlyRemembered: HealthMemoryFact[];
      engine?: GuidanceEngine;
    }>('/api/assistant/chat', {
      method: 'POST',
      body: JSON.stringify({ message }),
    }),

  getHealthAdvisor: () =>
    request<{
      healthProfile: HealthConditionProfile;
      memories: HealthMemoryFact[];
      advice: PersonalizedHealthAdvice | null;
    }>('/api/health-advisor'),

  updateHealthProfile: (profile: HealthConditionProfile) =>
    request<{ healthProfile: HealthConditionProfile }>('/api/health-advisor/profile', {
      method: 'PUT',
      body: JSON.stringify(profile),
    }),

  addHealthMemory: (payload: { category: HealthMemoryFact['category']; fact: string }) =>
    request<{ memory: HealthMemoryFact; memories: HealthMemoryFact[] }>(
      '/api/health-advisor/memories',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  deleteHealthMemory: (id: string) =>
    request<{ ok: boolean }>(`/api/health-advisor/memories/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  generateHealthRecommendations: () =>
    request<{ advice: PersonalizedHealthAdvice }>('/api/health-advisor/recommendations', {
      method: 'POST',
    }),

  getChallenges: () => request<{ challenges: ChallengeItem[] }>('/api/challenges'),

  createChallenge: (payload: {
    title: string;
    description: string;
    category: ChallengeItem['category'];
    difficulty: ChallengeItem['difficulty'];
    points: number;
    co2SavedKg: number;
    pm25ImpactNote: string;
  }) =>
    request<{ challenge: ChallengeItem }>('/api/challenges', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteChallenge: (id: string) =>
    request<{ ok: boolean }>(`/api/challenges/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  completeChallenge: (id: string) =>
    request<{ user: UserAccount; awardedPoints: number; co2SavedKg: number }>(
      `/api/challenges/${encodeURIComponent(id)}/complete`,
      { method: 'POST' }
    ),

  getLeaderboard: (scope: 'global' | 'city') =>
    request<{
      entries: LeaderboardEntry[];
      currentUserRank: number | null;
      optedIn: boolean;
      communityTotalCo2Kg: number;
      communityTotalChallenges: number;
    }>(`/api/leaderboard?scope=${scope}`),

  getFitnessStatus: () =>
    request<{ connections: FitnessConnection[]; activities: FitnessActivity[] }>('/api/fitness/status'),

  getFitnessOAuthUrl: (provider: 'strava' | 'fitbit') =>
    request<{ url: string }>(`/api/fitness/${provider}/url`),

  syncFitnessProvider: (provider: 'strava' | 'fitbit') =>
    request<{ importedCount: number; activities: FitnessActivity[] }>(`/api/fitness/${provider}/sync`, {
      method: 'POST',
    }),

  disconnectFitnessProvider: (provider: 'strava' | 'fitbit') =>
    request<{ ok: boolean }>(`/api/fitness/${provider}`, { method: 'DELETE' }),

  importFitnessActivity: (payload: {
    provider: 'gpx_import' | 'ble_sensor' | 'manual';
    title: string;
    activityType: string;
    durationMin: number;
    distanceKm: number;
    avgHeartRate: number | null;
    outdoor: boolean;
    recordedAt?: string;
  }) =>
    request<{ activities: FitnessActivity[] }>('/api/fitness/import', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteFitnessActivity: (id: string) =>
    request<{ ok: boolean }>(`/api/fitness/activities/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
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

/** Only accept window messages from our own origin (OAuth popups are served by this app). */
export function isTrustedWindowMessage(event: MessageEvent): boolean {
  return event.origin === window.location.origin;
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
