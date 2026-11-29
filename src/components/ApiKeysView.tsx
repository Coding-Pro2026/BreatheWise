import type React from 'react';
import { useEffect, useState } from 'react';
import { CheckCircle2, CloudSun, ExternalLink, Eye, EyeOff, Loader2, ShieldCheck, Sparkles, XCircle } from 'lucide-react';
import { DEFAULT_GEMINI_MODEL, testGeminiKey } from '../lib/ai';
import { testOpenMeteoConnection } from '../lib/airQuality';
import { errorMessage } from '../lib/errors';
import { getSettings, isStoragePersistent, saveSettings, subscribeSettings } from '../lib/storage';
import { cn } from '../lib/cn';
import { Button } from './ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { Field, Input, Select, Switch } from './ui/field';
import { Alert, Badge, PageHeader } from './ui/feedback';
import { useToast } from './ui/toast';
import type { AppSettings } from '../types';

type Status = { kind: 'idle' | 'testing' | 'ok' | 'error'; message?: string };

function maskKey(key: string): string {
  return key.length <= 8 ? '••••' : `${key.slice(0, 4)}••••${key.slice(-4)}`;
}

function StatusLine({ status }: { status: Status }) {
  if (status.kind === 'idle' || !status.message) return null;
  const Icon = status.kind === 'ok' ? CheckCircle2 : status.kind === 'error' ? XCircle : Loader2;
  return (
    <p
      role={status.kind === 'error' ? 'alert' : 'status'}
      className={cn(
        'flex items-start gap-1.5 text-[13px] leading-5',
        status.kind === 'ok' ? 'text-emerald-700 dark:text-emerald-400' : status.kind === 'error' ? 'text-red-700 dark:text-red-400' : 'text-slate-500 dark:text-slate-400'
      )}
    >
      <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', status.kind === 'testing' && 'animate-spin')} aria-hidden="true" />
      {status.message}
    </p>
  );
}

interface SecretInputProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  /** Used in the show/hide button's accessible name. */
  label: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean;
}

function SecretInput({ value, onChange, placeholder, label, ...aria }: SecretInputProps) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <Input
        {...aria}
        type={visible ? 'text' : 'password'}
        autoComplete="off"
        spellCheck={false}
        maxLength={200}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="pr-11 font-mono"
      />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] dark:hover:bg-slate-800 dark:hover:text-slate-200"
        aria-label={visible ? `Hide ${label}` : `Show ${label}`}
        aria-pressed={visible}
      >
        {visible ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
      </button>
    </div>
  );
}

export function ApiKeysView() {
  const toast = useToast();
  const [settings, setSettings] = useState<AppSettings>(getSettings());
  const [geminiDraft, setGeminiDraft] = useState(settings.geminiApiKey);
  const [meteoDraft, setMeteoDraft] = useState(settings.openMeteoApiKey);
  const [models, setModels] = useState<string[]>(settings.geminiModel ? [settings.geminiModel] : []);
  const [gemini, setGemini] = useState<Status>({ kind: 'idle' });
  const [meteo, setMeteo] = useState<Status>({ kind: 'idle' });
  const persistent = isStoragePersistent();

  useEffect(
    () =>
      subscribeSettings((next) => {
        setSettings(next);
        setGeminiDraft(next.geminiApiKey);
        setMeteoDraft(next.openMeteoApiKey);
      }),
    []
  );

  // Show the live weather feed working without any key as soon as the page opens
  useEffect(() => {
    let active = true;
    setMeteo({ kind: 'testing', message: 'Checking the live weather feed…' });
    testOpenMeteoConnection(getSettings().openMeteoApiKey).then((r) => {
      if (active) setMeteo({ kind: r.ok ? 'ok' : 'error', message: r.message });
    });
    return () => {
      active = false;
    };
  }, []);

  const save = (patch: Partial<AppSettings>): boolean => {
    try {
      saveSettings(patch);
      return true;
    } catch (err) {
      toast.error(errorMessage(err, 'Could not save settings.'));
      return false;
    }
  };

  const testAndSaveGemini = async (e: React.FormEvent) => {
    e.preventDefault();
    const key = geminiDraft.trim();
    if (!key) {
      setGemini({ kind: 'error', message: 'Paste your Gemini API key first.' });
      return;
    }
    setGemini({ kind: 'testing', message: 'Checking the key with Google and finding available models…' });
    const result = await testGeminiKey(key, settings.geminiModel);
    if (!result.ok) {
      setGemini({ kind: 'error', message: result.error });
      return;
    }
    setModels(result.models);
    if (save({ geminiApiKey: key, geminiModel: result.model })) {
      setGemini({ kind: 'ok', message: `Key verified. Answers will use ${result.model}.` });
      toast.success('Gemini key saved.');
    } else {
      setGemini({ kind: 'idle' });
    }
  };

  const removeGemini = () => {
    if (!save({ geminiApiKey: '', geminiModel: '' })) return;
    setModels([]);
    setGemini({ kind: 'idle' });
    toast.success('Gemini key removed. Built-in guidance will be used.');
  };

  const testAndSaveMeteo = async (e: React.FormEvent) => {
    e.preventDefault();
    const key = meteoDraft.trim();
    setMeteo({ kind: 'testing', message: 'Testing the Open-Meteo connection…' });
    const r = await testOpenMeteoConnection(key);
    if (!r.ok) {
      setMeteo({ kind: 'error', message: r.message });
      return;
    }
    if (key !== settings.openMeteoApiKey && !save({ openMeteoApiKey: key })) {
      setMeteo({ kind: 'idle' });
      return;
    }
    setMeteo({ kind: 'ok', message: r.message });
  };

  const switchToFreeTier = async () => {
    if (!save({ openMeteoApiKey: '' })) return;
    setMeteo({ kind: 'testing', message: 'Switching to the free tier…' });
    const r = await testOpenMeteoConnection('');
    setMeteo({ kind: r.ok ? 'ok' : 'error', message: r.message });
  };

  const geminiDirty = geminiDraft.trim() !== settings.geminiApiKey;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Settings"
        title="API keys"
        description="BreatheWise works without any keys. Add your own Gemini key for AI-written answers. Keys stay in this browser and go only to the provider."
      />

      {!persistent && (
        <Alert tone="warning" title="Keys will last for this tab only">
          This browser is blocking site storage, so saved keys are forgotten when the tab closes.
        </Alert>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card aria-labelledby="gemini-title">
          <CardHeader>
            <div>
              <CardTitle id="gemini-title" className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-[var(--accent-primary)]" aria-hidden="true" />
                Google Gemini
              </CardTitle>
              <CardDescription>Optional. Powers AI plans, chat and health forecasts.</CardDescription>
            </div>
            <Badge tone={settings.geminiApiKey ? 'success' : 'neutral'}>{settings.geminiApiKey ? `Active · ${maskKey(settings.geminiApiKey)}` : 'Not set'}</Badge>
          </CardHeader>
          <CardContent>
            <form onSubmit={testAndSaveGemini} className="space-y-4" noValidate>
              <Field
                label="API key"
                hint={
                  <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-[var(--accent-strong)] hover:underline">
                    Get a free key in Google AI Studio <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    <span className="sr-only">(opens in a new tab)</span>
                  </a>
                }
              >
                {(p) => (
                  <SecretInput
                    {...p}
                    label="Gemini key"
                    value={geminiDraft}
                    onChange={(v) => {
                      setGeminiDraft(v);
                      if (gemini.kind !== 'testing') setGemini({ kind: 'idle' });
                    }}
                    placeholder="AIza…"
                  />
                )}
              </Field>

              {settings.geminiApiKey && models.length > 0 && (
                <Field label="Model" hint={models.length === 1 ? 'Click “Test & save” to list every model this key can use.' : undefined}>
                  {(p) => (
                    <Select
                      {...p}
                      value={settings.geminiModel || DEFAULT_GEMINI_MODEL}
                      onChange={(e) => {
                        if (save({ geminiModel: e.target.value })) setGemini({ kind: 'ok', message: `Answers will use ${e.target.value}.` });
                      }}
                    >
                      {models.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
              )}

              <StatusLine status={gemini} />

              <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
                <Button type="submit" variant="primary" disabled={gemini.kind === 'testing' || (!geminiDirty && Boolean(settings.geminiApiKey) && gemini.kind === 'ok')}>
                  {gemini.kind === 'testing' && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                  Test &amp; save
                </Button>
                {settings.geminiApiKey && (
                  <Button variant="ghost" onClick={removeGemini} disabled={gemini.kind === 'testing'}>
                    Remove key
                  </Button>
                )}
              </div>
            </form>
          </CardContent>
        </Card>

        <Card aria-labelledby="meteo-title">
          <CardHeader>
            <div>
              <CardTitle id="meteo-title" className="flex items-center gap-2">
                <CloudSun className="h-4 w-4 text-[var(--accent-primary)]" aria-hidden="true" />
                Live weather &amp; air quality
              </CardTitle>
              <CardDescription>From Open-Meteo. No key needed for personal use.</CardDescription>
            </div>
            <Badge tone={settings.openMeteoApiKey ? 'success' : 'neutral'}>{settings.openMeteoApiKey ? 'Commercial key' : 'Free tier'}</Badge>
          </CardHeader>
          <CardContent>
            <form onSubmit={testAndSaveMeteo} className="space-y-4" noValidate>
              <StatusLine status={meteo} />
              <Field
                label="Open-Meteo API key"
                optional
                hint={
                  <>
                    Only for commercial use or higher limits.{' '}
                    <a href="https://open-meteo.com/en/pricing" target="_blank" rel="noopener noreferrer" className="font-medium text-[var(--accent-strong)] hover:underline">
                      Plans
                      <span className="sr-only"> (opens in a new tab)</span>
                    </a>
                  </>
                }
              >
                {(p) => <SecretInput {...p} label="Open-Meteo key" value={meteoDraft} onChange={setMeteoDraft} placeholder="Leave empty for the free tier" />}
              </Field>
              <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
                <Button type="submit" disabled={meteo.kind === 'testing'}>
                  {meteo.kind === 'testing' && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                  {meteoDraft.trim() ? 'Test & save' : 'Test connection'}
                </Button>
                {settings.openMeteoApiKey && (
                  <Button variant="ghost" onClick={switchToFreeTier} disabled={meteo.kind === 'testing'}>
                    Use free tier
                  </Button>
                )}
              </div>
            </form>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardContent className="pt-1 sm:pt-1">
          <Switch
            label="Remember keys on this device"
            description="On: saved in this browser. Off: forgotten when you close this tab."
            checked={settings.rememberKeys}
            onChange={(v) => save({ rememberKeys: v })}
          />
          <p className="flex items-start gap-2 border-t border-slate-100 pt-3 text-[13px] leading-5 text-slate-500 dark:border-slate-800 dark:text-slate-400">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-primary)]" aria-hidden="true" />
            Keys are never included in backups. Restrict your Gemini key to the Generative Language API, and avoid saving keys on shared computers.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
