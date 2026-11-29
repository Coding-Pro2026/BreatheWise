import type React from 'react';
import { useCallback, useEffect, useState } from 'react';
import { Check, Leaf, Loader2, Plus, RotateCcw, SlidersHorizontal, Sparkles } from 'lucide-react';
import { api } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { cn } from '../lib/cn';
import { describeCo2 } from '../lib/impact';
import { keyed } from '../lib/keys';
import { ChatPanel } from './common/ChatPanel';
import { Button } from './ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { Dialog } from './ui/dialog';
import { Field, Input, Select, Switch } from './ui/field';
import { Alert, Badge, EmptyState, PageHeader } from './ui/feedback';
import { SegmentedControl } from './ui/segmented-control';
import { Skeleton } from './ui/skeleton';
import { useToast } from './ui/toast';
import type { AirQualityData, AiActionPlan, HouseholdProfile, UserAccount } from '../types';
import indoorImage from '../assets/images/indoor_air_sanctuary_1795952690189.jpg';

interface AssistantViewProps {
  user: UserAccount;
  airQuality: AirQualityData | null;
  onUserUpdated: (user: UserAccount) => void;
  onChallengeAdded: () => void;
  onOpenKeys: () => void;
}

type CostFilter = 'All' | 'Free' | 'Budget' | 'Moderate';

const QUICK_QUESTIONS = [
  'How do I build a budget Corsi-Rosenthal air box for our bedroom tonight?',
  'When is the safest time today to walk the kids to school or open windows?',
  'How much PM2.5 does cooking on a gas stove add, and how do we cut it?',
];

const COMMUTE: Record<HouseholdProfile['commuteMode'], string> = {
  car_petrol: 'Petrol / diesel car',
  car_ev: 'Electric car',
  public_transit: 'Public transit',
  bicycle_walk: 'Walk / bicycle',
  remote: 'Work from home',
};
const HEATING: Record<HouseholdProfile['homeHeating'], string> = {
  electric_heat_pump: 'Electric / heat pump',
  gas_furnace: 'Gas furnace',
  district_heating: 'District heating',
  wood_stove: 'Wood / solid fuel stove',
};
const COOKING: Record<HouseholdProfile['cookingFuel'], string> = {
  gas: 'Gas / LPG',
  induction_electric: 'Induction / electric',
  biomass: 'Solid fuel / biomass',
};
const SENSITIVITY: Record<HouseholdProfile['respiratorySensitivity'], string> = {
  none: 'None reported',
  mild: 'Mild allergies / winter cough',
  asthma_copd: 'Asthma / COPD',
};

function HouseholdDialog({
  open,
  onClose,
  user,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  user: UserAccount;
  onSaved: (user: UserAccount) => void;
}) {
  const toast = useToast();
  const [draft, setDraft] = useState<HouseholdProfile>(user.profile);
  // Text state for the number field so it can be cleared while typing
  const [sizeText, setSizeText] = useState(String(user.profile.householdSize));
  const [errors, setErrors] = useState<{ size?: string; neighborhood?: string }>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setDraft(user.profile);
      setSizeText(String(user.profile.householdSize));
      setErrors({});
    }
  }, [open, user.profile]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const size = Number(sizeText);
    const nextErrors: typeof errors = {};
    if (!Number.isInteger(size) || size < 1 || size > 20) nextErrors.size = 'Enter a whole number from 1 to 20.';
    if (!draft.neighborhood.trim()) nextErrors.neighborhood = 'Enter your neighborhood or district.';
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;
    setSaving(true);
    try {
      const { user: updated } = await api.updateProfile({
        profile: { ...draft, householdSize: size, neighborhood: draft.neighborhood.trim() },
      });
      onSaved(updated);
      toast.success('Household saved. Regenerate your plan to apply it.');
      onClose();
    } catch (err) {
      toast.error(errorMessage(err, 'Could not save your household.'));
    } finally {
      setSaving(false);
    }
  };

  const set = <K extends keyof HouseholdProfile>(key: K, value: HouseholdProfile[K]) => setDraft((prev) => ({ ...prev, [key]: value }));

  return (
    <Dialog
      open={open}
      onClose={onClose}
      busy={saving}
      size="lg"
      title="Household"
      description="Plans are tailored to who lives with you and how you commute, heat and cook."
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="household-form" disabled={saving}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            Save household
          </Button>
        </>
      }
    >
      <form id="household-form" onSubmit={save} noValidate className="grid gap-4 sm:grid-cols-2">
        <Field label="Neighborhood or district" error={errors.neighborhood}>
          {(p) => <Input {...p} maxLength={80} value={draft.neighborhood} onChange={(e) => set('neighborhood', e.target.value)} />}
        </Field>
        <Field label="People in household" error={errors.size}>
          {(p) => <Input {...p} inputMode="numeric" value={sizeText} onChange={(e) => setSizeText(e.target.value.replace(/[^0-9]/g, '').slice(0, 2))} />}
        </Field>
        <Field label="Respiratory sensitivity">
          {(p) => (
            <Select {...p} value={draft.respiratorySensitivity} onChange={(e) => set('respiratorySensitivity', e.target.value as HouseholdProfile['respiratorySensitivity'])}>
              {Object.entries(SENSITIVITY).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Main commute">
          {(p) => (
            <Select {...p} value={draft.commuteMode} onChange={(e) => set('commuteMode', e.target.value as HouseholdProfile['commuteMode'])}>
              {Object.entries(COMMUTE).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Home heating">
          {(p) => (
            <Select {...p} value={draft.homeHeating} onChange={(e) => set('homeHeating', e.target.value as HouseholdProfile['homeHeating'])}>
              {Object.entries(HEATING).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Cooking fuel">
          {(p) => (
            <Select {...p} value={draft.cookingFuel} onChange={(e) => set('cookingFuel', e.target.value as HouseholdProfile['cookingFuel'])}>
              {Object.entries(COOKING).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <div className="divide-y divide-slate-100 sm:col-span-2 dark:divide-slate-800">
          <Switch label="Children at home" checked={draft.hasChildren} onChange={(v) => set('hasChildren', v)} />
          <Switch label="Older adults at home" checked={draft.hasSeniors} onChange={(v) => set('hasSeniors', v)} />
          <Switch label="Air purifier (HEPA) available" checked={draft.hasAirPurifier} onChange={(v) => set('hasAirPurifier', v)} />
        </div>
      </form>
    </Dialog>
  );
}

export function AssistantView({ user, airQuality, onUserUpdated, onChallengeAdded, onOpenKeys }: AssistantViewProps) {
  const toast = useToast();
  const [plan, setPlan] = useState<AiActionPlan | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);
  const [filter, setFilter] = useState<CostFilter>('All');
  const [householdOpen, setHouseholdOpen] = useState(false);
  const [challengeState, setChallengeState] = useState<'idle' | 'adding' | 'added'>('idle');
  const [imgFailed, setImgFailed] = useState(false);

  const load = useCallback(async () => {
    setStatus('loading');
    setLoadError(null);
    try {
      const { plan: saved } = await api.getSavedPlan();
      setPlan(saved);
      setStatus('ready');
    } catch (err) {
      setLoadError(errorMessage(err, 'Could not load your saved plan.'));
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const generate = async () => {
    setGenerating(true);
    setPlanError(null);
    try {
      const { plan: fresh } = await api.generatePlan();
      setPlan(fresh);
      setChallengeState('idle');
      setFilter('All');
      toast.success('Your plan for today is ready.');
    } catch (err) {
      setPlanError(errorMessage(err, 'Could not generate a plan.'));
    } finally {
      setGenerating(false);
    }
  };

  const addChallenge = async () => {
    if (!plan || challengeState !== 'idle') return;
    setChallengeState('adding');
    try {
      await api.createChallenge({
        title: plan.suggestedChallenge.title,
        description: plan.suggestedChallenge.description,
        category: 'Community Action',
        difficulty: 'Standard',
        points: plan.suggestedChallenge.points,
        co2SavedKg: plan.suggestedChallenge.co2SavedKg,
        pm25ImpactNote: `Suggested for ${plan.city} at AQI ${plan.aqiSnapshot}.`,
      });
      setChallengeState('added');
      onChallengeAdded();
      toast.success('Added to your challenges.');
    } catch (err) {
      setChallengeState('idle');
      toast.error(errorMessage(err, 'Could not add the challenge.'));
    }
  };

  const hacks = plan ? (filter === 'All' ? plan.indoorHacks : plan.indoorHacks.filter((h) => h.costTier === filter)) : [];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Health & AI"
        title="Action planner"
        description={`A low-emission plan for today, built from live ${user.profile.city} conditions${
          airQuality ? ` (AQI ${airQuality.current.usAqi})` : ''
        } and your household.`}
        actions={
          <>
            <Button onClick={() => setHouseholdOpen(true)}>
              <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
              Household
            </Button>
            <Button variant="primary" onClick={generate} disabled={generating || status === 'loading'}>
              {generating ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Sparkles className="h-4 w-4" aria-hidden="true" />}
              {generating ? 'Building plan…' : plan ? 'Regenerate plan' : 'Build my plan'}
            </Button>
          </>
        }
      />

      <HouseholdDialog open={householdOpen} onClose={() => setHouseholdOpen(false)} user={user} onSaved={onUserUpdated} />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <div className="space-y-6 xl:col-span-7" aria-busy={generating}>
          {status === 'error' && (
            <Alert
              tone="danger"
              title="Couldn’t load your plan"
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
          {planError && (
            <Alert tone="danger" title="Plan not generated" action={<Button size="sm" onClick={generate} disabled={generating}>Try again</Button>}>
              {planError}
            </Alert>
          )}

          {status === 'loading' || (generating && !plan) ? (
            <Card className="space-y-4 p-6" aria-label="Loading plan">
              <Skeleton className="h-5 w-1/3" />
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-32 w-full" />
            </Card>
          ) : !plan ? (
            status === 'ready' && (
              <Card className="p-6">
                <EmptyState
                  icon={Sparkles}
                  title="No plan yet"
                  description="Get routines, indoor air fixes and low-emission swaps for today, based on live air data and your household."
                  action={
                    <Button variant="primary" size="sm" onClick={generate} disabled={generating}>
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      Build my plan
                    </Button>
                  }
                />
              </Card>
            )
          ) : (
            <div className={cn('space-y-6 transition-opacity duration-150', generating && 'opacity-50')}>
              <Card className="p-5 sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span>
                    {plan.city} · AQI {plan.aqiSnapshot} · {new Date(plan.generatedAt).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}
                  </span>
                  <Badge tone={plan.engine === 'gemini' ? 'info' : 'neutral'}>{plan.engine === 'gemini' ? 'Gemini' : 'Built-in'}</Badge>
                </div>
                <p className="mt-3 text-[15px] leading-7 text-slate-800 dark:text-slate-200">{plan.executiveSummary}</p>
                {plan.engine === 'offline' && plan.fallbackReason && (
                  <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                    {plan.fallbackReason}{' '}
                    <button type="button" onClick={onOpenKeys} className="font-medium text-[var(--accent-strong)] underline-offset-2 hover:underline">
                      API Keys
                    </button>
                  </p>
                )}
              </Card>

              <Card aria-labelledby="routines-title">
                <CardHeader>
                  <div>
                    <CardTitle id="routines-title">Today’s routines</CardTitle>
                    <CardDescription>Timed around the day’s pollution cycle.</CardDescription>
                  </div>
                </CardHeader>
                <CardContent>
                  <ol className="relative space-y-5 border-l border-slate-200 pl-5 dark:border-slate-700">
                    {keyed(plan.dailyRoutines, (r) => `${r.timeWindow}|${r.title}`).map(({ key, item: r }) => (
                      <li key={key} className="relative">
                        <span className="absolute -left-[25px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-[var(--accent-primary)] dark:border-slate-900" aria-hidden="true" />
                        <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{r.timeWindow}</p>
                        <h3 className="mt-0.5 text-sm font-semibold text-slate-900 dark:text-white">{r.title}</h3>
                        <p className="mt-1 text-[13px] leading-5 text-slate-700 dark:text-slate-300">{r.action}</p>
                        <p className="mt-1.5 text-xs leading-5 text-slate-500 dark:text-slate-400">
                          <span className="font-medium text-slate-700 dark:text-slate-300">Swap:</span> {r.lowEmissionSwap}
                        </p>
                        <div className="mt-2 flex flex-wrap gap-2">
                          {r.exposureReductionPct > 0 && <Badge tone="success">−{r.exposureReductionPct}% exposure</Badge>}
                          {r.co2SavedKg > 0 && <Badge>{r.co2SavedKg} kg CO₂e</Badge>}
                          {r.co2SavedKg > 0 && <span className="self-center text-xs text-slate-500 dark:text-slate-400">{describeCo2(r.co2SavedKg)}</span>}
                        </div>
                      </li>
                    ))}
                  </ol>
                </CardContent>
              </Card>

              <Card aria-labelledby="hacks-title" className="overflow-hidden">
                {!imgFailed && (
                  <img src={indoorImage} alt="" aria-hidden="true" onError={() => setImgFailed(true)} className="h-36 w-full object-cover" loading="lazy" />
                )}
                <CardHeader className="flex-col sm:flex-row sm:items-center">
                  <div>
                    <CardTitle id="hacks-title">Indoor air fixes</CardTitle>
                    <CardDescription>Matched to your heating, cooking and purifier.</CardDescription>
                  </div>
                  <SegmentedControl
                    label="Cost"
                    value={filter}
                    onChange={setFilter}
                    options={(['All', 'Free', 'Budget', 'Moderate'] as const).map((v) => ({ value: v, label: v }))}
                  />
                </CardHeader>
                <CardContent>
                  {hacks.length === 0 ? (
                    <p className="text-[13px] text-slate-500 dark:text-slate-400">No {filter.toLowerCase()} fixes in today’s plan. Try another cost level.</p>
                  ) : (
                    <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                      {keyed(hacks, (h) => h.title).map(({ key, item: h }) => (
                        <li key={key} className="py-4 first:pt-0 last:pb-0">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{h.title}</h3>
                            <div className="flex gap-1.5">
                              <Badge>{h.costTier}</Badge>
                              <Badge tone="success">{h.estimatedPm25Drop}</Badge>
                            </div>
                          </div>
                          <ol className="mt-2 list-decimal space-y-1 pl-5 text-[13px] leading-5 text-slate-700 dark:text-slate-300">
                            {keyed(h.steps, (s) => s).map(({ key, item: s }) => (
                              <li key={key}>{s}</li>
                            ))}
                          </ol>
                          <p className="mt-2 text-xs leading-5 text-slate-500 dark:text-slate-400">{h.scienceExplanation}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>

              <Card aria-labelledby="swaps-title">
                <CardHeader>
                  <div>
                    <CardTitle id="swaps-title">Longer-term swaps</CardTitle>
                    <CardDescription>Monthly savings and street-level benefit.</CardDescription>
                  </div>
                </CardHeader>
                <CardContent>
                  <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                    {keyed(plan.sustainableAlternatives, (a) => `${a.currentHabit}|${a.sustainableAlternative}`).map(({ key, item: a }) => (
                      <li key={key} className="flex flex-col gap-1 py-3 first:pt-0 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                        <div>
                          <p className="text-sm font-medium text-slate-900 dark:text-white">
                            {a.currentHabit} <span className="text-slate-500 dark:text-slate-400" aria-hidden="true">→</span> {a.sustainableAlternative}
                          </p>
                          <p className="mt-0.5 text-[13px] leading-5 text-slate-500 dark:text-slate-400">{a.communityImpact}</p>
                        </div>
                        <span className="shrink-0 text-[13px] font-semibold tabular-nums text-[var(--accent-strong)]">−{a.monthlyCo2SavedKg} kg/mo</span>
                      </li>
                    ))}
                  </ul>

                  <div className="mt-5 flex flex-col gap-4 rounded-xl bg-slate-50 p-4 sm:flex-row sm:items-center sm:justify-between dark:bg-slate-800/60">
                    <div className="flex gap-3">
                      <Leaf className="mt-0.5 h-5 w-5 shrink-0 text-[var(--accent-primary)]" aria-hidden="true" />
                      <div>
                        <p className="text-sm font-semibold text-slate-900 dark:text-white">{plan.suggestedChallenge.title}</p>
                        <p className="mt-0.5 text-[13px] leading-5 text-slate-600 dark:text-slate-400">{plan.suggestedChallenge.description}</p>
                        <p className="mt-1 text-xs text-slate-500 tabular-nums dark:text-slate-400">
                          +{plan.suggestedChallenge.points} pts · {plan.suggestedChallenge.co2SavedKg} kg CO₂e
                          {plan.suggestedChallenge.co2SavedKg > 0 && ` (${describeCo2(plan.suggestedChallenge.co2SavedKg)})`}
                        </p>
                      </div>
                    </div>
                    <Button size="sm" variant={challengeState === 'added' ? 'secondary' : 'primary'} onClick={addChallenge} disabled={challengeState !== 'idle'}>
                      {challengeState === 'added' ? (
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : challengeState === 'adding' ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {challengeState === 'added' ? 'Added' : 'Add challenge'}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </div>
          )}
        </div>

        <div className="xl:col-span-5">
          <div className="xl:sticky xl:top-24">
            <ChatPanel
              title="Ask the advisor"
              description={`Follow-up questions, answered with live ${user.profile.city} data.`}
              prompts={QUICK_QUESTIONS}
              placeholder="Ask about filters, masks, routes…"
              onOpenKeys={onOpenKeys}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
