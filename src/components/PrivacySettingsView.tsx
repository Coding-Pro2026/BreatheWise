import React, { useEffect, useRef, useState } from 'react';
import { Check, Download, Moon, ShieldCheck, Sun, Trash2, Upload, X } from 'lucide-react';
import { api } from '../lib/api';
import { isStoragePersistent } from '../lib/storage';
import type { AccentTheme, PrivacySettings, UserAccount, WorkspacePreferences } from '../types';

interface PrivacySettingsViewProps {
  user: UserAccount;
  onUserUpdated: (user: UserAccount) => void;
  onDataErased: (keysRemoved: boolean) => void;
  onRestored: (user: UserAccount) => void;
}

const ACCENTS: Array<{ id: AccentTheme; label: string; swatch: string }> = [
  { id: 'teal', label: 'Glacier Teal', swatch: '#0d9488' },
  { id: 'nordic', label: 'Nordic Blue', swatch: '#2563eb' },
  { id: 'pine', label: 'Pine Emerald', swatch: '#15803d' },
  { id: 'amber', label: 'Winter Amber', swatch: '#b45309' },
];

export function PrivacySettingsView({
  user,
  onUserUpdated,
  onDataErased,
  onRestored,
}: PrivacySettingsViewProps) {
  const [displayName, setDisplayName] = useState(user.displayName);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [alsoRemoveKeys, setAlsoRemoveKeys] = useState(false);
  const restoreRef = useRef<HTMLInputElement | null>(null);
  const persistent = isStoragePersistent();

  useEffect(() => {
    setDisplayName(user.displayName);
  }, [user.displayName]);

  useEffect(() => {
    if (!savedNotice) return;
    const t = window.setTimeout(() => setSavedNotice(null), 3000);
    return () => window.clearTimeout(t);
  }, [savedNotice]);

  useEffect(() => {
    if (!confirmDeleteOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !deleting) setConfirmDeleteOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [confirmDeleteOpen, deleting]);

  const patchSettings = async (patch: {
    displayName?: string;
    preferences?: Partial<WorkspacePreferences>;
    privacy?: Partial<PrivacySettings>;
  }) => {
    setSaving(true);
    setError(null);
    setSavedNotice(null);
    try {
      const { user: updated } = await api.updateProfile(patch);
      onUserUpdated(updated);
      setSavedNotice('Settings saved on this device.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleExportData = async () => {
    setError(null);
    try {
      const payload = await api.exportPrivacyData();
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `breathewise-private-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      // Revoking synchronously can cancel the download in some browsers
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setSavedNotice('Downloaded your complete personal data archive (JSON).');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed.');
    }
  };

  const handleClearChat = async () => {
    if (!window.confirm('Permanently clear all of your AI advisor conversations?')) return;
    setError(null);
    try {
      await api.clearChatHistory();
      setSavedNotice('Cleared all private AI advisor conversations.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not clear conversations.');
    }
  };

  const handleDeleteAccount = async () => {
    setDeleting(true);
    setError(null);
    try {
      await api.deleteAllData({ includeKeys: alsoRemoveKeys });
      onDataErased(alsoRemoveKeys);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete data.');
      setDeleting(false);
    }
  };

  const handleRestore = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    if (file.size > 5 * 1024 * 1024) {
      setError('Backup file must be smaller than 5 MB.');
      return;
    }
    if (!window.confirm('Restoring replaces all BreatheWise data in this browser with the backup. Continue?')) return;
    try {
      let parsed: unknown;
      try {
        parsed = JSON.parse(await file.text());
      } catch {
        throw new Error('This file is not valid JSON.');
      }
      const { user: restored } = await api.importPrivacyData(parsed);
      onRestored(restored);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not restore this backup.');
    }
  };

  return (
    <div className="space-y-6">
      {savedNotice && (
        <div className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
          <Check className="w-4 h-4 shrink-0" />
          <span>{savedNotice}</span>
        </div>
      )}

      {error && (
        <div className="p-3.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Workspace Customization Panel */}
        <div className="xl:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-6">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Workspace Customization
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Personalize theme, accent palette, layout density, motion, and measurement scales.
            </p>
          </div>

          {/* Theme Mode */}
          <div className="flex items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
            <div>
              <p className="text-sm font-medium text-slate-900 dark:text-white">Appearance</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Switch between crisp daylight and low-glare dark mode.
              </p>
            </div>
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg shrink-0">
              <button
                type="button"
                disabled={saving}
                onClick={() => patchSettings({ preferences: { theme: 'light' } })}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  user.preferences.theme === 'light'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Sun className="w-3.5 h-3.5" />
                <span>Light</span>
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => patchSettings({ preferences: { theme: 'dark' } })}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  user.preferences.theme === 'dark'
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Moon className="w-3.5 h-3.5" />
                <span>Dark</span>
              </button>
            </div>
          </div>

          {/* Accent Color */}
          <div className="pb-5 border-b border-slate-200 dark:border-slate-800">
            <p className="text-sm font-medium text-slate-900 dark:text-white mb-2.5">
              Accent Palette
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {ACCENTS.map((item) => {
                const selected = user.preferences.accent === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={saving}
                    onClick={() => patchSettings({ preferences: { accent: item.id } })}
                    className={`flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border transition-colors ${
                      selected
                        ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--accent-strong)]'
                        : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span
                      className="w-3 h-3 rounded-sm shrink-0"
                      style={{ backgroundColor: item.swatch }}
                    />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Units & Density */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
            <div>
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
                Air Quality Scale
              </p>
              <div className="grid grid-cols-2 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                {(['us', 'eu'] as const).map((scale) => (
                  <button
                    key={scale}
                    type="button"
                    disabled={saving}
                    onClick={() => patchSettings({ preferences: { aqiScale: scale } })}
                    className={`py-1.5 text-xs font-medium rounded-md transition-colors ${
                      user.preferences.aqiScale === scale
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {scale === 'us' ? 'US AQI' : 'European EAQI'}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
                Layout Density
              </p>
              <div className="grid grid-cols-2 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                {(['comfortable', 'compact'] as const).map((density) => (
                  <button
                    key={density}
                    type="button"
                    disabled={saving}
                    onClick={() => patchSettings({ preferences: { density } })}
                    className={`py-1.5 text-xs font-medium rounded-md capitalize transition-colors ${
                      user.preferences.density === density
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {density}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
                Temperature
              </p>
              <div className="grid grid-cols-2 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                {(['c', 'f'] as const).map((unit) => (
                  <button
                    key={unit}
                    type="button"
                    onClick={() => patchSettings({ preferences: { tempUnit: unit } })}
                    className={`py-1.5 text-xs font-medium rounded-md transition-colors ${
                      user.preferences.tempUnit === unit
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {unit === 'c' ? 'Celsius (°C)' : 'Fahrenheit (°F)'}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
                Distance Units
              </p>
              <div className="grid grid-cols-2 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                {(['km', 'mi'] as const).map((unit) => (
                  <button
                    key={unit}
                    type="button"
                    onClick={() => patchSettings({ preferences: { distanceUnit: unit } })}
                    className={`py-1.5 text-xs font-medium rounded-md transition-colors ${
                      user.preferences.distanceUnit === unit
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {unit === 'km' ? 'Kilometers' : 'Miles'}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Reduced Motion */}
          <label className="flex items-center justify-between gap-4 cursor-pointer">
            <div>
              <p className="text-sm font-medium text-slate-900 dark:text-white">Reduced Motion</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Disable interface transitions and micro-animations.
              </p>
            </div>
            <input
              type="checkbox"
              checked={user.preferences.reducedMotion}
              onChange={(e) => patchSettings({ preferences: { reducedMotion: e.target.checked } })}
              className="h-4 w-4 rounded border-slate-300 text-[var(--accent-primary)] focus:ring-[var(--accent-ring)]"
            />
          </label>
        </div>

        {/* Data Privacy & Access Isolation Center */}
        <div className="xl:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-6">
          <div className="flex items-start gap-3">
            <ShieldCheck className="w-5 h-5 text-[var(--accent-primary)] shrink-0 mt-0.5" />
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                Data Privacy &amp; Local Storage
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                {user.isDemo ? 'Sample profile. ' : ''}Your profile, health notes, advisor chats and workouts are stored
                only in this browser. Nothing is uploaded to a BreatheWise server. Export a backup to move your data to
                another device.
                {!persistent && ' Warning: this browser is blocking storage, so data will be lost when the tab closes.'}
              </p>
            </div>
          </div>

          {/* Display Name Update */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (displayName.trim().length >= 2) {
                patchSettings({ displayName: displayName.trim() });
              }
            }}
            className="flex items-end gap-2.5 pb-5 border-b border-slate-200 dark:border-slate-800"
          >
            <div className="flex-1">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Display Name (Anonymous handle: <span className="font-mono">{user.anonymousHandle}</span>)
              </label>
              <input
                type="text"
                minLength={2}
                maxLength={60}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
            </div>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-slate-100 dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white transition-colors whitespace-nowrap"
            >
              Update Name
            </button>
          </form>

          {/* Privacy Toggles */}
          <div className="space-y-4 pb-5 border-b border-slate-200 dark:border-slate-800">
            <label className="flex items-start justify-between gap-4 cursor-pointer">
              <div>
                <p className="text-sm font-medium text-slate-900 dark:text-white">
                  Appear on Community Leaderboard
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Turn off to keep your points and rank completely private while still logging actions.
                </p>
              </div>
              <input
                type="checkbox"
                checked={user.privacy.leaderboardOptIn}
                onChange={(e) => patchSettings({ privacy: { leaderboardOptIn: e.target.checked } })}
                className="mt-1 h-4 w-4 rounded border-slate-300 text-[var(--accent-primary)] focus:ring-[var(--accent-ring)]"
              />
            </label>

            <label className="flex items-start justify-between gap-4 cursor-pointer">
              <div>
                <p className="text-sm font-medium text-slate-900 dark:text-white">
                  Anonymous Handle Mode
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Display <span className="font-mono">{user.anonymousHandle}</span> and hide your
                  district name on public leaderboards and share cards.
                </p>
              </div>
              <input
                type="checkbox"
                checked={user.privacy.anonymousMode}
                onChange={(e) => patchSettings({ privacy: { anonymousMode: e.target.checked } })}
                className="mt-1 h-4 w-4 rounded border-slate-300 text-[var(--accent-primary)] focus:ring-[var(--accent-ring)]"
              />
            </label>

            <label className="flex items-start justify-between gap-4 cursor-pointer">
              <div>
                <p className="text-sm font-medium text-slate-900 dark:text-white">
                  Show Neighborhood on Social Progress Cards
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Disable to show only your city name when exporting shareable PNG cards.
                </p>
              </div>
              <input
                type="checkbox"
                checked={user.privacy.shareNeighborhoodOnCard}
                onChange={(e) =>
                  patchSettings({ privacy: { shareNeighborhoodOnCard: e.target.checked } })
                }
                className="mt-1 h-4 w-4 rounded border-slate-300 text-[var(--accent-primary)] focus:ring-[var(--accent-ring)]"
              />
            </label>

            <label className="flex items-start justify-between gap-4 cursor-pointer">
              <div>
                <p className="text-sm font-medium text-slate-900 dark:text-white">
                  Include Synced Workouts in AI Advice
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Allows the GenAI assistant to consider your recent workout load when recommending daily plans.
                </p>
              </div>
              <input
                type="checkbox"
                checked={user.privacy.fitnessDataOptIn}
                onChange={(e) => patchSettings({ privacy: { fitnessDataOptIn: e.target.checked } })}
                className="mt-1 h-4 w-4 rounded border-slate-300 text-[var(--accent-primary)] focus:ring-[var(--accent-ring)]"
              />
            </label>
          </div>

          {/* Data Sovereignty Actions */}
          <div className="space-y-3">
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Your Data Rights
            </p>
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={handleExportData}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export Backup (JSON)</span>
              </button>

              <button
                type="button"
                onClick={() => restoreRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Restore Backup</span>
              </button>
              <input
                ref={restoreRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={handleRestore}
                aria-label="Restore a BreatheWise backup file"
              />

              <button
                type="button"
                onClick={handleClearChat}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear AI Chat History</span>
              </button>

              <button
                type="button"
                onClick={() => setConfirmDeleteOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-900 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{user.isDemo ? 'Start My Own Profile' : 'Delete Profile & All Data'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Permanent data deletion modal */}
      {confirmDeleteOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm deleting all data"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 shadow-xl">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                {user.isDemo ? 'Clear the sample data?' : 'Permanently delete your data?'}
              </h3>
              <button
                type="button"
                onClick={() => setConfirmDeleteOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                aria-label="Cancel deletion"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed mb-4">
              This erases your profile, health notes, AI plans, advisor chats, workouts and challenge history from
              this browser. {user.isDemo ? 'You can then create your own profile.' : 'Export a backup first if you want to keep a copy. This cannot be undone.'}
            </p>
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 mb-6 cursor-pointer">
              <input
                type="checkbox"
                checked={alsoRemoveKeys}
                onChange={(e) => setAlsoRemoveKeys(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300"
              />
              <span>Also remove my saved API keys</span>
            </label>
            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setConfirmDeleteOpen(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleDeleteAccount}
                className="px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg disabled:opacity-60"
              >
                {deleting ? 'Erasing...' : user.isDemo ? 'Clear Sample Data' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
