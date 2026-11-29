import React, { useEffect, useState } from 'react';
import { Award, CheckCircle2, Plus, Trash2, Trophy, X } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import type { ChallengeItem, LeaderboardEntry, UserAccount } from '../types';
import communityImage from '../assets/images/community_clean_commute_1795952690187.jpg';

interface CommunityViewProps {
  user: UserAccount;
  onUserUpdated: (user: UserAccount) => void;
  onRankChanged: (rank: number | null) => void;
  refreshSignal: number;
}

const CATEGORIES: Array<'All' | ChallengeItem['category']> = [
  'All',
  'Mobility',
  'Indoor Air',
  'Energy & Heating',
  'Community Action',
];

export function CommunityView({
  user,
  onUserUpdated,
  onRankChanged,
  refreshSignal,
}: CommunityViewProps) {
  const [subTab, setSubTab] = useState<'challenges' | 'leaderboard'>('challenges');
  const [category, setCategory] = useState<'All' | ChallengeItem['category']>('All');
  const [challenges, setChallenges] = useState<ChallengeItem[]>([]);
  const [loadingChallenges, setLoadingChallenges] = useState(true);
  const [completingId, setCompletingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [scope, setScope] = useState<'global' | 'city'>('global');
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [communityCo2, setCommunityCo2] = useState(0);
  const [communityActions, setCommunityActions] = useState(0);
  const [currentRank, setCurrentRank] = useState<number | null>(null);
  const [loadingBoard, setLoadingBoard] = useState(true);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newCategory, setNewCategory] = useState<ChallengeItem['category']>('Community Action');
  const [newDifficulty, setNewDifficulty] = useState<ChallengeItem['difficulty']>('Standard');
  const [newPoints, setNewPoints] = useState(60);
  const [newCo2, setNewCo2] = useState(1.8);
  const [newImpactNote, setNewImpactNote] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [bannerImgFailed, setBannerImgFailed] = useState(false);

  useEffect(() => {
    if (!showCreateModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !creating) setShowCreateModal(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showCreateModal, creating]);

  const loadChallenges = async () => {
    setLoadingChallenges(true);
    try {
      const res = await api.getChallenges();
      setChallenges(res.challenges);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load challenges.');
    } finally {
      setLoadingChallenges(false);
    }
  };

  const loadLeaderboard = async (targetScope: 'global' | 'city') => {
    setLoadingBoard(true);
    try {
      const res = await api.getLeaderboard(targetScope);
      setEntries(res.entries);
      setCurrentRank(res.currentUserRank);
      setCommunityCo2(res.communityTotalCo2Kg);
      setCommunityActions(res.communityTotalChallenges);
      if (targetScope === 'global') {
        onRankChanged(res.currentUserRank);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load leaderboard.');
    } finally {
      setLoadingBoard(false);
    }
  };

  useEffect(() => {
    loadChallenges();
  }, [refreshSignal]);

  useEffect(() => {
    loadLeaderboard(scope);
  }, [scope, user.points, user.privacy.leaderboardOptIn, user.privacy.anonymousMode, user.profile.city]);

  const handleComplete = async (challenge: ChallengeItem) => {
    setCompletingId(challenge.id);
    setError(null);
    setFeedback(null);
    try {
      const res = await api.completeChallenge(challenge.id);
      onUserUpdated(res.user);
      setChallenges((prev) =>
        prev.map((c) =>
          c.id === challenge.id
            ? { ...c, completedToday: true, totalCompletions: c.totalCompletions + 1 }
            : c
        )
      );
      setFeedback(
        `Logged "${challenge.title}" — +${res.awardedPoints} points and ${res.co2SavedKg} kg CO₂e saved.`
      );
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        // Already logged today (e.g. from another tab): reflect that instead of offering the button again
        setChallenges((prev) => prev.map((c) => (c.id === challenge.id ? { ...c, completedToday: true } : c)));
      }
      setError(err instanceof Error ? err.message : 'Could not log challenge.');
    } finally {
      setCompletingId(null);
    }
  };

  const handleDeleteChallenge = async (challenge: ChallengeItem) => {
    if (!window.confirm(`Remove your custom challenge "${challenge.title}"? Points you already earned are kept.`)) return;
    setDeletingId(challenge.id);
    setError(null);
    try {
      await api.deleteChallenge(challenge.id);
      setChallenges((prev) => prev.filter((c) => c.id !== challenge.id));
      setFeedback(`Removed custom challenge "${challenge.title}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove challenge.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleCreateChallenge = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setCreateError(null);
    try {
      const { challenge } = await api.createChallenge({
        title: newTitle,
        description: newDesc,
        category: newCategory,
        difficulty: newDifficulty,
        points: Number(newPoints),
        co2SavedKg: Number(newCo2),
        pm25ImpactNote: newImpactNote,
      });
      setChallenges((prev) => [challenge, ...prev]);
      setShowCreateModal(false);
      setNewTitle('');
      setNewDesc('');
      setNewImpactNote('');
      setFeedback(`Added custom neighborhood challenge "${challenge.title}".`);
    } catch (err) {
      // Show inside the modal: a page-level banner would be hidden behind the dialog
      setCreateError(err instanceof Error ? err.message : 'Unable to create challenge.');
    } finally {
      setCreating(false);
    }
  };

  const filteredChallenges =
    category === 'All' ? challenges : challenges.filter((c) => c.category === category);

  return (
    <div className="space-y-6">
      {/* Editorial Community Impact Banner */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch">
        <div className="lg:col-span-5 relative min-h-[210px] bg-slate-900">
          {!bannerImgFailed ? (
            <img
              src={communityImage}
              alt="Families and neighbors cycling and walking along a winter city street"
              referrerPolicy="no-referrer"
              onError={() => setBannerImgFailed(true)}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="w-full h-full bg-gradient-to-br from-slate-800 to-emerald-950" />
          )}
        </div>

        <div className="lg:col-span-7 p-6 flex flex-col justify-between gap-5">
          <div>
            <p className="text-xs font-medium text-[var(--accent-primary)]">
              Neighborhood Clean-Air Collective · Privacy-Safe Rankings
            </p>
            <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-white mt-1">
              Complete daily clean-air challenges and lift your district’s standing.
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">
              Every verified habit earns clean-air points and calculates avoided emissions. Only
              opted-in display names or anonymous handles appear on the leaderboard.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-4 pt-4 border-t border-slate-200 dark:border-slate-800">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Your Standing</p>
              <p className="font-mono text-xl font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5">
                {user.privacy.leaderboardOptIn && currentRank ? `#${currentRank}` : 'Hidden'}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Collective CO₂e Saved</p>
              <p className="font-mono text-xl font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5">
                {communityCo2.toFixed(1)} kg
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Community Actions</p>
              <p className="font-mono text-xl font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5">
                {communityActions}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Primary Sub-Navigation & Action Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg self-start">
          <button
            type="button"
            onClick={() => setSubTab('challenges')}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              subTab === 'challenges'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Award className="w-3.5 h-3.5" />
            <span>Challenges ({challenges.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('leaderboard')}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              subTab === 'leaderboard'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Trophy className="w-3.5 h-3.5" />
            <span>Community Leaderboard</span>
          </button>
        </div>

        {subTab === 'challenges' ? (
          <button
            type="button"
            onClick={() => {
              setCreateError(null);
              setShowCreateModal(true);
            }}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] transition-colors whitespace-nowrap self-start sm:self-auto"
          >
            <Plus className="w-4 h-4" />
            <span>Create Challenge</span>
          </button>
        ) : (
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setScope('global')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                scope === 'global'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Global Network
            </button>
            <button
              type="button"
              onClick={() => setScope('city')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                scope === 'city'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {user.profile.city} Only
            </button>
          </div>
        )}
      </div>

      {feedback && (
        <div className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-3">
          <span>{feedback}</span>
          <button type="button" onClick={() => setFeedback(null)} aria-label="Dismiss notice">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {error && (
        <div className="p-3.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {subTab === 'challenges' ? (
        <div className="space-y-4">
          {/* Category Filter Bar */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  category === cat
                    ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950'
                    : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          {loadingChallenges ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[1, 2, 3, 4].map((n) => (
                <div
                  key={n}
                  className="h-44 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse"
                />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredChallenges.map((item) => (
                <div
                  key={item.id}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 mb-2">
                      <span>
                        {item.category} · {item.difficulty}
                        {item.isCustom ? ' · Custom' : ''}
                      </span>
                      <span className="font-mono font-semibold text-[var(--accent-primary)] tabular-nums">
                        +{item.points} pts · {item.co2SavedKg} kg CO₂e
                      </span>
                    </div>
                    <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                      {item.title}
                    </h3>
                    <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">
                      {item.description}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 leading-relaxed">
                      <span className="font-semibold text-slate-700 dark:text-slate-300">
                        Direct air impact:
                      </span>{' '}
                      {item.pm25ImpactNote}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-3 pt-1">
                    <span className="inline-flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      Logged {item.totalCompletions}×
                      {item.isCustom && (
                        <button
                          type="button"
                          onClick={() => handleDeleteChallenge(item)}
                          disabled={deletingId === item.id}
                          className="p-1 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 disabled:opacity-50"
                          aria-label={`Remove custom challenge ${item.title}`}
                          title="Remove custom challenge"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </span>
                    <button
                      type="button"
                      disabled={item.completedToday || completingId === item.id}
                      onClick={() => handleComplete(item)}
                      className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                        item.completedToday
                          ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900 cursor-default'
                          : 'bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-white'
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>
                        {item.completedToday
                          ? 'Completed Today'
                          : completingId === item.id
                          ? 'Logging...'
                          : `Log Action (+${item.points} pts)`}
                      </span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {!user.privacy.leaderboardOptIn && (
            <div className="px-5 py-3 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
              You are hidden from the leaderboard (Privacy &amp; Theme settings). You can still view community progress below.
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/60">
                  <th className="py-3 pl-5 pr-3 w-16">Rank</th>
                  <th className="py-3 px-3">Participant</th>
                  <th className="py-3 px-3">District / City</th>
                  <th className="py-3 px-3 text-right">Actions</th>
                  <th className="py-3 px-3 text-right">Streak</th>
                  <th className="py-3 px-3 text-right">CO₂e Saved</th>
                  <th className="py-3 pl-3 pr-5 text-right">Points</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {loadingBoard ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-xs text-slate-500">
                      Loading community rankings...
                    </td>
                  </tr>
                ) : entries.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-xs text-slate-500">
                      No opted-in participants in {user.profile.city} yet. Log a challenge to lead your city!
                    </td>
                  </tr>
                ) : (
                  entries.map((row) => (
                    <tr
                      key={`${row.rank}-${row.publicName}-${row.city}`}
                      className={`transition-colors ${
                        row.isCurrentUser
                          ? 'bg-[var(--accent-soft)]/50 font-medium'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="py-3 pl-5 pr-3 font-mono tabular-nums text-xs font-semibold text-slate-700 dark:text-slate-300">
                        #{row.rank}
                      </td>
                      <td className="py-3 px-3 text-slate-900 dark:text-white">
                        {row.publicName}
                        {row.isCurrentUser && (
                          <span className="ml-2 text-xs text-[var(--accent-primary)] font-semibold">
                            (You)
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-xs text-slate-600 dark:text-slate-400">
                        {row.neighborhood} · {row.city}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300">
                        {row.completedChallenges}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300">
                        {row.streakDays}d
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300">
                        {row.co2SavedKg.toFixed(1)} kg
                      </td>
                      <td className="py-3 pl-3 pr-5 text-right font-mono tabular-nums text-sm font-semibold text-slate-900 dark:text-white">
                        {row.points.toLocaleString()}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Create Custom Challenge Modal */}
      {showCreateModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Create custom challenge"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-lg w-full p-6 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                Create Neighborhood Challenge
              </h3>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                aria-label="Close dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateChallenge} className="space-y-4">
              {createError && (
                <div role="alert" className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
                  {createError}
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Challenge Title
                </label>
                <input
                  type="text"
                  required
                  minLength={4}
                  maxLength={90}
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="e.g., Walking School Bus Friday"
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Description
                </label>
                <textarea
                  required
                  rows={2}
                  minLength={10}
                  maxLength={320}
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder="Describe the concrete low-emission action families can complete today."
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Category
                  </label>
                  <select
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value as ChallengeItem['category'])}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  >
                    <option value="Mobility">Mobility</option>
                    <option value="Indoor Air">Indoor Air</option>
                    <option value="Energy & Heating">Energy & Heating</option>
                    <option value="Community Action">Community Action</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Difficulty
                  </label>
                  <select
                    value={newDifficulty}
                    onChange={(e) => setNewDifficulty(e.target.value as ChallengeItem['difficulty'])}
                    className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  >
                    <option value="Starter">Starter</option>
                    <option value="Standard">Standard</option>
                    <option value="High Impact">High Impact</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Points (15–150)
                  </label>
                  <input
                    type="number"
                    min={15}
                    max={150}
                    required
                    value={newPoints}
                    onChange={(e) => setNewPoints(Math.round(Number(e.target.value)))}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Est. CO₂e Saved (kg)
                  </label>
                  <input
                    type="number"
                    min={0.1}
                    max={25}
                    step={0.1}
                    required
                    value={newCo2}
                    onChange={(e) => setNewCo2(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Direct Air Quality Impact
                </label>
                <input
                  type="text"
                  required
                  minLength={6}
                  maxLength={240}
                  value={newImpactNote}
                  onChange={(e) => setNewImpactNote(e.target.value)}
                  placeholder="e.g., Eliminates morning cold-start tailpipe particulates near school gates."
                  className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="px-4 py-2 text-xs font-semibold text-white rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-60"
                >
                  {creating ? 'Creating...' : 'Save Challenge'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
