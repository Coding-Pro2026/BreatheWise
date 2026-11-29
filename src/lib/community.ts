/**
 * Built-in community content: shared starter challenges, the reference community the
 * leaderboard ranks against, and exertion-vs-smog scoring for workouts.
 */
import type { ChallengeItem, FitnessActivity } from '../types';

export type SeedChallenge = Omit<ChallengeItem, 'isCustom' | 'completedToday' | 'totalCompletions'>;

export const DEFAULT_CHALLENGES: SeedChallenge[] = [
  {
    id: 'ch-no-idle-dropoff',
    title: 'Zero-Idling School & Errand Run',
    description: 'Turn off the engine whenever parked for more than 30 seconds during morning drop-offs and winter warm-ups.',
    category: 'Mobility',
    difficulty: 'Starter',
    points: 45,
    co2SavedKg: 1.4,
    pm25ImpactNote: 'Cuts localized curb-level NO2 and ultra-fine exhaust particles around children by up to 40%.',
  },
  {
    id: 'ch-ventilation-window',
    title: 'Timed Low-PM2.5 Ventilation Flush',
    description: 'Cross-ventilate your home for 15 minutes exclusively during today’s lowest outdoor PM2.5 afternoon window, then seal drafts.',
    category: 'Indoor Air',
    difficulty: 'Starter',
    points: 40,
    co2SavedKg: 0.3,
    pm25ImpactNote: 'Flushes indoor CO2 and VOCs while avoiding peak morning inversion smog spikes.',
  },
  {
    id: 'ch-transit-cycle-swap',
    title: 'Clean Commute Swap (Transit, Walk, or E-Bike)',
    description: 'Replace at least one solo petrol/diesel urban trip with metro, bus, carpool, or protected walking/cycling.',
    category: 'Mobility',
    difficulty: 'High Impact',
    points: 90,
    co2SavedKg: 3.8,
    pm25ImpactNote: 'Prevents tailpipe PM2.5 and tire/brake particulate emissions across congested winter corridors.',
  },
  {
    id: 'ch-clean-cooking-hood',
    title: 'High-Capture Clean Cooking Session',
    description: 'Cook on back burners with the exhaust hood vented outdoors or switch to induction/electric kettle + lid cooking.',
    category: 'Indoor Air',
    difficulty: 'Standard',
    points: 55,
    co2SavedKg: 0.9,
    pm25ImpactNote: 'Lowers indoor kitchen PM2.5 and nitrogen dioxide bursts by 55% to 75%.',
  },
  {
    id: 'ch-hepa-filter-audit',
    title: 'HEPA & Door-Seal Indoor Check',
    description: 'Inspect purifier pre-filters, vacuum dust with a damp microfiber cloth instead of dry sweeping, and seal hallway door gaps.',
    category: 'Indoor Air',
    difficulty: 'Standard',
    points: 60,
    co2SavedKg: 0.4,
    pm25ImpactNote: 'Maintains 99.97% fine-particulate capture efficiency and stops resuspended settled dust.',
  },
  {
    id: 'ch-thermostat-setback',
    title: '1°C Winter Heating Optimization',
    description: 'Lower home space heating by 1°C overnight or shift laundry/dishwashing to off-peak clean-grid hours.',
    category: 'Energy & Heating',
    difficulty: 'Standard',
    points: 65,
    co2SavedKg: 2.6,
    pm25ImpactNote: 'Reduces peak winter thermal power-plant load and neighborhood residential combustion emissions.',
  },
  {
    id: 'ch-indoor-cardio-shift',
    title: 'Smog-Safe Indoor Movement Session',
    description: 'When outdoor AQI exceeds 150, move high-intensity cardio indoors near filtered air instead of running roadside.',
    category: 'Indoor Air',
    difficulty: 'Starter',
    points: 50,
    co2SavedKg: 0.2,
    pm25ImpactNote: 'Avoids 5x to 8x elevated deep-lung PM2.5 deposition during heavy aerobic breathing.',
  },
  {
    id: 'ch-neighborhood-carpool',
    title: 'Organize a 3-Family Neighborhood Carpool',
    description: 'Coordinate a shared commute or grocery run with neighbors to take two winter cold-start engines off the street.',
    category: 'Community Action',
    difficulty: 'High Impact',
    points: 110,
    co2SavedKg: 5.2,
    pm25ImpactNote: 'Eliminates high-emission cold-start catalytic converter warm-up cycles across your block.',
  },
];

export interface CommunityPeer {
  publicName: string;
  neighborhood: string;
  city: string;
  points: number;
  co2SavedKg: number;
  completedChallenges: number;
  streakDays: number;
  isAnonymous: boolean;
}

/** Reference community members the local leaderboard ranks you against. */
export const COMMUNITY_PEERS: CommunityPeer[] = [
  { publicName: 'Ananya Mehta', neighborhood: 'South District', city: 'New Delhi', points: 840, co2SavedKg: 41.2, completedChallenges: 14, streakDays: 12, isAnonymous: false },
  { publicName: 'ClearSky-482', neighborhood: 'Central Park West', city: 'New Delhi', points: 765, co2SavedKg: 36.8, completedChallenges: 12, streakDays: 9, isAnonymous: true },
  { publicName: 'Kamil Nowak', neighborhood: 'Stare Miasto', city: 'Krakow', points: 710, co2SavedKg: 34.1, completedChallenges: 11, streakDays: 10, isAnonymous: false },
  { publicName: 'Elena Rossi', neighborhood: 'Porta Romana', city: 'Milan', points: 645, co2SavedKg: 29.5, completedChallenges: 10, streakDays: 8, isAnonymous: false },
  { publicName: 'Rohan Verma', neighborhood: 'South District', city: 'New Delhi', points: 590, co2SavedKg: 27.4, completedChallenges: 9, streakDays: 7, isAnonymous: false },
  { publicName: 'PineBreeze-109', neighborhood: 'Sugar House', city: 'Salt Lake City', points: 530, co2SavedKg: 24.8, completedChallenges: 8, streakDays: 6, isAnonymous: true },
  { publicName: 'Mei-Ling Zhou', neighborhood: 'Chaoyang', city: 'Beijing', points: 485, co2SavedKg: 22.1, completedChallenges: 7, streakDays: 6, isAnonymous: false },
  { publicName: 'Tariq Hassan', neighborhood: 'Gulberg', city: 'Lahore', points: 430, co2SavedKg: 19.6, completedChallenges: 7, streakDays: 5, isAnonymous: false },
  { publicName: 'Hannah Lindqvist', neighborhood: 'South District', city: 'New Delhi', points: 355, co2SavedKg: 15.9, completedChallenges: 6, streakDays: 4, isAnonymous: false },
  { publicName: 'QuietCedar-771', neighborhood: 'Downtown Core', city: 'Salt Lake City', points: 290, co2SavedKg: 12.4, completedChallenges: 5, streakDays: 3, isAnonymous: true },
  { publicName: 'Oliver Grant', neighborhood: 'Camden', city: 'London', points: 410, co2SavedKg: 18.7, completedChallenges: 7, streakDays: 5, isAnonymous: false },
  { publicName: 'AlpineAir-356', neighborhood: 'Hackney', city: 'London', points: 265, co2SavedKg: 11.2, completedChallenges: 4, streakDays: 2, isAnonymous: true },
];

/** Cryptographically random integer in [min, max). */
function randomInt(min: number, max: number): number {
  const buf = new Uint32Array(1);
  globalThis.crypto.getRandomValues(buf);
  return min + (buf[0] % (max - min));
}

export function generateAnonymousHandle(): string {
  const prefixes = ['ClearSky', 'PineBreeze', 'QuietCedar', 'AlpineAir', 'CrispDawn', 'CleanPath'];
  return `${prefixes[randomInt(0, prefixes.length)]}-${randomInt(100, 1000)}`;
}

export function newId(prefix = ''): string {
  const uuid =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${randomInt(0, 2 ** 31).toString(36)}`;
  return `${prefix}${uuid}`;
}

/** Scores the inhaled particulate dose of a workout from PM2.5, setting, duration and intensity. */
export function computeRespiratoryLoad(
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

/** Local calendar date (YYYY-MM-DD) so daily challenges and streaks follow the user's own day. */
export function localDateString(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function previousLocalDate(d = new Date()): string {
  const copy = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1, 12);
  return localDateString(copy);
}

/** A stored streak only counts while unbroken (last action today or yesterday). */
export function effectiveStreak(streakDays: number, lastCompletionDate: string | null, now = new Date()): number {
  if (lastCompletionDate === null) return streakDays;
  return lastCompletionDate === localDateString(now) || lastCompletionDate === previousLocalDate(now) ? streakDays : 0;
}

/** Next streak value when logging a completion today. */
export function nextStreak(streakDays: number, lastCompletionDate: string | null, now = new Date()): number {
  if (lastCompletionDate === localDateString(now)) return Math.max(1, streakDays);
  if (lastCompletionDate === previousLocalDate(now)) return streakDays + 1;
  if (lastCompletionDate === null) return Math.max(1, streakDays);
  return 1;
}
