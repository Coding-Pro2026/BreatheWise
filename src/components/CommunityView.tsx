import type React from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Loader2, Plus, RotateCcw, Trash2, Trophy, Users } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { cn } from '../lib/cn';
import { Button } from './ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { Dialog, useConfirm } from './ui/dialog';
import { Field, Input, Select, Textarea } from './ui/field';
import { Alert, Badge, EmptyState, PageHeader, ToggleChip } from './ui/feedback';
import { SegmentedControl } from './ui/segmented-control';
import { Skeleton } from './ui/skeleton';
import { useToast } from './ui/toast';
import type { ChallengeItem, LeaderboardEntry, UserAccount } from '../types';

interface CommunityViewProps {
  user: UserAccount;
  onUserUpdated: (user: UserAccount) => void;
  onRankChanged: (rank: number | null) => void;
  refreshSignal: number;
}

type Category = ChallengeItem['category'];
const CATEGORIES: Array<'All' | Category> = ['All', 'Mobility', 'Indoor Air', 'Energy & Heating', 'Community Action'];

interface Board {
  entries: LeaderboardEntry[];
  currentUserRank: number | null;
  communityTotalCo2Kg: number;
  communityTotalChallenges: number;
}

interface ChallengeForm {
  title: string;
  description: string;
  category: Category;
  difficulty: ChallengeItem['difficulty'];
  points: string;
  co2: string;
  impact: string;
}

const EMPTY_FORM: ChallengeForm = {
  title: '',
  description: '',
  category: 'Community Action',
  difficulty: 'Standard',
  points: '60',
  co2: '1.5',
  impact: '',
};

function validateForm(f: ChallengeForm): Partial<Record<keyof ChallengeForm, string>> {
  const e: Partial<Record<keyof ChallengeForm, string>> = {};
  if (f.title.trim().length < 4) e.title = 'Use at least 4 characters.';
  if (f.description.trim().length < 10) e.description = 'Describe the action in at least 10 characters.';
  const pts = Number(f.points);
  if (!Number.isInteger(pts) || pts < 15 || pts > 150) e.points = 'Whole number from 15 to 150.';
  const co2 = Number(f.co2);
  if (!f.co2.trim() || !Number.isFinite(co2) || co2 < 0.1 || co2 > 25) e.co2 = 'Number from 0.1 to 25.';
  if (f.impact.trim().length < 6) e.impact = 'Use at least 6 characters.';
  return e;
}

function CreateChallengeDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (c: ChallengeItem) => void }) {
  const [form, setForm] = useState<ChallengeForm>(EMPTY_FORM);
  const [errors, setErrors] = useState<Partial<Record<keyof ChallengeForm, string>>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setForm(EMPTY_FORM);
      setErrors({});
      setSubmitError(null);
    }
  }, [open]);

  const set = <K extends keyof ChallengeForm>(key: K, value: ChallengeForm[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => ({ ...prev, [key]: undefined }));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const found = validateForm(form);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setSaving(true);
    setSubmitError(null);
    try {
      const { challenge } = await api.createChallenge({
        title: form.title.trim(),
        description: form.description.trim(),
        category: form.category,
        difficulty: form.difficulty,
        points: Number(form.points),
        co2SavedKg: Number(form.co2),
        pm25ImpactNote: form.impact.trim(),
      });
      onCreated(challenge);
      onClose();
    } catch (err) {
      setSubmitError(errorMessage(err, 'Could not create the challenge.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      busy={saving}
      size="lg"
      title="New challenge"
      description="A daily clean-air action you and your household can log once per day."
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="challenge-form" disabled={saving}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            Create challenge
          </Button>
        </>
      }
    >
      <form id="challenge-form" onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-2">
        {submitError && <Alert tone="danger" className="sm:col-span-2">{submitError}</Alert>}
        <Field label="Title" error={errors.title} className="sm:col-span-2">
          {(p) => <Input {...p} maxLength={90} value={form.title} onChange={(e) => set('title', e.target.value)} placeholder="Walking school bus Friday" />}
        </Field>
        <Field label="What to do" error={errors.description} className="sm:col-span-2">
          {(p) => (
            <Textarea {...p} rows={2} maxLength={320} value={form.description} onChange={(e) => set('description', e.target.value)} placeholder="Walk the kids to school together instead of driving." />
          )}
        </Field>
        <Field label="Category">
          {(p) => (
            <Select {...p} value={form.category} onChange={(e) => set('category', e.target.value as Category)}>
              {CATEGORIES.filter((c): c is Category => c !== 'All').map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Difficulty">
          {(p) => (
            <Select {...p} value={form.difficulty} onChange={(e) => set('difficulty', e.target.value as ChallengeItem['difficulty'])}>
              <option value="Starter">Starter</option>
              <option value="Standard">Standard</option>
              <option value="High Impact">High impact</option>
            </Select>
          )}
        </Field>
        <Field label="Points" hint="15 to 150" error={errors.points}>
          {(p) => <Input {...p} inputMode="numeric" value={form.points} onChange={(e) => set('points', e.target.value.replace(/[^0-9]/g, '').slice(0, 3))} />}
        </Field>
        <Field label="CO₂e saved (kg)" hint="0.1 to 25" error={errors.co2}>
          {(p) => <Input {...p} inputMode="decimal" value={form.co2} onChange={(e) => set('co2', e.target.value.replace(/[^0-9.]/g, '').slice(0, 5))} />}
        </Field>
        <Field label="Air quality impact" error={errors.impact} className="sm:col-span-2">
          {(p) => <Input {...p} maxLength={240} value={form.impact} onChange={(e) => set('impact', e.target.value)} placeholder="Fewer idling engines at the school gate." />}
        </Field>
      </form>
    </Dialog>
  );
}

export function CommunityView({ user, onUserUpdated, onRankChanged, refreshSignal }: CommunityViewProps) {
  const toast = useToast();
  const confirm = useConfirm();
  const [tab, setTab] = useState<'challenges' | 'leaderboard'>('challenges');
  const [category, setCategory] = useState<'All' | Category>('All');
  const [challenges, setChallenges] = useState<ChallengeItem[]>([]);
  const [challengeStatus, setChallengeStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [challengeError, setChallengeError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [scope, setScope] = useState<'global' | 'city'>('global');
  const [board, setBoard] = useState<Board | null>(null);
  const [boardStatus, setBoardStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [boardError, setBoardError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const loadChallenges = useCallback(async () => {
    setChallengeStatus('loading');
    setChallengeError(null);
    try {
      const res = await api.getChallenges();
      setChallenges(res.challenges);
      setChallengeStatus('ready');
    } catch (err) {
      setChallengeError(errorMessage(err, 'Could not load challenges.'));
      setChallengeStatus('error');
    }
  }, []);

  const loadBoard = useCallback(
    async (target: 'global' | 'city') => {
      setBoardStatus('loading');
      setBoardError(null);
      try {
        const res = await api.getLeaderboard(target);
        setBoard(res);
        setBoardStatus('ready');
        if (target === 'global') onRankChanged(res.currentUserRank);
      } catch (err) {
        setBoardError(errorMessage(err, 'Could not load the leaderboard.'));
        setBoardStatus('error');
      }
    },
    [onRankChanged]
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshSignal is a deliberate trigger — reload when the planner adds a challenge
  useEffect(() => {
    loadChallenges();
  }, [loadChallenges, refreshSignal]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: user fields are deliberate triggers — the board changes when points, privacy or city change
  useEffect(() => {
    loadBoard(scope);
  }, [loadBoard, scope, user.points, user.privacy.leaderboardOptIn, user.privacy.anonymousMode, user.profile.city]);

  const logChallenge = async (c: ChallengeItem) => {
    setBusyId(c.id);
    try {
      const res = await api.completeChallenge(c.id);
      onUserUpdated(res.user);
      setChallenges((prev) => prev.map((x) => (x.id === c.id ? { ...x, completedToday: true, totalCompletions: x.totalCompletions + 1 } : x)));
      toast.success(`+${res.awardedPoints} points · ${res.co2SavedKg} kg CO₂e avoided`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setChallenges((prev) => prev.map((x) => (x.id === c.id ? { ...x, completedToday: true } : x)));
      }
      toast.error(errorMessage(err, 'Could not log this challenge.'));
    } finally {
      setBusyId(null);
    }
  };

  const deleteChallenge = async (c: ChallengeItem) => {
    const ok = await confirm({
      title: 'Delete this challenge?',
      description: `“${c.title}” will be removed. Points you already earned are kept.`,
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!ok) return;
    setBusyId(c.id);
    try {
      await api.deleteChallenge(c.id);
      setChallenges((prev) => prev.filter((x) => x.id !== c.id));
      toast.success('Challenge deleted.');
    } catch (err) {
      toast.error(errorMessage(err, 'Could not delete the challenge.'));
    } finally {
      setBusyId(null);
    }
  };

  const visible = useMemo(() => (category === 'All' ? challenges : challenges.filter((c) => c.category === category)), [challenges, category]);
  const doneToday = challenges.filter((c) => c.completedToday).length;

  const stats = [
    { label: 'Your points', value: user.points.toLocaleString() },
    { label: 'Day streak', value: String(user.streakDays) },
    {
      label: scope === 'global' ? 'Global rank' : `${user.profile.city} rank`,
      value: !user.privacy.leaderboardOptIn ? 'Hidden' : board?.currentUserRank ? `#${board.currentUserRank}` : '—',
    },
    { label: 'Done today', value: `${doneToday}` },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Community"
        title="Challenges"
        description="Log one clean-air action a day per challenge to earn points and build your streak."
        actions={
          <Button variant="primary" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            New challenge
          </Button>
        }
      />

      <CreateChallengeDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(c) => {
          setChallenges((prev) => [c, ...prev]);
          setCategory('All');
          toast.success(`Created “${c.title}”.`);
        }}
      />

      <Card>
        <dl className="grid grid-cols-2 divide-slate-100 sm:grid-cols-4 sm:divide-x dark:divide-slate-800">
          {stats.map((s) => (
            <div key={s.label} className="px-5 py-4 sm:px-6">
              <dt className="text-xs text-slate-500 dark:text-slate-400">{s.label}</dt>
              <dd className="mt-0.5 font-display text-xl font-semibold tracking-[-0.02em] tabular-nums text-slate-900 dark:text-white">{s.value}</dd>
            </div>
          ))}
        </dl>
      </Card>

      <SegmentedControl
        label="Section"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'challenges', label: `Challenges (${challenges.length})` },
          { value: 'leaderboard', label: 'Leaderboard' },
        ]}
      />

      {tab === 'challenges' ? (
        <section aria-label="Challenges" className="space-y-4">
          <fieldset className="flex min-w-0 flex-wrap gap-2 border-0 p-0">
            <legend className="sr-only">Filter by category</legend>
            {CATEGORIES.map((c) => (
              <ToggleChip key={c} pressed={category === c} onToggle={() => setCategory(c)}>
                {c}
              </ToggleChip>
            ))}
          </fieldset>

          {challengeStatus === 'error' && (
            <Alert tone="danger" title="Couldn’t load challenges" action={<Button size="sm" onClick={loadChallenges}><RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />Retry</Button>}>
              {challengeError}
            </Alert>
          )}

          {challengeStatus === 'loading' ? (
            <div className="grid gap-4 md:grid-cols-2">
              {[0, 1, 2, 3].map((k) => (
                <Skeleton key={k} className="h-48 rounded-2xl" />
              ))}
            </div>
          ) : challengeStatus === 'ready' && visible.length === 0 ? (
            <EmptyState
              icon={Trophy}
              title={`No ${category === 'All' ? '' : `${category} `}challenges`}
              description="Create your own challenge, or pick another category."
              action={
                <Button size="sm" onClick={() => setCreateOpen(true)}>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  New challenge
                </Button>
              }
            />
          ) : (
            <ul className="grid gap-4 md:grid-cols-2">
              {visible.map((c) => (
                <li key={c.id}>
                  <Card className={cn('flex h-full flex-col p-5 transition-shadow duration-150 hover:shadow-md', c.completedToday && 'bg-slate-50/60 dark:bg-slate-900/60')}>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge>{c.category}</Badge>
                      <Badge tone="neutral">{c.difficulty}</Badge>
                      {c.isCustom && <Badge tone="info">Yours</Badge>}
                      <span className="ml-auto text-xs font-semibold tabular-nums text-[var(--accent-strong)]">+{c.points} pts</span>
                    </div>
                    <h3 className="mt-3 text-[15px] font-semibold leading-6 text-slate-900 dark:text-white">{c.title}</h3>
                    <p className="mt-1 text-[13px] leading-5 text-slate-600 dark:text-slate-400">{c.description}</p>
                    <p className="mt-3 border-t border-slate-100 pt-3 text-xs leading-5 text-slate-500 dark:border-slate-800 dark:text-slate-400">{c.pm25ImpactNote}</p>
                    <div className="mt-auto flex items-center justify-between gap-3 pt-4">
                      <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {c.co2SavedKg} kg CO₂e · logged {c.totalCompletions}×
                      </span>
                      <div className="flex items-center gap-1">
                        {c.isCustom && (
                          <Button variant="ghost" size="sm" className="w-8 px-0" onClick={() => deleteChallenge(c)} disabled={busyId === c.id} aria-label={`Delete ${c.title}`}>
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </Button>
                        )}
                        {c.completedToday ? (
                          <Badge tone="success">
                            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                            Done today
                          </Badge>
                        ) : (
                          <Button size="sm" variant="primary" onClick={() => logChallenge(c)} disabled={busyId === c.id} aria-label={`Log today: ${c.title}`}>
                            {busyId === c.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />}
                            Log today
                          </Button>
                        )}
                      </div>
                    </div>
                  </Card>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : (
        <Card aria-labelledby="board-title">
          <CardHeader className="flex-col sm:flex-row sm:items-center">
            <div>
              <CardTitle id="board-title">Leaderboard</CardTitle>
              <CardDescription>
                {board ? `${board.communityTotalChallenges.toLocaleString()} actions · ${board.communityTotalCo2Kg.toLocaleString()} kg CO₂e avoided together` : 'How you compare with the BreatheWise community.'}
              </CardDescription>
            </div>
            <SegmentedControl
              label="Leaderboard scope"
              value={scope}
              onChange={setScope}
              options={[
                { value: 'global', label: 'Global' },
                { value: 'city', label: user.profile.city },
              ]}
            />
          </CardHeader>
          <CardContent className="px-0 sm:px-0">
            {!user.privacy.leaderboardOptIn && (
              <Alert tone="info" className="mx-5 mb-4 sm:mx-6">You’re hidden from the leaderboard. Change this in Privacy &amp; Display.</Alert>
            )}
            {boardStatus === 'error' ? (
              <Alert tone="danger" className="mx-5 sm:mx-6" action={<Button size="sm" onClick={() => loadBoard(scope)}>Retry</Button>}>
                {boardError}
              </Alert>
            ) : boardStatus === 'loading' && !board ? (
              <div className="space-y-2 px-6">
                {[0, 1, 2, 3, 4].map((k) => (
                  <Skeleton key={k} className="h-10 w-full" />
                ))}
              </div>
            ) : board && board.entries.length === 0 ? (
              <div className="px-5 sm:px-6">
                <EmptyState icon={Users} title={`No one on the ${user.profile.city} board yet`} description="Log a challenge to be the first, or switch to the global board." />
              </div>
            ) : (
              <div className={cn('overflow-x-auto transition-opacity', boardStatus === 'loading' && 'opacity-60')}>
                <table className="w-full min-w-[560px] text-left text-[13px]">
                  <caption className="sr-only">Community leaderboard</caption>
                  <thead className="text-xs text-slate-500 dark:text-slate-400">
                    <tr className="border-b border-slate-100 dark:border-slate-800">
                      <th scope="col" className="py-2.5 pl-6 pr-3 font-medium">Rank</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">Name</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">Area</th>
                      <th scope="col" className="px-3 py-2.5 text-right font-medium">Streak</th>
                      <th scope="col" className="px-3 py-2.5 text-right font-medium">CO₂e</th>
                      <th scope="col" className="py-2.5 pl-3 pr-6 text-right font-medium">Points</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {board?.entries.map((row) => (
                      <tr key={`${row.rank}-${row.publicName}`} className={row.isCurrentUser ? 'bg-[var(--accent-soft)]' : ''} aria-current={row.isCurrentUser ? 'true' : undefined}>
                        <td className="py-3 pl-6 pr-3 font-semibold tabular-nums text-slate-700 dark:text-slate-300">#{row.rank}</td>
                        <th scope="row" className="px-3 py-3 font-medium text-slate-900 dark:text-white">
                          {row.publicName}
                          {row.isCurrentUser && <span className="ml-2 text-xs font-semibold text-[var(--accent-strong)]">You</span>}
                        </th>
                        <td className="px-3 py-3 text-slate-600 dark:text-slate-400">
                          {row.neighborhood}, {row.city}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums text-slate-700 dark:text-slate-300">{row.streakDays}d</td>
                        <td className="px-3 py-3 text-right tabular-nums text-slate-700 dark:text-slate-300">{row.co2SavedKg.toFixed(1)} kg</td>
                        <td className="py-3 pl-3 pr-6 text-right font-semibold tabular-nums text-slate-900 dark:text-white">{row.points.toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
