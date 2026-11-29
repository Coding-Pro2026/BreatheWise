import type React from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Brain, Check, CheckCircle2, HeartPulse, Loader2, Plus, RotateCcw, ShieldAlert, Sparkles, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { cn } from '../lib/cn';
import { keyed } from '../lib/keys';
import { ChatPanel } from './common/ChatPanel';
import { Button } from './ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { Field, Input, Select, Textarea } from './ui/field';
import { Alert, Badge, EmptyState, PageHeader, ToggleChip, type Tone } from './ui/feedback';
import { Skeleton } from './ui/skeleton';
import { useToast } from './ui/toast';
import type { AirQualityData, HealthConditionProfile, HealthDayAdvisory, HealthMemoryFact, PersonalizedHealthAdvice, UserAccount } from '../types';

interface HealthAdviceViewProps {
  user: UserAccount;
  airQuality: AirQualityData | null;
  onOpenKeys: () => void;
}

type ListField = 'conditions' | 'pollutantTriggers' | 'medications';

const PRESETS: Record<ListField, { label: string; items: string[]; max: number; placeholder: string }> = {
  conditions: {
    label: 'Health conditions',
    items: ['Asthma', 'Allergic Rhinitis', 'Dust / Smog Sensitivity', 'COPD / Chronic Bronchitis', 'Sinus / Airway Migraines', 'Exercise-Induced Bronchospasm'],
    max: 60,
    placeholder: 'Add a condition',
  },
  pollutantTriggers: {
    label: 'Triggers and allergies',
    items: ['PM2.5 Fine Smoke', 'PM10 Dust & Road Grit', 'NO₂ Traffic Exhaust', 'Ground-Level Ozone', 'Cold Dry Winter Air', 'Wood Smoke / Biomass'],
    max: 60,
    placeholder: 'Add a trigger (e.g. pollen)',
  },
  medications: {
    label: 'Inhalers, medication and gear',
    items: ['Rescue Inhaler (Albuterol / Salbutamol)', 'Daily Controller Inhaler', 'Non-Drowsy Antihistamine', 'Saline Nasal Rinse / Spray', 'Sealed N95 / FFP2 Mask', 'Lubricating Eye Drops'],
    max: 80,
    placeholder: 'Add an inhaler or medication',
  },
};

const CHAT_PROMPTS = [
  'I have asthma triggered by PM2.5 and cold air, and I carry an albuterol inhaler. Which days should I avoid going outside?',
  'I’m allergic to traffic exhaust and dust. Do I need my antihistamine and mask for tomorrow’s commute?',
  'My child gets a winter cough when AQI goes above 120. When is it safe to play outside?',
];

const CATEGORY_LABEL: Record<HealthMemoryFact['category'], string> = {
  condition: 'Condition',
  allergy_trigger: 'Allergy / trigger',
  medication: 'Medication / gear',
  lifestyle_constraint: 'Routine',
};

const VERDICT: Record<HealthDayAdvisory['verdict'], { tone: Tone; icon: React.ComponentType<{ className?: string }> }> = {
  Safe: { tone: 'success', icon: CheckCircle2 },
  Caution: { tone: 'warning', icon: AlertTriangle },
  'Avoid Outdoors': { tone: 'danger', icon: ShieldAlert },
};

const EMPTY_PROFILE: HealthConditionProfile = { conditions: [], pollutantTriggers: [], medications: [], additionalNotes: '' };

function sameProfile(a: HealthConditionProfile, b: HealthConditionProfile): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function HealthAdviceView({ user, onOpenKeys }: HealthAdviceViewProps) {
  const toast = useToast();
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saved, setSaved] = useState<HealthConditionProfile>(EMPTY_PROFILE);
  const [draft, setDraft] = useState<HealthConditionProfile>(EMPTY_PROFILE);
  const [memories, setMemories] = useState<HealthMemoryFact[]>([]);
  const [advice, setAdvice] = useState<PersonalizedHealthAdvice | null>(null);
  const [saving, setSaving] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [adviceError, setAdviceError] = useState<string | null>(null);
  const [customInputs, setCustomInputs] = useState<Record<ListField, string>>({ conditions: '', pollutantTriggers: '', medications: '' });
  const [memCategory, setMemCategory] = useState<HealthMemoryFact['category']>('allergy_trigger');
  const [memFact, setMemFact] = useState('');
  const [memError, setMemError] = useState<string | null>(null);
  const [addingMem, setAddingMem] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const dirty = !sameProfile(draft, saved);

  const load = useCallback(async () => {
    setStatus('loading');
    setLoadError(null);
    try {
      const res = await api.getHealthAdvisor();
      setSaved(res.healthProfile);
      setDraft(res.healthProfile);
      setMemories(res.memories);
      setAdvice(res.advice);
      setStatus('ready');
    } catch (err) {
      setLoadError(errorMessage(err, 'Could not load your health profile.'));
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const toggleItem = (field: ListField, item: string) =>
    setDraft((prev) => ({
      ...prev,
      [field]: prev[field].includes(item) ? prev[field].filter((x) => x !== item) : [...prev[field], item],
    }));

  const addCustom = (field: ListField) => {
    const value = customInputs[field].trim().replace(/\s+/g, ' ');
    if (!value) return;
    if (draft[field].length >= 20) {
      toast.warning('You can list up to 20 items in each section.');
      return;
    }
    if (!draft[field].some((x) => x.toLowerCase() === value.toLowerCase())) {
      setDraft((prev) => ({ ...prev, [field]: [...prev[field], value] }));
    }
    setCustomInputs((prev) => ({ ...prev, [field]: '' }));
  };

  const saveProfile = async (): Promise<boolean> => {
    setSaving(true);
    try {
      const { healthProfile } = await api.updateHealthProfile(draft);
      setSaved(healthProfile);
      setDraft(healthProfile);
      return true;
    } catch (err) {
      toast.error(errorMessage(err, 'Could not save your health profile.'));
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async () => {
    if (await saveProfile()) toast.success('Health profile saved.');
  };

  const handleGenerate = async () => {
    if (dirty && !(await saveProfile())) return;
    setGenerating(true);
    setAdviceError(null);
    try {
      const { advice: fresh } = await api.generateHealthRecommendations();
      setAdvice(fresh);
      toast.success('Forecast advice updated.');
    } catch (err) {
      setAdviceError(errorMessage(err, 'Could not generate forecast advice.'));
    } finally {
      setGenerating(false);
    }
  };

  const handleAddMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    const fact = memFact.trim();
    if (fact.length < 4) {
      setMemError('Please enter at least 4 characters.');
      return;
    }
    setAddingMem(true);
    setMemError(null);
    try {
      const res = await api.addHealthMemory({ category: memCategory, fact });
      setMemories(res.memories);
      setMemFact('');
      toast.success('Saved to memory.');
    } catch (err) {
      setMemError(errorMessage(err, 'Could not save this detail.'));
    } finally {
      setAddingMem(false);
    }
  };

  const handleDeleteMemory = async (mem: HealthMemoryFact) => {
    setDeletingId(mem.id);
    try {
      await api.deleteHealthMemory(mem.id);
      setMemories((prev) => prev.filter((m) => m.id !== mem.id));
      toast.success('Forgotten.');
    } catch (err) {
      toast.error(errorMessage(err, 'Could not delete this detail.'));
    } finally {
      setDeletingId(null);
    }
  };

  const allItems = useMemo(
    () =>
      Object.fromEntries(
        (Object.keys(PRESETS) as ListField[]).map((f) => [f, Array.from(new Set([...PRESETS[f].items, ...draft[f]]))])
      ) as Record<ListField, string[]>,
    [draft]
  );

  const busy = saving || generating;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Health & AI"
        title="Health advisor"
        description={`Your conditions, triggers and medication, mapped onto ${user.profile.city}’s forecast as clear go / stay-indoors advice.`}
        actions={
          <Button variant="primary" onClick={handleGenerate} disabled={busy || status !== 'ready'}>
            {generating ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Sparkles className="h-4 w-4" aria-hidden="true" />}
            {generating ? 'Generating…' : advice ? 'Update forecast' : 'Generate forecast'}
          </Button>
        }
      />

      {status === 'error' && (
        <Alert
          tone="danger"
          title="Couldn’t load your health data"
          action={
            <Button size="sm" onClick={load}>
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </Button>
          }
        >
          {loadError}
        </Alert>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <div className="space-y-6 xl:col-span-7">
          {/* Forecast advice */}
          <Card aria-labelledby="advice-title" aria-busy={generating}>
            <CardHeader>
              <div className="min-w-0">
                <CardTitle id="advice-title">Your forecast advice</CardTitle>
                <CardDescription>
                  {advice
                    ? `${advice.city} · updated ${new Date(advice.generatedAt).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`
                    : 'Personal guidance for today and the next days.'}
                </CardDescription>
              </div>
              {advice && <Badge tone={advice.engine === 'gemini' ? 'info' : 'neutral'}>{advice.engine === 'gemini' ? 'Gemini' : 'Built-in'}</Badge>}
            </CardHeader>
            <CardContent>
              {adviceError && <Alert tone="danger" className="mb-4">{adviceError}</Alert>}

              {status === 'loading' || (generating && !advice) ? (
                <div className="space-y-3" role="status" aria-label="Loading advice">
                  <Skeleton className="h-6 w-3/4" />
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-24 w-full" />
                </div>
              ) : !advice ? (
                <EmptyState
                  icon={HeartPulse}
                  title="No forecast advice yet"
                  description="Pick your conditions and triggers below (or tell the chat), then generate advice for the coming days."
                  action={
                    <Button variant="primary" size="sm" onClick={handleGenerate} disabled={busy || status !== 'ready'}>
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      Generate forecast
                    </Button>
                  }
                />
              ) : (
                <div className={cn('space-y-6 transition-opacity duration-150', generating && 'opacity-50')}>
                  <div>
                    <p className="font-display text-lg font-semibold leading-7 tracking-[-0.01em] text-slate-900 dark:text-white">{advice.headline}</p>
                    <p className="mt-1.5 text-sm leading-6 text-slate-600 dark:text-slate-400">{advice.overallRiskNote}</p>
                    {advice.engine === 'offline' && advice.fallbackReason && (
                      <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                        {advice.fallbackReason}{' '}
                        <button type="button" onClick={onOpenKeys} className="font-medium text-[var(--accent-strong)] underline-offset-2 hover:underline">
                          API Keys
                        </button>
                      </p>
                    )}
                  </div>

                  {advice.dayByDayForecast.length > 0 && (
                    <section aria-label="Day by day">
                      <h3 className="text-[13px] font-semibold text-slate-900 dark:text-white">Day by day</h3>
                      <ul className="mt-3 divide-y divide-slate-100 rounded-xl border border-slate-100 dark:divide-slate-800 dark:border-slate-800">
                        {keyed(advice.dayByDayForecast, (d) => `${d.date}|${d.dayLabel}`).map(({ key, item: day }) => {
                          const v = VERDICT[day.verdict] ?? VERDICT.Caution;
                          const Icon = v.icon;
                          return (
                            <li key={key} className="p-4">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <p className="text-sm font-semibold text-slate-900 dark:text-white">
                                  {day.dayLabel} <span className="ml-1 text-xs font-normal text-slate-500 tabular-nums dark:text-slate-400">{day.date}</span>
                                </p>
                                <Badge tone={v.tone}>
                                  <Icon className="h-3 w-3" aria-hidden="true" />
                                  {day.verdict}
                                </Badge>
                              </div>
                              <p className="mt-1.5 text-[13px] leading-5 text-slate-600 dark:text-slate-400">{day.summary}</p>
                              <dl className="mt-3 grid gap-3 text-[13px] sm:grid-cols-2">
                                <div>
                                  <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">Carry</dt>
                                  <dd className="mt-0.5 text-slate-700 dark:text-slate-300">{day.carryChecklist.join(' · ') || '—'}</dd>
                                </div>
                                <div>
                                  <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">Riskiest time</dt>
                                  <dd className="mt-0.5 text-slate-700 tabular-nums dark:text-slate-300">{day.avoidWindow}</dd>
                                </div>
                                {day.indoorAlternative && (
                                  <div className="sm:col-span-2">
                                    <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">Indoor alternative</dt>
                                    <dd className="mt-0.5 text-slate-700 dark:text-slate-300">{day.indoorAlternative}</dd>
                                  </div>
                                )}
                              </dl>
                            </li>
                          );
                        })}
                      </ul>
                    </section>
                  )}

                  <div className="grid gap-6 sm:grid-cols-2">
                    <section aria-label="Reminders">
                      <h3 className="text-[13px] font-semibold text-slate-900 dark:text-white">Reminders</h3>
                      <ul className="mt-2 space-y-2">
                        {keyed(advice.medicationReminders, (r) => r).map(({ key, item: r }) => (
                          <li key={key} className="flex gap-2 text-[13px] leading-5 text-slate-700 dark:text-slate-300">
                            <Check className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-primary)]" aria-hidden="true" />
                            {r}
                          </li>
                        ))}
                      </ul>
                    </section>
                    {advice.triggerExposureBreakdown.length > 0 && (
                      <section aria-label="Trigger watch">
                        <h3 className="text-[13px] font-semibold text-slate-900 dark:text-white">Trigger watch</h3>
                        <ul className="mt-2 space-y-2.5">
                          {keyed(advice.triggerExposureBreakdown, (t) => t.trigger).map(({ key, item: t }) => (
                            <li key={key} className="text-[13px] leading-5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-medium text-slate-900 dark:text-slate-100">{t.trigger}</span>
                                <Badge tone={t.status === 'High' ? 'danger' : t.status === 'Elevated' ? 'warning' : 'success'}>{t.status}</Badge>
                              </div>
                              <p className="mt-0.5 text-slate-500 dark:text-slate-400">{t.forecastNote}</p>
                            </li>
                          ))}
                        </ul>
                      </section>
                    )}
                  </div>

                  <p className="border-t border-slate-100 pt-4 text-xs leading-5 text-slate-500 dark:border-slate-800 dark:text-slate-400">{advice.clinicalDisclaimer}</p>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Health profile */}
          <Card aria-labelledby="profile-title">
            <CardHeader>
              <div>
                <CardTitle id="profile-title">Health profile</CardTitle>
                <CardDescription>Stored only on this device. Never shown on leaderboards or share cards.</CardDescription>
              </div>
              {dirty && <Badge tone="warning">Unsaved changes</Badge>}
            </CardHeader>
            <CardContent className="space-y-6">
              {status === 'loading' ? (
                <Skeleton className="h-40 w-full" />
              ) : (
                <>
                  {(Object.keys(PRESETS) as ListField[]).map((field) => (
                    <fieldset key={field}>
                      <legend className="text-[13px] font-medium text-slate-700 dark:text-slate-300">{PRESETS[field].label}</legend>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {allItems[field].map((item) => (
                          <ToggleChip key={item} pressed={draft[field].includes(item)} onToggle={() => toggleItem(field, item)}>
                            {draft[field].includes(item) && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                            {item}
                          </ToggleChip>
                        ))}
                      </div>
                      <div className="mt-2 flex max-w-sm gap-2">
                        <Input
                          aria-label={PRESETS[field].placeholder}
                          value={customInputs[field]}
                          maxLength={PRESETS[field].max}
                          placeholder={PRESETS[field].placeholder}
                          onChange={(e) => setCustomInputs((prev) => ({ ...prev, [field]: e.target.value }))}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              addCustom(field);
                            }
                          }}
                          className="h-9"
                        />
                        <Button size="sm" className="h-9" onClick={() => addCustom(field)} disabled={!customInputs[field].trim()}>
                          Add
                        </Button>
                      </div>
                    </fieldset>
                  ))}

                  <Field label="Notes for the advisor" optional hint="For example your commute time or your clinician’s guidance.">
                    {(p) => (
                      <Textarea
                        {...p}
                        rows={3}
                        maxLength={600}
                        value={draft.additionalNotes}
                        onChange={(e) => setDraft((prev) => ({ ...prev, additionalNotes: e.target.value }))}
                        placeholder="I walk to the metro at 08:15; my doctor says carry the inhaler when PM2.5 > 50."
                      />
                    )}
                  </Field>

                  <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
                    {dirty && (
                      <Button variant="ghost" onClick={() => setDraft(saved)} disabled={busy}>
                        Discard
                      </Button>
                    )}
                    <Button onClick={handleSave} disabled={!dirty || busy}>
                      {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                      Save profile
                    </Button>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6 xl:col-span-5">
          {/* Memory bank */}
          <Card aria-labelledby="memory-title">
            <CardHeader>
              <div>
                <CardTitle id="memory-title" className="flex items-center gap-2">
                  <Brain className="h-4 w-4 text-[var(--accent-primary)]" aria-hidden="true" />
                  What BreatheWise remembers
                </CardTitle>
                <CardDescription>Learned from chat or added by you, and applied to every forecast.</CardDescription>
              </div>
              <span className="text-xs text-slate-500 tabular-nums dark:text-slate-400">{memories.length}/100</span>
            </CardHeader>
            <CardContent>
              {status === 'loading' ? (
                <Skeleton className="h-24 w-full" />
              ) : memories.length === 0 ? (
                <p className="rounded-xl bg-slate-50 px-4 py-3 text-[13px] leading-5 text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
                  Nothing remembered yet. Mention an allergy or inhaler in the chat, or add one below.
                </p>
              ) : (
                <ul className="max-h-64 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
                  {memories.map((m) => (
                    <li key={m.id} className="flex items-start justify-between gap-3 py-2.5">
                      <div className="min-w-0">
                        <p className="text-[13px] font-medium leading-5 text-slate-900 dark:text-slate-100">{m.fact}</p>
                        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                          {CATEGORY_LABEL[m.category]} · {m.source === 'chat' ? 'from chat' : 'added by you'}
                        </p>
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="w-8 shrink-0 px-0"
                        onClick={() => handleDeleteMemory(m)}
                        disabled={deletingId === m.id}
                        aria-label={`Forget: ${m.fact}`}
                      >
                        {deletingId === m.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}

              <form onSubmit={handleAddMemory} className="mt-4 space-y-2 border-t border-slate-100 pt-4 dark:border-slate-800" noValidate>
                <div className="flex flex-wrap gap-2 sm:flex-nowrap">
                  <Select
                    aria-label="Detail type"
                    value={memCategory}
                    onChange={(e) => setMemCategory(e.target.value as HealthMemoryFact['category'])}
                    className="h-9 w-full sm:w-40 sm:shrink-0"
                  >
                    <option value="allergy_trigger">Allergy</option>
                    <option value="condition">Condition</option>
                    <option value="medication">Medication</option>
                    <option value="lifestyle_constraint">Routine</option>
                  </Select>
                  <Input
                    aria-label="Detail to remember"
                    aria-invalid={memError ? true : undefined}
                    value={memFact}
                    maxLength={180}
                    onChange={(e) => {
                      setMemFact(e.target.value);
                      setMemError(null);
                    }}
                    placeholder="Detail to remember"
                    className="h-9 flex-1"
                  />
                  <Button type="submit" variant="primary" size="sm" className="h-9 w-9 shrink-0 px-0" disabled={addingMem} aria-label="Add detail">
                    {addingMem ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Plus className="h-4 w-4" aria-hidden="true" />}
                  </Button>
                </div>
                {memError && (
                  <p className="text-xs text-red-700 dark:text-red-400" role="alert">
                    {memError}
                  </p>
                )}
              </form>
            </CardContent>
          </Card>

          <ChatPanel
            title="Ask the health advisor"
            description="Mention allergies or inhalers and they are remembered automatically."
            prompts={CHAT_PROMPTS}
            placeholder="e.g. I’m allergic to dust and need my inhaler on bad days…"
            onOpenKeys={onOpenKeys}
            onRemembered={(facts) => setMemories((prev) => [...facts, ...prev.filter((p) => !facts.some((f) => f.id === p.id))])}
          />
        </div>
      </div>
    </div>
  );
}
