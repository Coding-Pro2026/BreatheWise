import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { clampTitle, parseWorkoutCsv } from '../src/lib/workoutCsv.ts';

describe('workout CSV import', () => {
  test('parses a Strava-style export with quoted fields and seconds-based durations', () => {
    const csv = [
      'Activity ID,Activity Date,Activity Name,Activity Type,Elapsed Time,Distance,Max Heart Rate,Average Heart Rate',
      '101,"Jan 14, 2025, 7:02:11 AM","Morning Run, Park Loop",Run,2700,7.5,181,152',
      '102,"Jan 15, 2025, 6:30:00 PM",Treadmill Intervals,Run,1800,5.0,175,148',
    ].join('\n');
    const rows = parseWorkoutCsv(csv, 'activities.csv');
    assert.equal(rows.length, 2);
    assert.equal(rows[0].title, 'Morning Run, Park Loop');
    assert.equal(rows[0].activityType, 'Run');
    assert.equal(rows[0].durationMin, 45, '2700 s -> 45 min');
    assert.equal(rows[0].distanceKm, 7.5);
    assert.equal(rows[0].avgHeartRate, 152, 'average, not max, heart rate');
    assert.ok(rows[0].recordedAt?.startsWith('2025-01-14'));
    assert.equal(rows[0].outdoor, true);
    assert.equal(rows[1].outdoor, false, 'treadmill is indoor');
  });

  test('parses h:mm:ss durations, mile distances, and semicolon delimiters', () => {
    const csv = ['Title;Duration;Distance (mi);Avg HR', 'Long Ride;1:30:00;20;138'].join('\r\n');
    const [row] = parseWorkoutCsv(csv, 'ride.csv');
    assert.equal(row.durationMin, 90);
    assert.equal(row.distanceKm, 32.19);
    assert.equal(row.avgHeartRate, 138);
  });

  test('falls back to the simple positional format and clamps to server limits', () => {
    const csv = ['a,b,c,d', 'Ultra Day,900000,400,300'].join('\n');
    const [row] = parseWorkoutCsv(csv, 'x.csv');
    assert.equal(row.title, 'Ultra Day');
    assert.equal(row.durationMin, 600);
    assert.equal(row.distanceKm, 250);
    assert.equal(row.avgHeartRate, null, 'impossible heart rate dropped');
  });

  test('rejects files without workout rows', () => {
    assert.throws(() => parseWorkoutCsv('Title,Duration\n', 'empty.csv'), /header row/);
    assert.throws(() => parseWorkoutCsv('Title,Duration\nfoo,bar', 'bad.csv'), /No workouts found/);
  });

  test('titles are trimmed and never shorter than the server minimum', () => {
    assert.equal(clampTitle('  a ', 'Fallback'), 'Fallback');
    assert.equal(clampTitle('  Easy   Jog ', 'Fallback'), 'Easy Jog');
    assert.equal(clampTitle('x'.repeat(150), 'Fallback').length, 100);
  });
});
