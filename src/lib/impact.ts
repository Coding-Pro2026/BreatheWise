/**
 * Turns abstract kg CO₂e into everyday equivalents so users see the direct effect of a choice.
 * Factors are deliberately conservative published averages, stated so the UI can cite them:
 * - Average petrol car: ~0.17 kg CO₂e per km (UK DESNZ/DEFRA 2024 conversion factors).
 * - A mature tree absorbs ~22 kg CO₂ per year (~0.06 kg per day; widely used EEA/USDA estimate).
 */
export const CAR_KG_PER_KM = 0.17;
export const TREE_KG_PER_DAY = 22 / 365;

export interface ImpactEquivalents {
  carKm: number;
  treeDays: number;
}

export function co2Equivalents(kg: number): ImpactEquivalents {
  const safe = Number.isFinite(kg) && kg > 0 ? kg : 0;
  return {
    carKm: Math.round((safe / CAR_KG_PER_KM) * 10) / 10,
    treeDays: Math.round(safe / TREE_KG_PER_DAY),
  };
}

/** Short human phrase, e.g. "≈ 8.8 km not driven". Empty for zero impact. */
export function describeCo2(kg: number): string {
  const { carKm, treeDays } = co2Equivalents(kg);
  if (carKm <= 0) return '';
  const km = carKm >= 10 ? Math.round(carKm).toLocaleString() : carKm.toFixed(1);
  if (treeDays < 1) return `≈ ${km} km not driven`;
  return `≈ ${km} km not driven · ${treeDays.toLocaleString()} tree-day${treeDays === 1 ? '' : 's'} of absorption`;
}
