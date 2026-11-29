/**
 * "What should I do right now?" — turns live readings and the household profile into three
 * plain-language decisions: outdoor exercise, ventilation, and masks.
 */
import type { AirQualityData, HouseholdProfile } from '../types';

export type GuidanceTone = 'good' | 'caution' | 'bad';

export interface GuidanceItem {
  id: 'exercise' | 'windows' | 'mask';
  title: string;
  tone: GuidanceTone;
  verdict: string;
  detail: string;
}

export interface Guidance {
  items: GuidanceItem[];
  /** Why the advice is stricter than for the general public, if it is. */
  sensitivityNote: string | null;
}

export function sensitivityReasons(profile: HouseholdProfile): string[] {
  const reasons: string[] = [];
  if (profile.respiratorySensitivity === 'asthma_copd') reasons.push('asthma/COPD');
  else if (profile.respiratorySensitivity === 'mild') reasons.push('respiratory sensitivity');
  if (profile.hasChildren) reasons.push('children');
  if (profile.hasSeniors) reasons.push('older adults');
  return reasons;
}

function joinList(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

export function buildGuidance(aq: AirQualityData, profile: HouseholdProfile): Guidance {
  const aqi = aq.current.usAqi;
  const pm25 = aq.current.pm25;
  const reasons = sensitivityReasons(profile);
  const sensitive = reasons.length > 0;
  const highRisk = profile.respiratorySensitivity === 'asthma_copd';
  const win = aq.bestVentilationWindow;
  const windowText = `${win.startHour}–${win.endHour}`;

  // Outdoor exercise
  let exercise: GuidanceItem;
  if (aqi <= 50) {
    exercise = { id: 'exercise', title: 'Outdoor exercise', tone: 'good', verdict: 'Good to go', detail: 'Air is clean enough for any outdoor activity.' };
  } else if (aqi <= 100) {
    exercise = highRisk
      ? { id: 'exercise', title: 'Outdoor exercise', tone: 'caution', verdict: 'Keep it light', detail: 'Choose easy effort, stay off busy roads, and keep your inhaler with you.' }
      : { id: 'exercise', title: 'Outdoor exercise', tone: 'good', verdict: 'Fine for most', detail: 'Avoid hard efforts next to heavy traffic.' };
  } else if (aqi <= 150) {
    exercise = sensitive
      ? { id: 'exercise', title: 'Outdoor exercise', tone: 'bad', verdict: 'Move it indoors', detail: 'Sensitive lungs take in much more pollution during exertion. Train indoors today.' }
      : { id: 'exercise', title: 'Outdoor exercise', tone: 'caution', verdict: 'Shorten it', detail: `Keep sessions short and easy; the cleanest time is ${windowText}.` };
  } else {
    exercise = { id: 'exercise', title: 'Outdoor exercise', tone: 'bad', verdict: 'Avoid today', detail: 'Pollution is high for everyone. Exercise indoors in filtered air.' };
  }

  // Windows / ventilation
  let windows: GuidanceItem;
  if (pm25 <= 25) {
    windows = { id: 'windows', title: 'Windows', tone: 'good', verdict: 'Open now', detail: 'Outdoor air is clean. Air out for 10–15 minutes.' };
  } else if (win.avgPm25 <= 35) {
    windows = { id: 'windows', title: 'Windows', tone: 'caution', verdict: `Open at ${win.startHour}`, detail: `Keep closed for now; air out briefly during ${windowText}, the cleanest window today.` };
  } else {
    windows = {
      id: 'windows',
      title: 'Windows',
      tone: 'bad',
      verdict: 'Keep closed',
      detail: profile.hasAirPurifier
        ? 'Air stays polluted all day. Run your purifier on high in closed rooms.'
        : 'Air stays polluted all day. Seal drafts; a box-fan filter helps if you have no purifier.',
    };
  }

  // Masks
  let mask: GuidanceItem;
  if (aqi <= 100) {
    mask = highRisk && aqi > 50
      ? { id: 'mask', title: 'Mask outdoors', tone: 'caution', verdict: 'Consider one', detail: 'A well-fitted N95/FFP2 helps on long trips near traffic.' }
      : { id: 'mask', title: 'Mask outdoors', tone: 'good', verdict: 'Not needed', detail: 'No mask needed for normal outdoor time.' };
  } else if (aqi <= 150 && !sensitive) {
    mask = { id: 'mask', title: 'Mask outdoors', tone: 'caution', verdict: 'Recommended', detail: 'Wear an N95/FFP2 for long trips or commutes.' };
  } else {
    mask = { id: 'mask', title: 'Mask outdoors', tone: 'bad', verdict: 'Wear N95/FFP2', detail: 'Wear a well-sealed N95/FFP2 whenever you go outside.' };
  }

  return {
    items: [exercise, windows, mask],
    sensitivityNote: sensitive && aqi > 50 ? `Adjusted for ${joinList(reasons)} in your household.` : null,
  };
}

export const WHO_LIMITS = {
  pm25: { limit: 15, label: 'PM2.5', name: 'Fine particles', basis: '24h' },
  pm10: { limit: 45, label: 'PM10', name: 'Coarse particles', basis: '24h' },
  no2: { limit: 25, label: 'NO₂', name: 'Nitrogen dioxide', basis: '24h' },
  ozone: { limit: 100, label: 'O₃', name: 'Ozone', basis: '8h' },
  so2: { limit: 40, label: 'SO₂', name: 'Sulphur dioxide', basis: '24h' },
} as const;

export type PollutantKey = keyof typeof WHO_LIMITS;

export interface PollutantReading {
  key: PollutantKey;
  label: string;
  name: string;
  value: number;
  limit: number;
  ratio: number;
  basis: string;
}

/** Pollutants ordered by how far they exceed the WHO 2021 guideline (worst first). */
export function rankPollutants(aq: AirQualityData): PollutantReading[] {
  return (Object.keys(WHO_LIMITS) as PollutantKey[])
    .map((key) => {
      const meta = WHO_LIMITS[key];
      const value = aq.current[key];
      return { key, label: meta.label, name: meta.name, value, limit: meta.limit, ratio: value / meta.limit, basis: meta.basis };
    })
    .sort((a, b) => b.ratio - a.ratio);
}

/** "just now", "4 min ago", "2 h ago" for a past ISO timestamp. */
export function formatRelativeTime(iso: string, now = Date.now()): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const sec = Math.max(0, Math.round((now - t) / 1000));
  if (sec < 60) return 'just now';
  const min = Math.round(sec / 60);
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
}
