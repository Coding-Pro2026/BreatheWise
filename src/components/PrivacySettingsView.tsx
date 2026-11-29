import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { Check, Download, Loader2, Trash2, Upload } from 'lucide-react';
import { api } from '../lib/api';
import { downloadJson } from '../lib/download';
import { errorMessage } from '../lib/errors';
import { isStoragePersistent } from '../lib/storage';
import { cn } from '../lib/cn';
import { Button } from './ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { Dialog, useConfirm } from './ui/dialog';
import { Field, Input, Switch } from './ui/field';
import { Alert, PageHeader } from './ui/feedback';
import { SegmentedControl } from './ui/segmented-control';
import { useToast } from './ui/toast';
import type { AccentTheme, PrivacySettings, UserAccount, WorkspacePreferences } from '../types';

interface PrivacySettingsViewProps {
  user: UserAccount;
  onUserUpdated: (user: UserAccount) => void;
  onDataErased: (keysRemoved: boolean) => void;
  onRestored: (user: UserAccount) => void;
}

const ACCENTS: Array<{ id: AccentTheme; label: string; swatch: string }> = [
  { id: 'teal', label: 'Teal', swatch: '#0d9488' },
  { id: 'nordic', label: 'Blue', swatch: '#2563eb' },
  { id: 'pine', label: 'Green', swatch: '#15803d' },
  { id: 'amber', label: 'Amber', swatch: '#b45309' },
];

type Patch = { displayName?: string; preferences?: Partial<WorkspacePreferences>; privacy?: Partial<PrivacySettings> };

export function PrivacySettingsView({ user, onUserUpdated, onDataErased, onRestored }: PrivacySettingsViewProps) {
  const toast = useToast();
  const confirm = useConfirm();
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [name, setName] = useState(user.displayName);
  const [nameError, setNameError] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [removeKeys, setRemoveKeys] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState<'export' | 'restore' | 'chat' | null>(null);
  const restoreRef = useRef<HTMLInputElement | null>(null);
  const accentRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const persistent = isStoragePersistent();

  useEffect(() => setName(user.displayName), [user.displayName]);
  useEffect(() => {
    if (saveState !== 'saved') return;
    const t = window.setTimeout(() => setSaveState('idle'), 2000);
    return () => window.clearTimeout(t);
  }, [saveState]);

  const patch = async (p: Patch): Promise<boolean> => {
    setSaveState('saving');
    try {
      const { user: updated } = await api.updateProfile(p);
      onUserUpdated(updated);
      setSaveState('saved');
      return true;
    } catch (err) {
      setSaveState('idle');
      toast.error(errorMessage(err, 'Could not save this setting.'));
      return false;
    }
  };

  const saveName = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length < 2) {
      setNameError('Use at least 2 characters.');
      return;
    }
    setNameError(null);
    if (await patch({ displayName: trimmed })) toast.success('Name updated.');
  };

  const exportData = async () => {
    setBusy('export');
    try {
      downloadJson(await api.exportPrivacyData(), `breathewise-backup-${new Date().toISOString().slice(0, 10)}.json`);
      toast.success('Backup downloaded. It never includes your API keys.');
    } catch (err) {
      toast.error(errorMessage(err, 'Could not export your data.'));
    } finally {
      setBusy(null);
    }
  };

  const restore = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      toast.error('Backup files must be smaller than 5 MB.');
      return;
    }
    const ok = await confirm({
      title: 'Restore this backup?',
      description: 'All BreatheWise data in this browser will be replaced with the backup. Export a backup first if you want to keep the current data.',
      confirmLabel: 'Restore backup',
      destructive: true,
    });
    if (!ok) return;
    setBusy('restore');
    try {
      let parsed: unknown;
      try {
        parsed = JSON.parse(await file.text());
      } catch {
        throw new Error('This file is not valid JSON.');
      }
      const { user: restored } = await api.importPrivacyData(parsed);
      toast.success('Backup restored.');
      onRestored(restored);
    } catch (err) {
      toast.error(errorMessage(err, 'Could not restore this backup.'));
    } finally {
      setBusy(null);
    }
  };

  const clearChat = async () => {
    const ok = await confirm({
      title: 'Clear all conversations?',
      description: 'Your advisor chat history on this device will be permanently deleted. Remembered health details are kept.',
      confirmLabel: 'Clear conversations',
      destructive: true,
    });
    if (!ok) return;
    setBusy('chat');
    try {
      await api.clearChatHistory();
      toast.success('Conversations cleared.');
    } catch (err) {
      toast.error(errorMessage(err, 'Could not clear conversations.'));
    } finally {
      setBusy(null);
    }
  };

  const deleteAll = async () => {
    setDeleting(true);
    try {
      await api.deleteAllData({ includeKeys: removeKeys });
      setDeleteOpen(false);
      onDataErased(removeKeys);
    } catch (err) {
      toast.error(errorMessage(err, 'Could not delete your data.'));
      setDeleting(false);
    }
  };

  const prefs = user.preferences;
  const accentIndex = Math.max(0, ACCENTS.findIndex((a) => a.id === prefs.accent));
  const onAccentKey = (e: React.KeyboardEvent, i: number) => {
    const delta = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!delta) return;
    e.preventDefault();
    const next = (i + delta + ACCENTS.length) % ACCENTS.length;
    accentRefs.current[next]?.focus();
    patch({ preferences: { accent: ACCENTS[next].id } });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Settings"
        title="Privacy & display"
        description="Everything here is stored only in this browser."
        actions={
          <span className="inline-flex h-8 items-center gap-1.5 text-[13px] text-slate-500 dark:text-slate-400" aria-live="polite">
            {saveState === 'saving' && (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                Saving…
              </>
            )}
            {saveState === 'saved' && (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                Saved
              </>
            )}
          </span>
        }
      />

      {!persistent && (
        <Alert tone="warning" title="Storage is blocked">
          This browser isn’t allowing site storage (for example private browsing), so changes will be lost when you close the tab. Export a backup to keep them.
        </Alert>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <div className="space-y-6">
          <Card aria-labelledby="profile-title">
            <CardHeader>
              <div>
                <CardTitle id="profile-title">Profile</CardTitle>
                <CardDescription>
                  Your anonymous handle is <span className="font-mono text-slate-700 dark:text-slate-300">{user.anonymousHandle}</span>.
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent>
              <form onSubmit={saveName} noValidate className="flex items-start gap-2">
                <Field label="Display name" error={nameError} className="flex-1">
                  {(p) => (
                    <Input
                      {...p}
                      maxLength={60}
                      value={name}
                      onChange={(e) => {
                        setName(e.target.value);
                        setNameError(null);
                      }}
                    />
                  )}
                </Field>
                <Button type="submit" className="mt-[26px]" disabled={name.trim() === user.displayName || saveState === 'saving'}>
                  Save
                </Button>
              </form>
            </CardContent>
          </Card>

          <Card aria-labelledby="display-title">
            <CardHeader>
              <div>
                <CardTitle id="display-title">Display</CardTitle>
                <CardDescription>Theme, color and units.</CardDescription>
              </div>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="grid gap-5 sm:grid-cols-2">
                {(
                  [
                    { label: 'Theme', key: 'theme', options: [{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }] },
                    { label: 'Layout', key: 'density', options: [{ value: 'comfortable', label: 'Comfortable' }, { value: 'compact', label: 'Compact' }] },
                    { label: 'Air quality scale', key: 'aqiScale', options: [{ value: 'us', label: 'US AQI' }, { value: 'eu', label: 'EU AQI' }] },
                    { label: 'Temperature', key: 'tempUnit', options: [{ value: 'c', label: '°C' }, { value: 'f', label: '°F' }] },
                    { label: 'Distance', key: 'distanceUnit', options: [{ value: 'km', label: 'km' }, { value: 'mi', label: 'miles' }] },
                  ] as const
                ).map((row) => (
                  <div key={row.key}>
                    <p className="mb-1.5 text-[13px] font-medium text-slate-700 dark:text-slate-300">{row.label}</p>
                    <SegmentedControl
                      label={row.label}
                      value={prefs[row.key] as string}
                      onChange={(v) => patch({ preferences: { [row.key]: v } as Partial<WorkspacePreferences> })}
                      options={row.options.map((o) => ({ value: o.value as string, label: o.label }))}
                    />
                  </div>
                ))}
              </div>

              <div>
                <p className="mb-1.5 text-[13px] font-medium text-slate-700 dark:text-slate-300" id="accent-label">
                  Accent color
                </p>
                <div role="radiogroup" aria-labelledby="accent-label" className="flex flex-wrap gap-2">
                  {ACCENTS.map((a, i) => {
                    const selected = a.id === prefs.accent;
                    return (
                      // biome-ignore lint/a11y/useSemanticElements: WAI-ARIA APG radio group (roving tabindex + arrow keys) on a styled button; equivalent semantics to a native radio
                      <button
                        key={a.id}
                        ref={(el) => {
                          accentRefs.current[i] = el;
                        }}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        tabIndex={i === accentIndex ? 0 : -1}
                        onClick={() => patch({ preferences: { accent: a.id } })}
                        onKeyDown={(e) => onAccentKey(e, i)}
                        className={cn(
                          'inline-flex h-9 items-center gap-2 rounded-xl border px-3 text-[13px] font-medium transition-[border-color,background-color] duration-150',
                          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]',
                          selected
                            ? 'border-slate-900 bg-slate-50 text-slate-900 dark:border-white dark:bg-slate-800 dark:text-white'
                            : 'border-slate-200 text-slate-600 hover:border-slate-300 dark:border-slate-700 dark:text-slate-300'
                        )}
                      >
                        <span className="h-3.5 w-3.5 rounded-full" style={{ backgroundColor: a.swatch }} aria-hidden="true" />
                        {a.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="border-t border-slate-100 dark:border-slate-800">
                <Switch
                  label="Reduce motion"
                  description="Turn off animations and transitions."
                  checked={prefs.reducedMotion}
                  onChange={(v) => patch({ preferences: { reducedMotion: v } })}
                />
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card aria-labelledby="privacy-title">
            <CardHeader>
              <div>
                <CardTitle id="privacy-title">Privacy</CardTitle>
                <CardDescription>Control what appears on the leaderboard and share cards.</CardDescription>
              </div>
            </CardHeader>
            <CardContent className="divide-y divide-slate-100 py-0 sm:py-0 dark:divide-slate-800">
              <Switch
                label="Show me on the leaderboard"
                description="Turn off to keep your points and rank private."
                checked={user.privacy.leaderboardOptIn}
                onChange={(v) => patch({ privacy: { leaderboardOptIn: v } })}
              />
              <Switch
                label="Anonymous mode"
                description={`Show ${user.anonymousHandle} instead of your name and hide your neighborhood.`}
                checked={user.privacy.anonymousMode}
                onChange={(v) => patch({ privacy: { anonymousMode: v } })}
              />
              <Switch
                label="Neighborhood on share cards"
                description="Turn off to show only your city."
                checked={user.privacy.shareNeighborhoodOnCard}
                onChange={(v) => patch({ privacy: { shareNeighborhoodOnCard: v } })}
              />
              <Switch
                label="Use workouts in AI advice"
                description="Lets the planner consider your recent workout load."
                checked={user.privacy.fitnessDataOptIn}
                onChange={(v) => patch({ privacy: { fitnessDataOptIn: v } })}
              />
            </CardContent>
          </Card>

          <Card aria-labelledby="data-title">
            <CardHeader>
              <div>
                <CardTitle id="data-title">Your data</CardTitle>
                <CardDescription>Back up, move to another device, or erase everything.</CardDescription>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              <input ref={restoreRef} type="file" accept="application/json,.json" className="hidden" onChange={restore} aria-label="Choose a backup file to restore" />
              <div className="flex flex-wrap gap-2">
                <Button onClick={exportData} disabled={busy !== null}>
                  {busy === 'export' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Download className="h-4 w-4" aria-hidden="true" />}
                  Export backup
                </Button>
                <Button onClick={() => restoreRef.current?.click()} disabled={busy !== null}>
                  {busy === 'restore' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Upload className="h-4 w-4" aria-hidden="true" />}
                  Restore backup
                </Button>
                <Button variant="ghost" onClick={clearChat} disabled={busy !== null}>
                  Clear conversations
                </Button>
              </div>
              <div className="rounded-xl border border-red-200 p-4 dark:border-red-900/60">
                <p className="text-sm font-semibold text-slate-900 dark:text-white">{user.isDemo ? 'Clear sample data' : 'Delete everything'}</p>
                <p className="mt-0.5 text-[13px] leading-5 text-slate-600 dark:text-slate-400">
                  Erases your profile, health notes, plans, chats, workouts and challenge history from this browser.
                </p>
                <Button variant="danger" size="sm" className="mt-3" onClick={() => setDeleteOpen(true)}>
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  {user.isDemo ? 'Clear sample data' : 'Delete all data'}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      <Dialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        busy={deleting}
        size="sm"
        role="alertdialog"
        title={user.isDemo ? 'Clear the sample data?' : 'Delete all your data?'}
        description={user.isDemo ? 'You can then create your own profile.' : 'This cannot be undone. Export a backup first if you want a copy.'}
        footer={
          <>
            <Button onClick={() => setDeleteOpen(false)} disabled={deleting}>
              Cancel
            </Button>
            <Button variant="danger" onClick={deleteAll} disabled={deleting}>
              {deleting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              {user.isDemo ? 'Clear sample data' : 'Delete permanently'}
            </Button>
          </>
        }
      >
        <label className="flex cursor-pointer items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300">
          <input type="checkbox" checked={removeKeys} onChange={(e) => setRemoveKeys(e.target.checked)} className="h-4 w-4 rounded border-slate-300 accent-[var(--accent-primary)]" />
          Also remove my saved API keys
        </label>
      </Dialog>
    </div>
  );
}
