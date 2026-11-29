/**
 * Workout import helpers shared by the Fitness view (pure functions, unit-tested).
 */
export const MAX_DURATION_MIN = 600;
export const MAX_DISTANCE_KM = 250;
export const MAX_CSV_ROWS = 25;

export function clampTitle(raw: string, fallback: string): string {
  const t = raw.replace(/\s+/g, ' ').trim().slice(0, 100);
  return t.length >= 2 ? t : fallback;
}

/** Splits one CSV line, honouring double-quoted fields and escaped quotes (""). */
function splitCsvLine(line: string, delimiter: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function parseNumber(raw: string | undefined): number {
  if (!raw || !/\d/.test(raw)) return NaN; // Number('') is 0, so require at least one digit
  const cleaned = raw.replace(/[^0-9.,-]/g, '').replace(/,(?=\d{3}\b)/g, '').replace(',', '.');
  return cleaned ? Number(cleaned) : NaN;
}

/** Parses "h:mm:ss", "mm:ss", or a plain number (minutes, or seconds when the header says so). */
function parseDurationMinutes(raw: string | undefined, header: string): number {
  if (!raw) return NaN;
  if (raw.includes(':')) {
    const parts = raw.split(':').map((p) => Number(p));
    if (parts.some((p) => !Number.isFinite(p))) return NaN;
    const [h, m, s] = parts.length === 3 ? parts : [0, parts[0], parts[1]];
    return h * 60 + m + (s || 0) / 60;
  }
  const n = parseNumber(raw);
  if (/sec|\(s\)/i.test(header)) return n / 60;
  if (/hour|\(h\)/i.test(header)) return n * 60;
  if (/min/i.test(header)) return n;
  // No unit in the header: exports such as Strava's "Elapsed Time" use seconds; >600 can't be minutes here
  return n > MAX_DURATION_MIN ? n / 60 : n;
}

function parseDistanceKm(raw: string | undefined, header: string): number {
  const n = parseNumber(raw);
  if (!Number.isFinite(n)) return NaN;
  if (/mile|\(mi\)/i.test(header)) return n * 1.609344;
  if (/meter|metre|\(m\)/i.test(header)) return n / 1000;
  return n;
}

export interface CsvWorkout {
  title: string;
  activityType: string;
  durationMin: number;
  distanceKm: number;
  avgHeartRate: number | null;
  outdoor: boolean;
  recordedAt?: string;
}

/**
 * Header-aware CSV workout parser for exports from Garmin, Strava, Polar, Apple Health converters, etc.
 * Falls back to the simple positional format: title,duration_min,distance_km,avg_hr
 */
export function parseWorkoutCsv(text: string, fileName: string): CsvWorkout[] {
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) {
    throw new Error('CSV must include a header row and at least one workout row.');
  }
  const delimiter = lines[0].includes(';') && !lines[0].includes(',') ? ';' : lines[0].includes('\t') ? '\t' : ',';
  const headers = splitCsvLine(lines[0], delimiter).map((h) => h.toLowerCase());
  const find = (pattern: RegExp) => headers.findIndex((h) => pattern.test(h));

  let idx = {
    title: find(/^(title|name|activity name|workout name)$|title|name/),
    type: find(/activity type|sport|^type$|workout type/),
    duration: find(/moving time|duration|elapsed|^time$|minutes|total time/),
    distance: find(/distance/),
    // Prefer an explicit average column over max/min heart-rate columns
    hr: (() => {
      const avgIdx = find(/(avg|average|mean).*(hr|heart|bpm)/);
      return avgIdx >= 0 ? avgIdx : headers.findIndex((h) => /heart rate|^hr$|bpm/.test(h) && !/max|min|peak/.test(h));
    })(),
    date: find(/^date$|start|date|timestamp/),
  };
  const recognized = idx.duration >= 0 || idx.distance >= 0;
  if (!recognized) {
    idx = { title: 0, type: -1, duration: 1, distance: 2, hr: 3, date: -1 };
  }
  if (idx.date === idx.duration) idx.date = -1;

  const fallbackTitle = clampTitle(fileName.replace(/\.csv$/i, ''), 'CSV Imported Workout');
  const workouts: CsvWorkout[] = [];
  for (const line of lines.slice(1, MAX_CSV_ROWS + 1)) {
    const cols = splitCsvLine(line, delimiter);
    const durationRaw = parseDurationMinutes(cols[idx.duration], headers[idx.duration] || '');
    const distanceRaw = parseDistanceKm(cols[idx.distance], headers[idx.distance] || '');
    if (!Number.isFinite(durationRaw) && !Number.isFinite(distanceRaw)) continue;

    const type = clampTitle(idx.type >= 0 ? cols[idx.type] || '' : '', 'CSV Imported Workout').slice(0, 40);
    const hr = Math.round(parseNumber(idx.hr >= 0 ? cols[idx.hr] : undefined));
    const dateRaw = idx.date >= 0 ? cols[idx.date] : undefined;
    const parsedDate = dateRaw ? Date.parse(dateRaw) : NaN;
    const distanceKm = Number.isFinite(distanceRaw) ? Math.min(MAX_DISTANCE_KM, Math.max(0, distanceRaw)) : 0;
    const durationMin = Number.isFinite(durationRaw)
      ? Math.min(MAX_DURATION_MIN, Math.max(1, Math.round(durationRaw)))
      : Math.max(1, Math.min(MAX_DURATION_MIN, Math.round(distanceKm * 7)));

    workouts.push({
      title: clampTitle(idx.title >= 0 ? cols[idx.title] || '' : '', fallbackTitle),
      activityType: type,
      durationMin,
      distanceKm: Number(distanceKm.toFixed(2)),
      avgHeartRate: Number.isFinite(hr) && hr >= 40 && hr <= 230 ? hr : null,
      outdoor: !/indoor|treadmill|trainer|yoga|elliptical|strength|weights|virtual/i.test(`${type} ${cols[idx.title] || ''}`),
      recordedAt: Number.isFinite(parsedDate) && parsedDate <= Date.now() ? new Date(parsedDate).toISOString() : undefined,
    });
  }

  if (workouts.length === 0) {
    throw new Error('No workouts found. Expected columns like Title, Duration (min or h:mm:ss), Distance (km), Avg HR.');
  }
  return workouts;
}
