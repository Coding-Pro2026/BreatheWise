import React, { useEffect, useState } from 'react';
import { CheckCircle2, CloudSun, ExternalLink, Eye, EyeOff, KeyRound, RefreshCw, ShieldCheck, Sparkles, Trash2, XCircle } from 'lucide-react';
import { DEFAULT_GEMINI_MODEL, testGeminiKey } from '../lib/ai';
import { testOpenMeteoConnection } from '../lib/airQuality';
import { getSettings, isStoragePersistent, saveSettings, subscribeSettings } from '../lib/storage';
import type { AppSettings } from '../types';

type Status = { kind: 'idle' | 'testing' | 'ok' | 'error'; message?: string };

const inputClass =
  'w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--accent-ring)] focus:border-[var(--accent-primary)]';

function StatusLine({ status }: { status: Status }) {
  if (status.kind === 'idle' || !status.message) return null;
  const styles =
    status.kind === 'ok'
      ? 'text-emerald-700 dark:text-emerald-400'
      : status.kind === 'error'
      ? 'text-rose-700 dark:text-rose-400'
      : 'text-slate-500 dark:text-slate-400';
  const Icon = status.kind === 'ok' ? CheckCircle2 : status.kind === 'error' ? XCircle : RefreshCw;
  return (
    <p role="status" className={`flex items-start gap-1.5 text-xs ${styles}`}>
      <Icon className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${status.kind === 'testing' ? 'animate-spin' : ''}`} />
      <span>{status.message}</span>
    </p>
  );
}

function maskKey(key: string): string {
  return key.length <= 8 ? '••••' : `${key.slice(0, 4)}••••${key.slice(-4)}`;
}

export function ApiKeysView() {
  const [settings, setSettings] = useState<AppSettings>(getSettings());
  const [geminiDraft, setGeminiDraft] = useState(settings.geminiApiKey);
  const [meteoDraft, setMeteoDraft] = useState(settings.openMeteoApiKey);
  const [showGemini, setShowGemini] = useState(false);
  const [showMeteo, setShowMeteo] = useState(false);
  const [models, setModels] = useState<string[]>([]);
  const [geminiStatus, setGeminiStatus] = useState<Status>({ kind: 'idle' });
  const [meteoStatus, setMeteoStatus] = useState<Status>({ kind: 'idle' });
  const persistent = isStoragePersistent();
  const [saveError, setSaveError] = useState<string | null>(null);

  /** saveSettings can throw when browser storage is full; surface that instead of crashing. */
  const safeSave = (patch: Partial<AppSettings>): boolean => {
    try {
      saveSettings(patch);
      setSaveError(null);
      return true;
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Could not save settings.');
      return false;
    }
  };

  useEffect(
    () =>
      subscribeSettings((next) => {
        setSettings(next);
        setGeminiDraft(next.geminiApiKey);
        setMeteoDraft(next.openMeteoApiKey);
      }),
    []
  );

  // Check the live weather feed once on open so users can see it works without any key
  useEffect(() => {
    let active = true;
    setMeteoStatus({ kind: 'testing', message: 'Checking live weather & air quality feed...' });
    testOpenMeteoConnection(getSettings().openMeteoApiKey).then((r) => {
      if (active) setMeteoStatus({ kind: r.ok ? 'ok' : 'error', message: r.message });
    });
    return () => {
      active = false;
    };
  }, []);

  const handleSaveGemini = async (e: React.FormEvent) => {
    e.preventDefault();
    const key = geminiDraft.trim();
    if (!key) {
      setGeminiStatus({ kind: 'error', message: 'Paste your Gemini API key first.' });
      return;
    }
    setGeminiStatus({ kind: 'testing', message: 'Verifying key with Google and finding available models...' });
    const result = await testGeminiKey(key, settings.geminiModel);
    if (!result.ok) {
      setGeminiStatus({ kind: 'error', message: result.error });
      return;
    }
    setModels(result.models);
    if (safeSave({ geminiApiKey: key, geminiModel: result.model })) {
      setGeminiStatus({ kind: 'ok', message: `Key verified. GenAI answers will use ${result.model}.` });
    } else {
      setGeminiStatus({ kind: 'idle' });
    }
  };

  const handleRemoveGemini = () => {
    if (!safeSave({ geminiApiKey: '', geminiModel: '' })) return;
    setModels([]);
    setGeminiDraft('');
    setGeminiStatus({ kind: 'ok', message: 'Gemini key removed. Built-in guidance will be used.' });
  };

  const handleSaveMeteo = async (e: React.FormEvent) => {
    e.preventDefault();
    const key = meteoDraft.trim();
    setMeteoStatus({ kind: 'testing', message: 'Testing Open-Meteo connection...' });
    const r = await testOpenMeteoConnection(key);
    if (!r.ok) {
      setMeteoStatus({ kind: 'error', message: r.message });
      return;
    }
    if (safeSave({ openMeteoApiKey: key })) setMeteoStatus({ kind: 'ok', message: r.message });
    else setMeteoStatus({ kind: 'idle' });
  };

  const handleRemoveMeteo = async () => {
    if (!safeSave({ openMeteoApiKey: '' })) return;
    setMeteoDraft('');
    setMeteoStatus({ kind: 'testing', message: 'Switching back to the free tier...' });
    const r = await testOpenMeteoConnection('');
    setMeteoStatus({ kind: r.ok ? 'ok' : 'error', message: r.message });
  };

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
        <div className="flex items-center gap-2 text-xs font-medium text-[var(--accent-primary)] mb-1">
          <KeyRound className="w-4 h-4" />
          <span>Bring Your Own Key · Stored Only in This Browser</span>
        </div>
        <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">API Keys &amp; Data Sources</h2>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-3xl leading-relaxed">
          BreatheWise works without any keys: live weather and air quality come from Open-Meteo’s free tier, and the
          advisor uses built-in guidance. Add your own Gemini key to get GenAI-written plans, chat answers and health
          forecasts. Keys are sent directly from your browser to the provider, never to a BreatheWise server.
        </p>
      </div>

      {saveError && (
        <div role="alert" className="p-3.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
          {saveError}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
        {/* Gemini */}
        <form onSubmit={handleSaveGemini} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[var(--accent-primary)]" />
                Google Gemini (GenAI)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Optional. Powers AI plans, chat and health forecasts.</p>
            </div>
            <span
              className={`text-xs font-semibold whitespace-nowrap ${
                settings.geminiApiKey ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {settings.geminiApiKey ? `Active · ${maskKey(settings.geminiApiKey)}` : 'Not set · built-in guidance'}
            </span>
          </div>

          <div>
            <label htmlFor="gemini-key" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Gemini API key
            </label>
            <div className="relative">
              <input
                id="gemini-key"
                type={showGemini ? 'text' : 'password'}
                autoComplete="off"
                spellCheck={false}
                maxLength={200}
                value={geminiDraft}
                onChange={(e) => setGeminiDraft(e.target.value)}
                placeholder="AIza..."
                className={`${inputClass} pr-10`}
              />
              <button
                type="button"
                onClick={() => setShowGemini((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                aria-label={showGemini ? 'Hide Gemini key' : 'Show Gemini key'}
              >
                {showGemini ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <a
              href="https://aistudio.google.com/apikey"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs text-[var(--accent-primary)] hover:underline mt-1.5"
            >
              Get a free key in Google AI Studio <ExternalLink className="w-3 h-3" />
            </a>
          </div>

          {(models.length > 0 || settings.geminiModel) && (
            <div>
              <label htmlFor="gemini-model" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Model
              </label>
              {models.length > 0 ? (
                <select
                  id="gemini-model"
                  value={settings.geminiModel}
                  onChange={(e) => {
                    if (safeSave({ geminiModel: e.target.value })) {
                      setGeminiStatus({ kind: 'ok', message: `GenAI answers will use ${e.target.value}.` });
                    }
                  }}
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                >
                  {models.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              ) : (
                <p className="text-xs font-mono text-slate-700 dark:text-slate-300">
                  {settings.geminiModel || DEFAULT_GEMINI_MODEL}{' '}
                  <span className="font-sans text-slate-500">(click “Test &amp; Save” to list other models)</span>
                </p>
              )}
            </div>
          )}

          <StatusLine status={geminiStatus} />

          <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="submit"
              disabled={geminiStatus.kind === 'testing'}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-60"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{geminiStatus.kind === 'testing' ? 'Testing...' : 'Test & Save Key'}</span>
            </button>
            {settings.geminiApiKey && (
              <button
                type="button"
                onClick={handleRemoveGemini}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-900 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Remove Key</span>
              </button>
            )}
          </div>
        </form>

        {/* Open-Meteo */}
        <form onSubmit={handleSaveMeteo} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <CloudSun className="w-4 h-4 text-[var(--accent-primary)]" />
                Live Weather &amp; Air Quality (Open-Meteo)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Works with no key on the free, non-commercial tier.
              </p>
            </div>
            <span
              className={`text-xs font-semibold whitespace-nowrap ${
                settings.openMeteoApiKey ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {settings.openMeteoApiKey ? `Commercial · ${maskKey(settings.openMeteoApiKey)}` : 'Free tier'}
            </span>
          </div>

          <StatusLine status={meteoStatus} />

          <div>
            <label htmlFor="meteo-key" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Open-Meteo API key <span className="font-normal text-slate-400">(optional, for commercial use or higher limits)</span>
            </label>
            <div className="relative">
              <input
                id="meteo-key"
                type={showMeteo ? 'text' : 'password'}
                autoComplete="off"
                spellCheck={false}
                maxLength={200}
                value={meteoDraft}
                onChange={(e) => setMeteoDraft(e.target.value)}
                placeholder="Leave empty to use the free tier"
                className={`${inputClass} pr-10`}
              />
              <button
                type="button"
                onClick={() => setShowMeteo((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                aria-label={showMeteo ? 'Hide Open-Meteo key' : 'Show Open-Meteo key'}
              >
                {showMeteo ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <a
              href="https://open-meteo.com/en/pricing"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs text-[var(--accent-primary)] hover:underline mt-1.5"
            >
              About Open-Meteo plans <ExternalLink className="w-3 h-3" />
            </a>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="submit"
              disabled={meteoStatus.kind === 'testing'}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-slate-100 dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${meteoStatus.kind === 'testing' ? 'animate-spin' : ''}`} />
              <span>{meteoDraft.trim() ? 'Test & Save Key' : 'Test Connection'}</span>
            </button>
            {settings.openMeteoApiKey && (
              <button
                type="button"
                onClick={handleRemoveMeteo}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-900 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Use Free Tier</span>
              </button>
            )}
          </div>
        </form>
      </div>

      {/* Key storage */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
        <label className="flex items-start justify-between gap-4 cursor-pointer">
          <div>
            <p className="text-sm font-medium text-slate-900 dark:text-white">Remember keys on this device</p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              On: keys are saved in this browser’s local storage. Off: keys are kept only until you close this tab.
              {!persistent && ' (This browser is blocking storage, so keys last for this tab only.)'}
            </p>
          </div>
          <input
            type="checkbox"
            checked={settings.rememberKeys}
            onChange={(e) => safeSave({ rememberKeys: e.target.checked })}
            className="mt-1 h-4 w-4 rounded border-slate-300 text-[var(--accent-primary)] focus:ring-[var(--accent-ring)]"
          />
        </label>
        <p className="flex items-start gap-2 text-xs text-slate-500 dark:text-slate-400 pt-3 border-t border-slate-100 dark:border-slate-800">
          <ShieldCheck className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
          <span>
            Keys are never included in data exports. Use a key restricted to the Generative Language API, and avoid
            saving keys on shared computers.
          </span>
        </p>
      </div>
    </div>
  );
}
