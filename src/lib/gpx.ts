import { clampTitle, MAX_DISTANCE_KM, MAX_DURATION_MIN } from './workoutCsv.ts';

export interface GpxWorkout {
  title: string;
  durationMin: number;
  distanceKm: number;
  avgHeartRate: number | null;
  recordedAt?: string;
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Parses a GPX track (browser DOMParser): distance, duration, start time and average heart rate. */
export function parseGpx(xmlText: string, parser: DOMParser = new DOMParser()): GpxWorkout {
  const doc = parser.parseFromString(xmlText, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) {
    throw new Error('This file is not a valid GPX file.');
  }
  const points = Array.from(doc.getElementsByTagName('trkpt'));
  if (points.length === 0) {
    throw new Error('This GPX file has no track points to import.');
  }

  const nameNode = doc.querySelector('trk > name') || doc.querySelector('metadata > name');
  const title = clampTitle(nameNode?.textContent || '', 'Imported GPX workout');

  let distanceKm = 0;
  let firstTime: number | null = null;
  let lastTime: number | null = null;
  let prev: { lat: number; lon: number } | null = null;
  for (const pt of points) {
    const lat = Number(pt.getAttribute('lat'));
    const lon = Number(pt.getAttribute('lon'));
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      if (prev) distanceKm += haversineKm(prev.lat, prev.lon, lat, lon);
      prev = { lat, lon };
    }
    const ts = Date.parse(pt.getElementsByTagName('time')[0]?.textContent?.trim() || '');
    if (Number.isFinite(ts)) {
      if (firstTime === null) firstTime = ts;
      lastTime = ts;
    }
  }

  // Garmin/Strava TrackPointExtension heart-rate samples (<gpxtpx:hr>), namespace-agnostic
  const hr = Array.from(doc.getElementsByTagNameNS('*', 'hr'))
    .map((n) => Number(n.textContent))
    .filter((v) => Number.isFinite(v) && v >= 30 && v <= 240);
  const avgHr = hr.length > 0 ? Math.round(hr.reduce((s, v) => s + v, 0) / hr.length) : null;

  const durationMin =
    firstTime !== null && lastTime !== null && lastTime > firstTime
      ? Math.max(1, Math.round((lastTime - firstTime) / 60_000))
      : Math.max(1, Math.round(distanceKm * 7));

  return {
    title,
    durationMin: Math.min(MAX_DURATION_MIN, durationMin),
    distanceKm: Number(Math.min(MAX_DISTANCE_KM, distanceKm).toFixed(2)),
    avgHeartRate: avgHr !== null && avgHr >= 40 && avgHr <= 230 ? avgHr : null,
    recordedAt: firstTime !== null && firstTime <= Date.now() + 86_400_000 ? new Date(firstTime).toISOString() : undefined,
  };
}
