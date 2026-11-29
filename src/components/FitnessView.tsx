import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, Bluetooth, BluetoothOff, FileUp, Loader2, Plus, RotateCcw, Trash2, Upload } from 'lucide-react';
import { api, formatDistance } from '../lib/api';
import { parseGpx } from '../lib/gpx';
import { clampTitle, MAX_DISTANCE_KM, MAX_DURATION_MIN, parseWorkoutCsv } from '../lib/workoutCsv';
import { errorMessage } from '../lib/errors';
import { cn } from '../lib/cn';
import { Button } from './ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { useConfirm } from './ui/dialog';
import { Field, Input, Select } from './ui/field';
import { Alert, Badge, EmptyState, PageHeader, type Tone } from './ui/feedback';
import { SegmentedControl } from './ui/segmented-control';
import { Skeleton } from './ui/skeleton';
import { useToast } from './ui/toast';
import type { AirQualityData, FitnessActivity, UserAccount } from '../types';

interface FitnessViewProps {
  user: UserAccount;
  airQuality: AirQualityData | null;
}

const LOAD_TONE: Record<FitnessActivity['respiratoryLoadIndex'], Tone> = {
  Low: 'success',
  Moderate: 'warning',
  Elevated: 'warning',
  High: 'danger',
};

const ACTIVITY_TYPES = ['Running', 'Cycling', 'Brisk Walk', 'Indoor Cardio', 'Strength', 'Yoga / Mobility'];
const PROVIDER_LABEL: Record<FitnessActivity['provider'], string> = {
  manual: 'Manual',
  ble_sensor: 'Heart-rate strap',
  gpx_import: 'GPX',
  csv_import: 'CSV',
  sample: 'Sample',
};

interface LogForm {
  title: string;
  activityType: string;
  duration: string;
  distance: string;
  heartRate: string;
  outdoor: 'outdoor' | 'indoor';
}

type BluetoothCharacteristic = {
  startNotifications: () => Promise<void>;
  addEventListener: (event: string, cb: (e: Event) => void) => void;
};
type BluetoothDeviceLike = {
  name?: string;
  addEventListener?: (event: string, cb: () => void) => void;
  gatt?: {
    connected?: boolean;
    disconnect?: () => void;
    connect: () => Promise<{
      getPrimaryService: (s: string) => Promise<{ getCharacteristic: (c: string) => Promise<BluetoothCharacteristic> }>;
    }>;
  };
};

function validateLog(f: LogForm): Partial<Record<keyof LogForm, string>> {
  const e: Partial<Record<keyof LogForm, string>> = {};
  const d = Number(f.duration);
  if (!Number.isInteger(d) || d < 1 || d > MAX_DURATION_MIN) e.duration = `1–${MAX_DURATION_MIN} minutes.`;
  if (f.distance.trim()) {
    const km = Number(f.distance);
    if (!Number.isFinite(km) || km < 0 || km > MAX_DISTANCE_KM) e.distance = `0–${MAX_DISTANCE_KM} km.`;
  }
  if (f.heartRate.trim()) {
    const hr = Number(f.heartRate);
    if (!Number.isInteger(hr) || hr < 40 || hr > 230) e.heartRate = '40–230 BPM, or leave empty.';
  }
  return e;
}

export function FitnessView({ user, airQuality }: FitnessViewProps) {
  const toast = useToast();
  const confirm = useConfirm();
  const [activities, setActivities] = useState<FitnessActivity[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState<LogForm>({ title: '', activityType: 'Running', duration: '30', distance: '', heartRate: '', outdoor: 'outdoor' });
  const [errors, setErrors] = useState<Partial<Record<keyof LogForm, string>>>({});
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [ble, setBle] = useState<{ status: 'idle' | 'connecting' | 'connected'; name?: string; bpm?: number }>({ status: 'idle' });
  const fileRef = useRef<HTMLInputElement | null>(null);
  const bleDeviceRef = useRef<BluetoothDeviceLike | null>(null);
  const bleSupported = typeof navigator !== 'undefined' && 'bluetooth' in navigator;

  const load = useCallback(async () => {
    setStatus('loading');
    setLoadError(null);
    try {
      const res = await api.getFitnessStatus();
      setActivities(res.activities);
      setStatus('ready');
    } catch (err) {
      setLoadError(errorMessage(err, 'Could not load your workouts.'));
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Release the Bluetooth connection when leaving the screen
  useEffect(
    () => () => {
      const dev = bleDeviceRef.current;
      if (dev?.gatt?.connected) dev.gatt.disconnect?.();
    },
    []
  );

  const set = <K extends keyof LogForm>(key: K, value: LogForm[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => ({ ...prev, [key]: undefined }));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const found = validateLog(form);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setSaving(true);
    try {
      const outdoor = form.outdoor === 'outdoor';
      const res = await api.importFitnessActivity({
        provider: ble.status === 'connected' && form.heartRate.trim() ? 'ble_sensor' : 'manual',
        title: clampTitle(form.title, `${outdoor ? 'Outdoor' : 'Indoor'} ${form.activityType}`),
        activityType: form.activityType,
        durationMin: Number(form.duration),
        distanceKm: form.distance.trim() ? Number(Number(form.distance).toFixed(2)) : 0,
        avgHeartRate: form.heartRate.trim() ? Number(form.heartRate) : null,
        outdoor,
      });
      setActivities(res.activities);
      setForm((prev) => ({ ...prev, title: '', distance: '' }));
      toast.success('Workout saved and scored against live PM2.5.');
    } catch (err) {
      toast.error(errorMessage(err, 'Could not save the workout.'));
    } finally {
      setSaving(false);
    }
  };

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      toast.error('Workout files must be smaller than 2 MB.');
      return;
    }
    setImporting(true);
    try {
      const text = await file.text();
      const name = file.name.toLowerCase();
      if (name.endsWith('.gpx')) {
        const w = parseGpx(text);
        const res = await api.importFitnessActivity({ provider: 'gpx_import', activityType: 'Outdoor GPS Session', outdoor: true, ...w });
        setActivities(res.activities);
        toast.success(`Imported “${w.title}” (${formatDistance(w.distanceKm, user.preferences.distanceUnit)}).`);
      } else if (name.endsWith('.csv')) {
        const rows = parseWorkoutCsv(text, file.name);
        let ok = 0;
        let lastError = '';
        for (const w of rows) {
          try {
            const res = await api.importFitnessActivity({ provider: 'csv_import', ...w });
            setActivities(res.activities);
            ok += 1;
          } catch (err) {
            lastError = errorMessage(err, 'Invalid row.');
          }
        }
        if (ok === 0) throw new Error(lastError || 'None of the rows could be imported.');
        const skipped = rows.length - ok;
        if (skipped > 0) toast.warning(`Imported ${ok} workout${ok === 1 ? '' : 's'}; skipped ${skipped} (${lastError}).`);
        else toast.success(`Imported ${ok} workout${ok === 1 ? '' : 's'} from CSV.`);
      } else {
        throw new Error('Choose a .gpx or .csv workout file.');
      }
    } catch (err) {
      toast.error(errorMessage(err, 'Could not read this workout file.'));
    } finally {
      setImporting(false);
    }
  };

  const pairStrap = async () => {
    const nav = navigator as Navigator & {
      bluetooth?: { requestDevice: (o: { filters: Array<{ services: string[] }> }) => Promise<BluetoothDeviceLike> };
    };
    if (!nav.bluetooth) {
      toast.info('Bluetooth pairing needs Chrome or Edge on desktop or Android. You can still import files or log manually.');
      return;
    }
    setBle({ status: 'connecting' });
    try {
      const device = await nav.bluetooth.requestDevice({ filters: [{ services: ['heart_rate'] }] });
      bleDeviceRef.current = device;
      device.addEventListener?.('gattserverdisconnected', () => {
        setBle({ status: 'idle' });
        toast.info('Heart-rate strap disconnected.');
      });
      const server = await device.gatt?.connect();
      if (!server) throw new Error('Could not connect to the device.');
      const service = await server.getPrimaryService('heart_rate');
      const characteristic = await service.getCharacteristic('heart_rate_measurement');
      await characteristic.startNotifications();
      characteristic.addEventListener('characteristicvaluechanged', (ev: Event) => {
        const value = (ev.target as unknown as { value?: DataView }).value;
        if (!value || value.byteLength < 2) return;
        const flags = value.getUint8(0);
        // Heart Rate Measurement: bit 0 selects UINT8 vs UINT16 BPM
        const bpm = (flags & 0x01) === 0 ? value.getUint8(1) : value.byteLength >= 3 ? value.getUint16(1, true) : NaN;
        if (!Number.isFinite(bpm) || bpm <= 0) return;
        setBle((prev) => ({ ...prev, status: 'connected', bpm }));
        setForm((prev) => ({ ...prev, heartRate: String(bpm) }));
      });
      setBle({ status: 'connected', name: device.name || 'Heart-rate strap' });
      toast.success(`Connected to ${device.name || 'heart-rate strap'}. Live BPM fills the form.`);
    } catch (err) {
      setBle({ status: 'idle' });
      const name = err && typeof err === 'object' && 'name' in err ? String((err as { name: unknown }).name) : '';
      if (name !== 'NotFoundError') toast.error(errorMessage(err, 'Bluetooth pairing failed.')); // NotFoundError = user cancelled
    }
  };

  const disconnectStrap = () => {
    const dev = bleDeviceRef.current;
    if (dev?.gatt?.connected) dev.gatt.disconnect?.();
    bleDeviceRef.current = null;
    setBle({ status: 'idle' });
  };

  const remove = async (a: FitnessActivity) => {
    const ok = await confirm({ title: 'Delete this workout?', description: `“${a.title}” will be removed from your log.`, confirmLabel: 'Delete', destructive: true });
    if (!ok) return;
    setDeletingId(a.id);
    try {
      await api.deleteFitnessActivity(a.id);
      setActivities((prev) => prev.filter((x) => x.id !== a.id));
      toast.success('Workout deleted.');
    } catch (err) {
      toast.error(errorMessage(err, 'Could not delete the workout.'));
    } finally {
      setDeletingId(null);
    }
  };

  const week = useMemo(() => {
    const since = Date.now() - 7 * 86_400_000;
    const recent = activities.filter((a) => Date.parse(a.recordedAt) >= since);
    return {
      sessions: recent.length,
      minutes: recent.reduce((s, a) => s + a.durationMin, 0),
      heavy: recent.filter((a) => a.respiratoryLoadIndex === 'Elevated' || a.respiratoryLoadIndex === 'High').length,
    };
  }, [activities]);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Community"
        title="Workouts"
        description={`Each session is scored for how much pollution you breathed in, using live ${user.profile.city} PM2.5${
          airQuality ? ` (${airQuality.current.pm25} µg/m³ now)` : ''
        }.`}
        actions={
          <>
            <input ref={fileRef} type="file" accept=".gpx,.csv,application/gpx+xml,text/csv" className="hidden" onChange={onFile} aria-label="Import a GPX or CSV workout file" />
            <Button onClick={() => fileRef.current?.click()} disabled={importing}>
              {importing ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Upload className="h-4 w-4" aria-hidden="true" />}
              {importing ? 'Importing…' : 'Import file'}
            </Button>
            {ble.status === 'connected' ? (
              <Button onClick={disconnectStrap}>
                <BluetoothOff className="h-4 w-4" aria-hidden="true" />
                Disconnect strap
              </Button>
            ) : (
              <Button onClick={pairStrap} disabled={ble.status === 'connecting'} title={bleSupported ? undefined : 'Requires Chrome or Edge'}>
                {ble.status === 'connecting' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Bluetooth className="h-4 w-4" aria-hidden="true" />}
                Pair heart-rate strap
              </Button>
            )}
          </>
        }
      />

      {ble.status === 'connected' && (
        <Alert tone="success" title={`${ble.name ?? 'Heart-rate strap'} connected`}>
          <span aria-live="polite">{ble.bpm ? `${ble.bpm} BPM, filling the heart-rate field.` : 'Waiting for the first reading…'}</span>
        </Alert>
      )}

      <Card>
        <dl className="grid grid-cols-3 divide-x divide-slate-100 dark:divide-slate-800">
          {[
            { label: 'Sessions (7 days)', value: week.sessions },
            { label: 'Active minutes', value: week.minutes },
            { label: 'High-exposure', value: week.heavy },
          ].map((s) => (
            <div key={s.label} className="px-4 py-4 sm:px-6">
              <dt className="text-xs text-slate-500 dark:text-slate-400">{s.label}</dt>
              <dd className="mt-0.5 font-display text-xl font-semibold tabular-nums text-slate-900 dark:text-white">{s.value}</dd>
            </div>
          ))}
        </dl>
      </Card>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <div className="space-y-6 xl:col-span-5">
          <Card aria-labelledby="log-title">
            <CardHeader>
              <div>
                <CardTitle id="log-title">Log a workout</CardTitle>
                <CardDescription>Exposure is scored from duration, intensity and setting.</CardDescription>
              </div>
            </CardHeader>
            <CardContent>
              <form onSubmit={submit} noValidate className="grid grid-cols-2 gap-4">
                <Field label="Title" optional className="col-span-2">
                  {(p) => <Input {...p} maxLength={100} value={form.title} onChange={(e) => set('title', e.target.value)} placeholder="Morning park run" />}
                </Field>
                <Field label="Type" className="col-span-2 sm:col-span-1">
                  {(p) => (
                    <Select {...p} value={form.activityType} onChange={(e) => set('activityType', e.target.value)}>
                      {ACTIVITY_TYPES.map((t) => (
                        <option key={t}>{t}</option>
                      ))}
                    </Select>
                  )}
                </Field>
                <Field label="Minutes" error={errors.duration} className="col-span-2 sm:col-span-1">
                  {(p) => <Input {...p} inputMode="numeric" value={form.duration} onChange={(e) => set('duration', e.target.value.replace(/[^0-9]/g, '').slice(0, 3))} />}
                </Field>
                <Field label="Distance (km)" optional error={errors.distance}>
                  {(p) => <Input {...p} inputMode="decimal" value={form.distance} onChange={(e) => set('distance', e.target.value.replace(/[^0-9.]/g, '').slice(0, 6))} placeholder="5.0" />}
                </Field>
                <Field label="Avg heart rate" optional error={errors.heartRate} hint={ble.status === 'connected' ? 'Live from your strap' : undefined}>
                  {(p) => <Input {...p} inputMode="numeric" value={form.heartRate} onChange={(e) => set('heartRate', e.target.value.replace(/[^0-9]/g, '').slice(0, 3))} placeholder="BPM" />}
                </Field>
                <div className="col-span-2">
                  <p className="mb-1.5 text-[13px] font-medium text-slate-700 dark:text-slate-300" id="setting-label">
                    Setting
                  </p>
                  <SegmentedControl
                    label="Setting"
                    value={form.outdoor}
                    onChange={(v) => set('outdoor', v)}
                    options={[
                      { value: 'outdoor', label: 'Outdoors' },
                      { value: 'indoor', label: 'Indoors (filtered)' },
                    ]}
                  />
                </div>
                <div className="col-span-2 flex justify-end border-t border-slate-100 pt-4 dark:border-slate-800">
                  <Button type="submit" variant="primary" disabled={saving}>
                    {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Plus className="h-4 w-4" aria-hidden="true" />}
                    Save workout
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>

          <Card className="p-5">
            <div className="flex gap-3">
              <FileUp className="mt-0.5 h-5 w-5 shrink-0 text-[var(--accent-primary)]" aria-hidden="true" />
              <div className="space-y-1.5 text-[13px] leading-5 text-slate-600 dark:text-slate-400">
                <p className="font-semibold text-slate-900 dark:text-white">Import from any app</p>
                <p>
                  <strong className="font-medium text-slate-800 dark:text-slate-200">Strava:</strong> export an activity as GPX, or import <code className="font-mono text-xs">activities.csv</code> from your account archive.
                </p>
                <p>
                  <strong className="font-medium text-slate-800 dark:text-slate-200">Garmin, Polar, Fitbit, Apple Health:</strong> export GPX or a CSV list (title, duration, distance, heart rate and date are detected, up to 25 rows).
                </p>
              </div>
            </div>
          </Card>
        </div>

        <Card aria-labelledby="ledger-title" className="xl:col-span-7">
          <CardHeader>
            <div>
              <CardTitle id="ledger-title">Your workouts</CardTitle>
              <CardDescription>Stored only on this device.</CardDescription>
            </div>
            <Activity className="h-4 w-4 text-slate-400" aria-hidden="true" />
          </CardHeader>
          <CardContent>
            {status === 'error' ? (
              <Alert tone="danger" action={<Button size="sm" onClick={load}><RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />Retry</Button>}>
                {loadError}
              </Alert>
            ) : status === 'loading' ? (
              <div className="space-y-3">
                {[0, 1, 2].map((k) => (
                  <Skeleton key={k} className="h-16 w-full" />
                ))}
              </div>
            ) : activities.length === 0 ? (
              <EmptyState icon={Activity} title="No workouts yet" description="Log a session, import a GPX/CSV file, or pair a heart-rate strap." />
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {activities.map((a) => (
                  <li key={a.id} className="flex gap-3 py-4 first:pt-0 last:pb-0">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">{a.title}</p>
                        <Badge tone={LOAD_TONE[a.respiratoryLoadIndex]}>{a.respiratoryLoadIndex} load</Badge>
                      </div>
                      <p className="mt-0.5 text-xs text-slate-500 tabular-nums dark:text-slate-400">
                        {new Date(a.recordedAt).toLocaleDateString([], { month: 'short', day: 'numeric' })} · {a.activityType} · {a.durationMin} min
                        {a.distanceKm > 0 ? ` · ${formatDistance(a.distanceKm, user.preferences.distanceUnit)}` : ''}
                        {a.avgHeartRate ? ` · ${a.avgHeartRate} BPM` : ''} · {a.outdoor ? 'Outdoors' : 'Indoors'} · {a.ambientPm25} µg/m³ · {PROVIDER_LABEL[a.provider]}
                      </p>
                      <p className={cn('mt-1.5 text-[13px] leading-5 text-slate-600 dark:text-slate-400')}>{a.guidanceNote}</p>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="w-8 shrink-0 px-0"
                      onClick={() => remove(a)}
                      disabled={deletingId === a.id}
                      aria-label={`Delete ${a.title}`}
                    >
                      {deletingId === a.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
