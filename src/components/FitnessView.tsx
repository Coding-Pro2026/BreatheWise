import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Bluetooth,
  Check,
  Copy,
  Link2,
  Plus,
  RefreshCw,
  Trash2,
  Unlink,
  Upload,
} from 'lucide-react';
import { api, ApiError, formatDistance, isTrustedWindowMessage } from '../lib/api';
import { clampTitle, MAX_DISTANCE_KM, MAX_DURATION_MIN, parseWorkoutCsv } from '../lib/workoutCsv';
import type {
  AirQualityData,
  AuthConfigStatus,
  FitnessActivity,
  FitnessConnection,
  UserAccount,
} from '../types';

interface FitnessViewProps {
  user: UserAccount;
  airQuality: AirQualityData | null;
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function parseGpxText(xmlText: string): {
  title: string;
  durationMin: number;
  distanceKm: number;
  avgHeartRate: number | null;
  recordedAt?: string;
} {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) {
    throw new Error('Invalid GPX file format.');
  }

  const nameNode = doc.querySelector('trk > name') || doc.querySelector('metadata > name');
  const title = clampTitle(nameNode?.textContent || '', 'Imported GPX Workout');

  const points = Array.from(doc.querySelectorAll('trkpt'));
  if (points.length === 0) {
    throw new Error('This GPX file has no track points to import.');
  }

  // Garmin/Strava TrackPointExtension heart-rate samples (<gpxtpx:hr>), namespace-agnostic
  const hrSamples = Array.from(doc.getElementsByTagNameNS('*', 'hr'))
    .map((n) => Number(n.textContent))
    .filter((v) => Number.isFinite(v) && v >= 30 && v <= 240);
  const avgHeartRate =
    hrSamples.length > 0 ? Math.round(hrSamples.reduce((s, v) => s + v, 0) / hrSamples.length) : null;
  let distanceKm = 0;
  let firstTime: number | null = null;
  let lastTime: number | null = null;

  for (let i = 0; i < points.length; i++) {
    const lat = Number(points[i].getAttribute('lat'));
    const lon = Number(points[i].getAttribute('lon'));
    const timeText = points[i].querySelector('time')?.textContent?.trim();
    if (timeText) {
      const ts = Date.parse(timeText);
      if (Number.isFinite(ts)) {
        if (firstTime === null) firstTime = ts;
        lastTime = ts;
      }
    }
    if (i > 0) {
      const prevLat = Number(points[i - 1].getAttribute('lat'));
      const prevLon = Number(points[i - 1].getAttribute('lon'));
      if (Number.isFinite(lat) && Number.isFinite(lon) && Number.isFinite(prevLat) && Number.isFinite(prevLon)) {
        distanceKm += haversineKm(prevLat, prevLon, lat, lon);
      }
    }
  }

  const durationMin =
    firstTime !== null && lastTime !== null && lastTime > firstTime
      ? Math.max(1, Math.round((lastTime - firstTime) / 60_000))
      : Math.max(15, Math.round(distanceKm * 7));

  return {
    title,
    durationMin: Math.min(MAX_DURATION_MIN, durationMin),
    distanceKm: Number(Math.min(MAX_DISTANCE_KM, distanceKm).toFixed(2)),
    avgHeartRate: avgHeartRate !== null && avgHeartRate >= 40 && avgHeartRate <= 230 ? avgHeartRate : null,
    recordedAt: firstTime !== null ? new Date(firstTime).toISOString() : undefined,
  };
}

function getLoadBadgeStyle(load: FitnessActivity['respiratoryLoadIndex']): string {
  switch (load) {
    case 'Low':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'Moderate':
      return 'text-amber-700 dark:text-amber-400';
    case 'Elevated':
      return 'text-orange-700 dark:text-orange-400';
    case 'High':
      return 'text-rose-700 dark:text-rose-400';
  }
}

export function FitnessView({ user, airQuality }: FitnessViewProps) {
  const [connections, setConnections] = useState<FitnessConnection[]>([]);
  const [activities, setActivities] = useState<FitnessActivity[]>([]);
  const [authConfig, setAuthConfig] = useState<AuthConfigStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyProvider, setBusyProvider] = useState<string | null>(null);
  const [setupGuideProvider, setSetupGuideProvider] = useState<'strava' | 'fitbit' | null>(null);
  const [copiedUri, setCopiedUri] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Manual workout log
  const [title, setTitle] = useState('');
  const [activityType, setActivityType] = useState('Running');
  const [durationMin, setDurationMin] = useState(35);
  const [distanceKm, setDistanceKm] = useState(5.0);
  const [avgHr, setAvgHr] = useState<string>('142');
  const [outdoor, setOutdoor] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Web Bluetooth HR sensor state
  const [bleBpm, setBleBpm] = useState<number | null>(null);
  const [bleDeviceName, setBleDeviceName] = useState<string | null>(null);
  const [bleConnecting, setBleConnecting] = useState(false);
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const bleDisconnectRef = useRef<(() => void) | null>(null);

  // Release the Bluetooth GATT connection when leaving the view
  useEffect(() => () => bleDisconnectRef.current?.(), []);

  const loadStatus = async () => {
    setLoading(true);
    try {
      const [statusRes, configRes] = await Promise.all([api.getFitnessStatus(), api.getAuthConfig()]);
      setConnections(statusRes.connections);
      setActivities(statusRes.activities);
      setAuthConfig(configRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load fitness integrations.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadStatus();
  }, []);

  useEffect(() => {
    const handleMessage = async (event: MessageEvent) => {
      // Only our own OAuth popup (same origin) may report connection results
      if (!isTrustedWindowMessage(event)) return;
      if (event.data?.type === 'FITNESS_OAUTH_SUCCESS') {
        const provider = event.data.provider;
        if (provider !== 'strava' && provider !== 'fitbit') return;
        setNotice(`Connected ${provider.toUpperCase()} securely. Syncing recent workouts...`);
        await loadStatus();
        try {
          const syncRes = await api.syncFitnessProvider(provider);
          setActivities(syncRes.activities);
          setNotice(`Synced ${syncRes.importedCount} new workout(s) from ${provider.toUpperCase()}.`);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Connected, but initial sync failed.');
        } finally {
          setBusyProvider(null);
        }
      } else if (event.data?.type === 'FITNESS_OAUTH_ERROR') {
        setBusyProvider(null);
        setError(typeof event.data.error === 'string' ? event.data.error : 'Fitness app connection was cancelled.');
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  const handleConnectProvider = async (provider: 'strava' | 'fitbit') => {
    setError(null);
    setNotice(null);
    const conn = connections.find((c) => c.provider === provider);
    if (conn && !conn.configuredOnServer) {
      setSetupGuideProvider(provider);
      return;
    }

    setBusyProvider(provider);
    try {
      const { url } = await api.getFitnessOAuthUrl(provider);
      const popup = window.open(url, `breathewise_${provider}_oauth`, 'width=560,height=680');
      if (!popup) {
        setBusyProvider(null);
        setError('Popup blocked. Please enable popups to connect your fitness account.');
        return;
      }
      // Reset the button if the popup is closed without completing authorization
      const watch = window.setInterval(() => {
        if (popup.closed) {
          window.clearInterval(watch);
          setBusyProvider((current) => (current === provider ? null : current));
        }
      }, 700);
    } catch (err) {
      setBusyProvider(null);
      if (err instanceof ApiError && err.status === 503) {
        setSetupGuideProvider(provider);
      } else {
        setError(err instanceof Error ? err.message : `Unable to connect ${provider}.`);
      }
    }
  };

  const handleSyncProvider = async (provider: 'strava' | 'fitbit') => {
    setBusyProvider(provider);
    setError(null);
    setNotice(null);
    try {
      const res = await api.syncFitnessProvider(provider);
      setActivities(res.activities);
      setNotice(`Imported ${res.importedCount} new activity record(s) from ${provider.toUpperCase()}.`);
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sync failed.');
    } finally {
      setBusyProvider(null);
    }
  };

  const handleDisconnectProvider = async (provider: 'strava' | 'fitbit') => {
    if (!window.confirm(`Disconnect ${provider === 'strava' ? 'Strava' : 'Fitbit'} and delete its stored tokens?`)) return;
    setBusyProvider(provider);
    setError(null);
    try {
      await api.disconnectFitnessProvider(provider);
      setNotice(`Disconnected ${provider.toUpperCase()} and deleted stored tokens.`);
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Disconnect failed.');
    } finally {
      setBusyProvider(null);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setNotice(null);

    if (file.size > 2 * 1024 * 1024) {
      setError('Workout file must be smaller than 2 MB.');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    setImporting(true);
    try {
      const text = await file.text();
      const lowerName = file.name.toLowerCase();
      if (lowerName.endsWith('.gpx')) {
        const parsed = parseGpxText(text);
        const res = await api.importFitnessActivity({
          provider: 'gpx_import',
          title: parsed.title,
          activityType: 'Outdoor GPS Session',
          durationMin: parsed.durationMin,
          distanceKm: parsed.distanceKm,
          avgHeartRate: parsed.avgHeartRate,
          outdoor: true,
          recordedAt: parsed.recordedAt,
        });
        setActivities(res.activities);
        setNotice(
          `Imported GPX workout "${parsed.title}" (${formatDistance(parsed.distanceKm, user.preferences.distanceUnit)}) and scored smog exposure.`
        );
      } else if (lowerName.endsWith('.csv')) {
        const workouts = parseWorkoutCsv(text, file.name);
        let imported = 0;
        let lastError: string | null = null;
        for (const w of workouts) {
          try {
            const res = await api.importFitnessActivity({ provider: 'gpx_import', ...w });
            setActivities(res.activities);
            imported += 1;
          } catch (err) {
            lastError = err instanceof Error ? err.message : 'Import failed.';
          }
        }
        if (imported === 0) {
          throw new Error(lastError || 'None of the CSV rows could be imported.');
        }
        const skipped = workouts.length - imported;
        setNotice(
          `Imported ${imported} workout${imported === 1 ? '' : 's'} from CSV into your private fitness ledger${
            skipped > 0 ? ` (${skipped} skipped${lastError ? `: ${lastError}` : ''})` : ''
          }.`
        );
      } else {
        throw new Error('Please choose a .gpx or .csv workout export file.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to parse workout file.');
    } finally {
      setImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleBluetoothPair = async () => {
    setError(null);
    setNotice(null);
    const nav = navigator as Navigator & {
      bluetooth?: {
        requestDevice: (opts: { filters: Array<{ services: string[] }> }) => Promise<{
          name?: string;
          addEventListener?: (event: string, cb: () => void) => void;
          gatt?: {
            connected?: boolean;
            disconnect?: () => void;
            connect: () => Promise<{
              getPrimaryService: (service: string) => Promise<{
                getCharacteristic: (char: string) => Promise<{
                  startNotifications: () => Promise<void>;
                  addEventListener: (
                    event: string,
                    cb: (e: { target: { value: DataView } }) => void
                  ) => void;
                }>;
              }>;
            }>;
          };
        }>;
      };
    };

    if (!nav.bluetooth) {
      setError(
        'Direct Web Bluetooth pairing requires a Chromium desktop/Android browser with Bluetooth enabled. You can still sync via Strava, Fitbit, or GPX/CSV file upload.'
      );
      return;
    }

    setBleConnecting(true);
    try {
      const device = await nav.bluetooth.requestDevice({
        filters: [{ services: ['heart_rate'] }],
      });
      bleDisconnectRef.current?.();
      setBleDeviceName(device.name || 'Bluetooth Heart-Rate Strap');
      device.addEventListener?.('gattserverdisconnected', () => {
        setBleBpm(null);
        setNotice('Heart-rate sensor disconnected.');
      });
      bleDisconnectRef.current = () => {
        if (device.gatt?.connected) device.gatt.disconnect?.();
      };
      const server = await device.gatt?.connect();
      if (!server) throw new Error('Could not open GATT connection.');
      const service = await server.getPrimaryService('heart_rate');
      const characteristic = await service.getCharacteristic('heart_rate_measurement');
      await characteristic.startNotifications();
      characteristic.addEventListener('characteristicvaluechanged', (ev) => {
        const value = ev.target.value;
        if (!value || value.byteLength < 2) return;
        const flags = value.getUint8(0);
        // Heart Rate Measurement: bit 0 of flags selects UINT8 vs UINT16 BPM format
        const bpm = (flags & 0x01) === 0 ? value.getUint8(1) : value.byteLength >= 3 ? value.getUint16(1, true) : NaN;
        if (!Number.isFinite(bpm) || bpm <= 0) return;
        setBleBpm(bpm);
        setAvgHr(String(bpm));
      });
      setNotice(`Paired with ${device.name || 'Heart-Rate Monitor'}. Live BPM will auto-fill your session log.`);
    } catch (err) {
      // The user dismissing the device chooser is not an error worth shouting about
      const name = err && typeof err === 'object' && 'name' in err ? String((err as { name: unknown }).name) : '';
      if (name === 'NotFoundError') {
        setNotice('Bluetooth pairing cancelled.');
      } else {
        setError(err instanceof Error ? err.message : 'Bluetooth pairing failed.');
      }
    } finally {
      setBleConnecting(false);
    }
  };

  const handleManualLog = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const hrNum = avgHr.trim() ? Math.round(Number(avgHr)) : null;
      if (hrNum !== null && (!Number.isFinite(hrNum) || hrNum < 40 || hrNum > 230)) {
        throw new Error('Average heart rate must be between 40 and 230 BPM (or left empty).');
      }
      const duration = Math.round(Number(durationMin));
      if (!Number.isFinite(duration) || duration < 1 || duration > MAX_DURATION_MIN) {
        throw new Error(`Duration must be between 1 and ${MAX_DURATION_MIN} minutes.`);
      }
      const distance = Number(distanceKm);
      if (!Number.isFinite(distance) || distance < 0 || distance > MAX_DISTANCE_KM) {
        throw new Error(`Distance must be between 0 and ${MAX_DISTANCE_KM} km.`);
      }
      const res = await api.importFitnessActivity({
        provider: bleBpm !== null ? 'ble_sensor' : 'manual',
        title: clampTitle(title, `${outdoor ? 'Outdoor' : 'Indoor'} ${activityType}`),
        activityType,
        durationMin: duration,
        distanceKm: Number(distance.toFixed(2)),
        avgHeartRate: hrNum,
        outdoor,
      });
      setActivities(res.activities);
      setTitle('');
      setNotice('Workout saved privately with real-time PM2.5 respiratory load analysis.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save workout.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteActivity = async (id: string) => {
    if (!window.confirm('Delete this workout from your private ledger?')) return;
    try {
      await api.deleteFitnessActivity(id);
      setActivities((prev) => prev.filter((a) => a.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete record.');
    }
  };

  const activeCallbackUrl =
    setupGuideProvider && authConfig
      ? `${authConfig.appUrl}/auth/fitness/${setupGuideProvider}/callback`
      : setupGuideProvider
      ? `${window.location.origin}/auth/fitness/${setupGuideProvider}/callback`
      : '';

  const copyCallback = async () => {
    try {
      await navigator.clipboard.writeText(activeCallbackUrl);
      setCopiedUri(true);
      setTimeout(() => setCopiedUri(false), 2000);
    } catch {
      // Ignore
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Summary */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            Connected Fitness Apps & Wearable Exertion Guard
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-2xl leading-relaxed">
            Sync workouts directly from Strava, Fitbit, GPX/CSV wearable exports, or a Bluetooth
            heart-rate strap. BreatheWise pairs exertion with live {user.profile.city} PM2.5
            {airQuality ? ` (${airQuality.current.pm25} µg/m³)` : ''} to score respiratory load.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <input
            ref={fileInputRef}
            type="file"
            accept=".gpx,.csv"
            onChange={handleFileUpload}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={importing}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-60 transition-colors whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{importing ? 'Importing...' : 'Import GPX / CSV'}</span>
          </button>

          <button
            type="button"
            onClick={handleBluetoothPair}
            disabled={bleConnecting}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-60 transition-colors whitespace-nowrap"
          >
            <Bluetooth className="w-3.5 h-3.5" />
            <span>
              {bleConnecting
                ? 'Scanning...'
                : bleBpm
                ? `${bleDeviceName}: ${bleBpm} BPM`
                : 'Pair Heart-Rate Wearable'}
            </span>
          </button>
        </div>
      </div>

      {notice && (
        <div className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-300">
          {notice}
        </div>
      )}

      {error && (
        <div className="p-3.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* OAuth Provider Cards: Strava & Fitbit */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {(['strava', 'fitbit'] as const).map((provider) => {
          const conn = connections.find((c) => c.provider === provider);
          const label = provider === 'strava' ? 'Strava' : 'Fitbit';
          const description =
            provider === 'strava'
              ? 'Pulls outdoor runs, rides, and walks with heart-rate telemetry via encrypted OAuth 2.0 tokens.'
              : 'Syncs daily activity logs, active minutes, and heart-rate zones from your Fitbit wearable.';

          return (
            <div
              key={provider}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4"
            >
              <div>
                <div className="flex items-center justify-between gap-3">
                  <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                    {label} Direct Sync
                  </h3>
                  <span
                    className={`text-xs font-medium ${
                      conn?.connected
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {conn?.connected ? `Connected · ${conn.athleteName || label}` : 'Not connected'}
                  </span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">
                  {description}
                </p>
                {conn?.lastSyncedAt && (
                  <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-2">
                    Last synced: {new Date(conn.lastSyncedAt).toLocaleString()}
                  </p>
                )}
              </div>

              <div className="flex items-center gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                {conn?.connected ? (
                  <>
                    <button
                      type="button"
                      disabled={busyProvider === provider}
                      onClick={() => handleSyncProvider(provider)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-60 transition-colors"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${busyProvider === provider ? 'animate-spin' : ''}`}
                      />
                      <span>Sync Latest Activities</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyProvider === provider}
                      onClick={() => handleDisconnectProvider(provider)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                    >
                      <Unlink className="w-3.5 h-3.5" />
                      <span>Disconnect</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={busyProvider === provider || loading}
                    onClick={() => handleConnectProvider(provider)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-slate-100 dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white disabled:opacity-60 transition-colors"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    <span>
                      {busyProvider === provider
                        ? 'Authorizing...'
                        : `Connect ${label} Account`}
                    </span>
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Transparent OAuth Callback Setup Guide when server secrets aren't configured yet */}
      {setupGuideProvider && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 text-xs text-slate-700 dark:text-slate-300 space-y-2.5">
          <div className="flex items-center justify-between">
            <p className="font-semibold text-sm text-slate-900 dark:text-white">
              Configure {setupGuideProvider === 'strava' ? 'Strava' : 'Fitbit'} OAuth Credentials
            </p>
            <button
              type="button"
              onClick={() => setSetupGuideProvider(null)}
              className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            >
              Dismiss
            </button>
          </div>
          <p className="leading-relaxed">
            To connect live {setupGuideProvider === 'strava' ? 'Strava' : 'Fitbit'} accounts, add{' '}
            <code className="font-mono">
              {setupGuideProvider === 'strava' ? 'STRAVA_CLIENT_ID' : 'FITBIT_CLIENT_ID'}
            </code>{' '}
            and{' '}
            <code className="font-mono">
              {setupGuideProvider === 'strava' ? 'STRAVA_CLIENT_SECRET' : 'FITBIT_CLIENT_SECRET'}
            </code>{' '}
            in Settings → Secrets, and register this exact callback URL in your developer portal:
          </p>
          <div className="flex items-center gap-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2">
            <code className="font-mono text-[11px] truncate flex-1">{activeCallbackUrl}</code>
            <button
              type="button"
              onClick={copyCallback}
              className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white shrink-0"
            >
              {copiedUri ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedUri ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
          <p className="text-slate-500 dark:text-slate-400">
            In the meantime, you can immediately upload GPX/CSV exports from Apple Health, Garmin,
            or Strava, pair a Bluetooth heart-rate monitor, or log a workout below.
          </p>
        </div>
      )}

      {/* Manual / Live BLE Workout Logger */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
        <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white mb-4">
          Log Workout & Calculate Air-Adjusted Respiratory Load
        </h3>
        <form onSubmit={handleManualLog} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
          <div className="lg:col-span-2">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Session Title
            </label>
            <input
              type="text"
              maxLength={100}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Morning Park Tempo Run"
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Type
            </label>
            <select
              value={activityType}
              onChange={(e) => setActivityType(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
            >
              <option value="Running">Running</option>
              <option value="Cycling">Cycling</option>
              <option value="Brisk Walk">Brisk Walk</option>
              <option value="Indoor Cardio">Indoor Cardio</option>
              <option value="Yoga / Mobility">Yoga / Mobility</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Minutes
            </label>
            <input
              type="number"
              min={1}
              max={600}
              required
              value={durationMin}
              onChange={(e) => setDurationMin(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Distance (km)
            </label>
            <input
              type="number"
              min={0}
              max={250}
              step={0.1}
              value={distanceKm}
              onChange={(e) => setDistanceKm(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Avg HR (BPM)
            </label>
            <input
              type="number"
              min={40}
              max={230}
              value={avgHr}
              onChange={(e) => setAvgHr(e.target.value)}
              placeholder="Optional"
              className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
            />
          </div>

          <div className="sm:col-span-2 lg:col-span-6 flex flex-wrap items-center justify-between gap-3 pt-2">
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => setOutdoor(true)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  outdoor
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Outdoor Exposure
              </button>
              <button
                type="button"
                onClick={() => setOutdoor(false)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  !outdoor
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Indoor Filtered
              </button>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-60 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{submitting ? 'Scoring...' : 'Save & Score Workout'}</span>
            </button>
          </div>
        </form>
      </div>

      {/* Private Activity Ledger */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-[var(--accent-primary)]" />
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Private Workout & Respiratory Exposure Ledger
            </h3>
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Visible only to you
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/60">
                <th className="py-3 pl-5 pr-3">Session</th>
                <th className="py-3 px-3">Setting</th>
                <th className="py-3 px-3 text-right">Duration</th>
                <th className="py-3 px-3 text-right">Distance</th>
                <th className="py-3 px-3 text-right">PM2.5</th>
                <th className="py-3 px-3">Respiratory Load</th>
                <th className="py-3 pl-3 pr-5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {activities.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-xs text-slate-500">
                    No synced workouts yet. Connect Strava/Fitbit, upload a GPX/CSV file, or log a session above.
                  </td>
                </tr>
              ) : (
                activities.map((act) => (
                  <tr key={act.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-3.5 pl-5 pr-3">
                      <p className="font-medium text-slate-900 dark:text-white">{act.title}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {act.activityType} · {act.provider.replace('_', ' ')}
                        {act.avgHeartRate ? ` · ${act.avgHeartRate} BPM` : ''}
                      </p>
                      <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 max-w-md leading-relaxed">
                        {act.guidanceNote}
                      </p>
                    </td>
                    <td className="py-3.5 px-3 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {act.outdoor ? 'Outdoor' : 'Indoor'}
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {act.durationMin} min
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {formatDistance(act.distanceKm, user.preferences.distanceUnit)}
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {act.ambientPm25} µg/m³
                    </td>
                    <td className={`py-3.5 px-3 text-xs font-semibold whitespace-nowrap ${getLoadBadgeStyle(act.respiratoryLoadIndex)}`}>
                      {act.respiratoryLoadIndex} Load
                    </td>
                    <td className="py-3.5 pl-3 pr-5 text-right">
                      <button
                        type="button"
                        onClick={() => handleDeleteActivity(act.id)}
                        className="p-1.5 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 transition-colors"
                        aria-label={`Delete ${act.title}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
