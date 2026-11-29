import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { getAqiReading } from '../src/lib/aqiScale.ts';
import { buildGuidance, formatRelativeTime, rankPollutants } from '../src/lib/guidance.ts';
import type { AirQualityData, HouseholdProfile } from '../src/types.ts';

const baseProfile: HouseholdProfile = {
  city: 'Testville',
  neighborhood: 'Center',
  latitude: 0,
  longitude: 0,
  householdSize: 2,
  hasChildren: false,
  hasSeniors: false,
  respiratorySensitivity: 'none',
  commuteMode: 'public_transit',
  homeHeating: 'electric_heat_pump',
  hasAirPurifier: true,
  cookingFuel: 'induction_electric',
};

function aq(usAqi: number, pm25: number, bestWindowPm25: number, extra: Partial<AirQualityData['current']> = {}): AirQualityData {
  return {
    city: 'Testville',
    country: '',
    latitude: 0,
    longitude: 0,
    fetchedAt: new Date().toISOString(),
    current: { usAqi, euAqi: 30, pm25, pm10: 20, no2: 10, so2: 5, ozone: 40, co: 300, temperatureC: 5, humidityPct: 60, windSpeedKmh: 6, ...extra },
    riskLevel: 'Good',
    bestVentilationWindow: { startHour: '14:00', endHour: '16:00', avgPm25: bestWindowPm25, guidance: '' },
    hourly: [],
    hourly48: [],
    dailyTrends: [],
    trendSummary: { direction: 'Stable', pm25DeltaPct: 0, whoPm25Ratio: 1, peakHourLabel: '08:00', peakPm25: 1, cleanestHourLabel: '14:00', cleanestPm25: 1 },
  };
}

const verdicts = (a: AirQualityData, p = baseProfile) =>
  Object.fromEntries(buildGuidance(a, p).items.map((i) => [i.id, i.tone]));

describe('AQI scale', () => {
  test('US band boundaries are inclusive and labels match the US standard', () => {
    assert.equal(getAqiReading(50, 'us').band.label, 'Good');
    assert.equal(getAqiReading(51, 'us').band.label, 'Moderate');
    assert.equal(getAqiReading(150, 'us').band.label, 'Unhealthy for sensitive groups');
    assert.equal(getAqiReading(301, 'us').band.label, 'Hazardous');
    assert.equal(getAqiReading(900, 'us').band.label, 'Hazardous', 'off-scale values clamp to the top band');
  });

  test('EU readings use EU labels, never US ones', () => {
    const r = getAqiReading(65, 'eu');
    assert.equal(r.band.label, 'Poor');
    assert.equal(r.scaleLabel, 'European AQI');
  });

  test('marker position is monotonic and within 0–1', () => {
    let last = -1;
    for (let v = 0; v <= 600; v += 7) {
      const p = getAqiReading(v, 'us').position;
      assert.ok(p >= last && p >= 0 && p <= 1, `position at ${v}`);
      last = p;
    }
    assert.equal(getAqiReading(Number.NaN, 'us').value, 0);
  });
});

describe('what-to-do-now guidance', () => {
  test('clean air: everything is a go', () => {
    assert.deepEqual(verdicts(aq(30, 8, 6)), { exercise: 'good', windows: 'good', mask: 'good' });
  });

  test('sensitive households get stricter advice at the same reading', () => {
    const reading = aq(120, 45, 30);
    assert.equal(verdicts(reading).exercise, 'caution');
    const sensitive = { ...baseProfile, hasChildren: true };
    assert.equal(verdicts(reading, sensitive).exercise, 'bad');
    assert.equal(verdicts(reading, sensitive).mask, 'bad');
    assert.match(buildGuidance(reading, sensitive).sensitivityNote || '', /children/);
    assert.equal(buildGuidance(reading, baseProfile).sensitivityNote, null);
  });

  test('windows: open now, open later at the clean window, or keep closed', () => {
    assert.equal(verdicts(aq(60, 20, 15)).windows, 'good');
    const later = buildGuidance(aq(90, 40, 30), baseProfile).items.find((i) => i.id === 'windows')!;
    assert.equal(later.tone, 'caution');
    assert.match(later.verdict, /14:00/);
    const closed = buildGuidance(aq(180, 90, 70), { ...baseProfile, hasAirPurifier: false }).items.find((i) => i.id === 'windows')!;
    assert.equal(closed.tone, 'bad');
    assert.match(closed.detail, /box-fan/);
  });

  test('unhealthy air: avoid outdoor exercise and wear a mask for everyone', () => {
    assert.deepEqual(verdicts(aq(170, 80, 60)), { exercise: 'bad', windows: 'bad', mask: 'bad' });
  });

  test('asthma/COPD is cautioned even in moderate air', () => {
    const asthma = { ...baseProfile, respiratorySensitivity: 'asthma_copd' as const };
    assert.equal(verdicts(aq(75, 22, 18), asthma).exercise, 'caution');
    assert.equal(verdicts(aq(75, 22, 18), asthma).mask, 'caution');
  });
});

describe('helpers', () => {
  test('pollutants are ranked by WHO guideline ratio', () => {
    const ranked = rankPollutants(aq(100, 45, 30, { no2: 100 }));
    assert.equal(ranked[0].key, 'no2'); // 100/25 = 4x beats PM2.5 45/15 = 3x
    assert.equal(ranked[1].key, 'pm25');
  });

  test('relative time', () => {
    const now = Date.parse('2026-01-01T12:00:00Z');
    assert.equal(formatRelativeTime('2026-01-01T11:59:40Z', now), 'just now');
    assert.equal(formatRelativeTime('2026-01-01T11:55:00Z', now), '5 min ago');
    assert.equal(formatRelativeTime('2026-01-01T09:00:00Z', now), '3 h ago');
    assert.equal(formatRelativeTime('garbage', now), '');
  });
});
