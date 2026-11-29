/**
 * AQI category scales for the US EPA AQI and the European EAQI, so the number and the
 * label shown to the user always come from the same standard.
 */
import type { AqiScale } from '../types';

export type AqiTone = 0 | 1 | 2 | 3 | 4 | 5;

export interface AqiBand {
  min: number;
  max: number;
  label: string;
  tone: AqiTone;
}

export interface AqiReading {
  value: number;
  scale: AqiScale;
  scaleLabel: string;
  band: AqiBand;
  /** 0–1 position of the value along an equal-width-segment scale bar. */
  position: number;
  bands: AqiBand[];
}

export const US_BANDS: AqiBand[] = [
  { min: 0, max: 50, label: 'Good', tone: 0 },
  { min: 51, max: 100, label: 'Moderate', tone: 1 },
  { min: 101, max: 150, label: 'Unhealthy for sensitive groups', tone: 2 },
  { min: 151, max: 200, label: 'Unhealthy', tone: 3 },
  { min: 201, max: 300, label: 'Very unhealthy', tone: 4 },
  { min: 301, max: 500, label: 'Hazardous', tone: 5 },
];

export const EU_BANDS: AqiBand[] = [
  { min: 0, max: 20, label: 'Good', tone: 0 },
  { min: 21, max: 40, label: 'Fair', tone: 1 },
  { min: 41, max: 60, label: 'Moderate', tone: 2 },
  { min: 61, max: 80, label: 'Poor', tone: 3 },
  { min: 81, max: 100, label: 'Very poor', tone: 4 },
  { min: 101, max: 150, label: 'Extremely poor', tone: 5 },
];

/**
 * Tone styling. Text colors are the -700 (light) / -300/-400 (dark) shades, which meet
 * WCAG AA (≥4.5:1) on white and slate-900 respectively. Colors are never the only signal:
 * every reading also shows its text label.
 */
export const TONE_STYLES: Record<AqiTone, { text: string; dot: string; soft: string; hex: string }> = {
  0: { text: 'text-emerald-700 dark:text-emerald-400', dot: 'bg-emerald-500', soft: 'bg-emerald-50 dark:bg-emerald-500/10', hex: '#10b981' },
  1: { text: 'text-yellow-700 dark:text-yellow-300', dot: 'bg-yellow-400', soft: 'bg-yellow-50 dark:bg-yellow-400/10', hex: '#facc15' },
  2: { text: 'text-orange-700 dark:text-orange-400', dot: 'bg-orange-500', soft: 'bg-orange-50 dark:bg-orange-500/10', hex: '#f97316' },
  3: { text: 'text-red-700 dark:text-red-400', dot: 'bg-red-500', soft: 'bg-red-50 dark:bg-red-500/10', hex: '#ef4444' },
  4: { text: 'text-purple-700 dark:text-purple-300', dot: 'bg-purple-500', soft: 'bg-purple-50 dark:bg-purple-500/10', hex: '#a855f7' },
  5: { text: 'text-rose-900 dark:text-rose-300', dot: 'bg-rose-900', soft: 'bg-rose-100 dark:bg-rose-900/30', hex: '#881337' },
};

export function getAqiReading(value: number, scale: AqiScale): AqiReading {
  const bands = scale === 'eu' ? EU_BANDS : US_BANDS;
  const v = Math.max(0, Math.round(Number.isFinite(value) ? value : 0));
  const index = bands.findIndex((b) => v <= b.max);
  const bandIndex = index === -1 ? bands.length - 1 : index;
  const band = bands[bandIndex];
  const within = Math.min(1, Math.max(0, (v - band.min) / Math.max(1, band.max - band.min)));
  return {
    value: v,
    scale,
    scaleLabel: scale === 'eu' ? 'European AQI' : 'US AQI',
    band,
    position: (bandIndex + within) / bands.length,
    bands,
  };
}
