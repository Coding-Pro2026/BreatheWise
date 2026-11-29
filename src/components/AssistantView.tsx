import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Plus,
  RefreshCw,
  Send,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { api } from '../lib/api';
import type {
  AirQualityData,
  AiActionPlan,
  ChatMessage,
  HouseholdProfile,
  UserAccount,
} from '../types';
import indoorImage from '../assets/images/indoor_air_sanctuary_1795952690189.jpg';

interface AssistantViewProps {
  user: UserAccount;
  airQuality: AirQualityData | null;
  onUserUpdated: (user: UserAccount) => void;
  onChallengeAdded: () => void;
  onOpenKeys: () => void;
}

const QUICK_QUESTIONS = [
  'How do I build a budget Corsi-Rosenthal air box for our bedroom tonight?',
  'When is the safest time today to walk our kids to school or open windows?',
  'How much PM2.5 does cooking on a gas stove add, and how do we cut it fast?',
  'Is an outdoor jog safe right now or should I switch to indoor training?',
];

export function AssistantView({
  user,
  airQuality,
  onUserUpdated,
  onChallengeAdded,
  onOpenKeys,
}: AssistantViewProps) {
  const [plan, setPlan] = useState<AiActionPlan | null>(null);
  const [planLoading, setPlanLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [rememberedNotice, setRememberedNotice] = useState<string | null>(null);

  const [hackFilter, setHackFilter] = useState<'All' | 'Free' | 'Budget' | 'Moderate'>('All');
  const [showProfileEditor, setShowProfileEditor] = useState(false);
  const [profileDraft, setProfileDraft] = useState<HouseholdProfile>(user.profile);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileSavedToast, setProfileSavedToast] = useState(false);
  const [addingChallenge, setAddingChallenge] = useState(false);
  const [challengeAdded, setChallengeAdded] = useState(false);
  const [indoorImgFailed, setIndoorImgFailed] = useState(false);

  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const [offlineChatNotice, setOfflineChatNotice] = useState<string | null>(null);

  // Re-sync the editor only when the saved profile actually changes (not on unrelated user updates
  // like a theme toggle), so unsaved edits are not wiped out.
  const profileKey = JSON.stringify(user.profile);
  useEffect(() => {
    setProfileDraft(user.profile);
  }, [profileKey]);

  useEffect(() => {
    if (!rememberedNotice) return;
    const t = window.setTimeout(() => setRememberedNotice(null), 6000);
    return () => window.clearTimeout(t);
  }, [rememberedNotice]);

  useEffect(() => {
    if (!profileSavedToast) return;
    const t = window.setTimeout(() => setProfileSavedToast(false), 2500);
    return () => window.clearTimeout(t);
  }, [profileSavedToast]);

  useEffect(() => {
    let active = true;
    Promise.all([api.getSavedPlan(), api.getChatHistory()])
      .then(([planRes, chatRes]) => {
        if (!active) return;
        setPlan(planRes.plan);
        setMessages(chatRes.messages);
      })
      .catch((err) => {
        if (!active) return;
        setPlanError(err instanceof Error ? err.message : 'Unable to load assistant history.');
      })
      .finally(() => {
        if (active) setPlanLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  // Scroll only the chat panel (not the whole page) to the newest message
  useEffect(() => {
    const el = chatScrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, chatLoading]);

  const handleGeneratePlan = async () => {
    setGenerating(true);
    setPlanError(null);
    setChallengeAdded(false);
    try {
      const { plan: freshPlan } = await api.generatePlan();
      setPlan(freshPlan);
    } catch (err) {
      setPlanError(err instanceof Error ? err.message : 'Could not generate AI plan.');
    } finally {
      setGenerating(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setPlanError(null);
    try {
      const { user: updated } = await api.updateProfile({
        profile: { ...profileDraft, neighborhood: profileDraft.neighborhood.trim() || user.profile.neighborhood },
      });
      onUserUpdated(updated);
      setProfileSavedToast(true);
    } catch (err) {
      setPlanError(err instanceof Error ? err.message : 'Failed to update household profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleAddSuggestedChallenge = async () => {
    if (!plan) return;
    setAddingChallenge(true);
    try {
      await api.createChallenge({
        title: plan.suggestedChallenge.title,
        description: plan.suggestedChallenge.description,
        category: 'Community Action',
        difficulty: 'Standard',
        points: plan.suggestedChallenge.points,
        co2SavedKg: plan.suggestedChallenge.co2SavedKg,
        pm25ImpactNote: `Tailored for ${plan.city} (AQI ${plan.aqiSnapshot}) via BreatheWise AI Assistant.`,
      });
      setChallengeAdded(true);
      onChallengeAdded();
    } catch (err) {
      setPlanError(err instanceof Error ? err.message : 'Could not add challenge.');
    } finally {
      setAddingChallenge(false);
    }
  };

  const handleSendChat = async (textOverride?: string) => {
    const content = (textOverride ?? chatInput).trim();
    if (!content || chatLoading) return;
    setChatError(null);
    setChatLoading(true);
    if (!textOverride) setChatInput('');

    try {
      const { userMessage, assistantMessage, newlyRemembered, engine, fallbackReason } = await api.sendChatMessage(content);
      setMessages((prev) => [...prev, userMessage, assistantMessage]);
      setOfflineChatNotice(engine === 'offline' ? fallbackReason || 'Built-in guidance was used.' : null);
      if (newlyRemembered && newlyRemembered.length > 0) {
        setRememberedNotice(
          `Saved to your Health Advisor memory: ${newlyRemembered.map((m) => m.fact).join('; ')}`
        );
      }
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Unable to reach AI advisor.');
      if (!textOverride) setChatInput(content);
    } finally {
      setChatLoading(false);
    }
  };

  const handleClearChat = async () => {
    if (!window.confirm('Clear your entire private advisor chat history? This cannot be undone.')) return;
    try {
      await api.clearChatHistory();
      setMessages([]);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Unable to clear chat.');
    }
  };

  const filteredHacks = plan
    ? hackFilter === 'All'
      ? plan.indoorHacks
      : plan.indoorHacks.filter((h) => h.costTier === hackFilter)
    : [];

  return (
    <div className="space-y-6">
      {/* Header & Household Context Customizer */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
              GenAI Smog & Low-Emission Action Planner
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              Grounded in live {user.profile.city} conditions
              {airQuality ? ` (AQI ${airQuality.current.usAqi}, PM2.5 ${airQuality.current.pm25} µg/m³)` : ''}{' '}
              and tailored strictly to your private household profile.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setShowProfileEditor((v) => !v)}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Household Profile</span>
              {showProfileEditor ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>

            <button
              type="button"
              onClick={handleGeneratePlan}
              disabled={generating}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-60 transition-colors whitespace-nowrap"
            >
              {generating ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>{generating ? 'Synthesizing Plan...' : plan ? 'Regenerate Today’s Plan' : 'Generate Tailored Plan'}</span>
            </button>
          </div>
        </div>

        {/* Collapsible Household Setup Editor */}
        {showProfileEditor && (
          <form
            onSubmit={handleSaveProfile}
            className="mt-6 pt-6 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4"
          >
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Neighborhood / District
              </label>
              <input
                type="text"
                maxLength={80}
                value={profileDraft.neighborhood}
                onChange={(e) => setProfileDraft({ ...profileDraft, neighborhood: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Household Size
              </label>
              <input
                type="number"
                min={1}
                max={20}
                value={profileDraft.householdSize}
                onChange={(e) =>
                  setProfileDraft({
                    ...profileDraft,
                    householdSize: Math.min(20, Math.max(1, Math.round(Number(e.target.value)) || 1)),
                  })
                }
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Respiratory Sensitivity
              </label>
              <select
                value={profileDraft.respiratorySensitivity}
                onChange={(e) =>
                  setProfileDraft({
                    ...profileDraft,
                    respiratorySensitivity: e.target.value as HouseholdProfile['respiratorySensitivity'],
                  })
                }
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              >
                <option value="none">None reported</option>
                <option value="mild">Mild allergies / winter cough</option>
                <option value="asthma_copd">Asthma / COPD / high sensitivity</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Primary Commute
              </label>
              <select
                value={profileDraft.commuteMode}
                onChange={(e) =>
                  setProfileDraft({
                    ...profileDraft,
                    commuteMode: e.target.value as HouseholdProfile['commuteMode'],
                  })
                }
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              >
                <option value="car_petrol">Petrol / Diesel Car</option>
                <option value="car_ev">Electric Vehicle</option>
                <option value="public_transit">Metro / Bus Transit</option>
                <option value="bicycle_walk">Walk / Bicycle</option>
                <option value="remote">Work From Home</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Home Heating
              </label>
              <select
                value={profileDraft.homeHeating}
                onChange={(e) =>
                  setProfileDraft({
                    ...profileDraft,
                    homeHeating: e.target.value as HouseholdProfile['homeHeating'],
                  })
                }
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              >
                <option value="electric_heat_pump">Electric / Heat Pump</option>
                <option value="gas_furnace">Natural Gas Furnace</option>
                <option value="district_heating">District Heating</option>
                <option value="wood_stove">Wood / Solid Fuel Stove</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Cooking Fuel
              </label>
              <select
                value={profileDraft.cookingFuel}
                onChange={(e) =>
                  setProfileDraft({
                    ...profileDraft,
                    cookingFuel: e.target.value as HouseholdProfile['cookingFuel'],
                  })
                }
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              >
                <option value="gas">Gas Range / LPG</option>
                <option value="induction_electric">Induction / Electric</option>
                <option value="biomass">Solid Fuel / Biomass</option>
              </select>
            </div>

            <div className="md:col-span-2 flex flex-wrap items-center gap-5 pt-4">
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={profileDraft.hasChildren}
                  onChange={(e) => setProfileDraft({ ...profileDraft, hasChildren: e.target.checked })}
                  className="rounded border-slate-300 text-[var(--accent-primary)] focus:ring-[var(--accent-ring)]"
                />
                <span>Children at home</span>
              </label>
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={profileDraft.hasSeniors}
                  onChange={(e) => setProfileDraft({ ...profileDraft, hasSeniors: e.target.checked })}
                  className="rounded border-slate-300 text-[var(--accent-primary)] focus:ring-[var(--accent-ring)]"
                />
                <span>Older adults at home</span>
              </label>
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={profileDraft.hasAirPurifier}
                  onChange={(e) => setProfileDraft({ ...profileDraft, hasAirPurifier: e.target.checked })}
                  className="rounded border-slate-300 text-[var(--accent-primary)] focus:ring-[var(--accent-ring)]"
                />
                <span>HEPA purifier available</span>
              </label>
            </div>

            <div className="md:col-span-2 lg:col-span-4 flex items-center justify-end gap-3 pt-2">
              {profileSavedToast && (
                <span className="text-xs text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1">
                  <Check className="w-3.5 h-3.5" /> Saved privately
                </span>
              )}
              <button
                type="submit"
                disabled={savingProfile}
                className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-slate-100 dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white transition-colors"
              >
                {savingProfile ? 'Saving...' : 'Save Household Profile'}
              </button>
            </div>
          </form>
        )}

        {planError && (
          <div className="mt-4 p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
            {planError}
          </div>
        )}
      </div>

      {/* Main Split: Action Plan (Left 7 cols) + Live AI Advisor Chat (Right 5 cols) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-7 space-y-6">
          {planLoading ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
              <div className="h-5 w-1/3 bg-slate-100 dark:bg-slate-800 rounded animate-pulse" />
              <div className="h-20 w-full bg-slate-100 dark:bg-slate-800 rounded animate-pulse" />
              <div className="h-28 w-full bg-slate-100 dark:bg-slate-800 rounded animate-pulse" />
            </div>
          ) : !plan ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center">
              <Sparkles className="w-8 h-8 text-[var(--accent-primary)] mx-auto mb-3" />
              <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                Generate your personalized winter smog strategy
              </h3>
              <p className="text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto mt-2 mb-6 leading-relaxed">
                BreatheWise analyzes {user.profile.city}’s live hourly PM2.5, wind speed, and your
                home setup to build low-emission daily routines, indoor air hacks, and clear impact
                explanations.
              </p>
              <button
                type="button"
                onClick={handleGeneratePlan}
                disabled={generating}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-60 transition-colors"
              >
                <Sparkles className="w-4 h-4" />
                <span>{generating ? 'Analyzing live air conditions...' : 'Generate My Daily Plan'}</span>
              </button>
            </div>
          ) : (
            <>
              {/* Executive Briefing */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 mb-2">
                  <span>
                    {plan.city} · Snapshot AQI {plan.aqiSnapshot}
                  </span>
                  <span className="font-mono tabular-nums">
                    Generated {new Date(plan.generatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
                <p className="text-sm sm:text-base text-slate-800 dark:text-slate-200 leading-relaxed">
                  {plan.executiveSummary}
                </p>
                {plan.engine === 'offline' && (
                  <p className="mt-3 flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 rounded-md px-2 py-1">
                    <span>Built-in plan from live air data. {plan.fallbackReason || ''}</span>
                    <button type="button" onClick={onOpenKeys} className="underline font-semibold">
                      Open API Keys
                    </button>
                  </p>
                )}
              </div>

              {/* Low-Emission Daily Routines */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
                <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white mb-1">
                  Low-Emission Daily Routines
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mb-5">
                  Sequenced around winter inversion cycles with direct health and emission outcomes.
                </p>

                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {plan.dailyRoutines.map((routine, idx) => (
                    <div key={`${routine.timeWindow}-${idx}`} className="py-4 first:pt-0 last:pb-0">
                      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1.5">
                        <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                          {routine.title}
                        </h4>
                        <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                          {routine.timeWindow} · -{routine.exposureReductionPct}% PM2.5 ·{' '}
                          {routine.co2SavedKg} kg CO₂e
                        </span>
                      </div>
                      <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                        {routine.action}
                      </p>
                      <div className="mt-2 text-xs text-slate-600 dark:text-slate-400 space-y-1">
                        <p>
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            Low-emission swap:
                          </span>{' '}
                          {routine.lowEmissionSwap}
                        </p>
                        <p>
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            Direct impact:
                          </span>{' '}
                          {routine.directImpactExplanation}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Indoor Air Quality Hacks with Editorial Image */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="grid grid-cols-1 md:grid-cols-12 items-stretch border-b border-slate-200 dark:border-slate-800">
                  <div className="md:col-span-5 relative min-h-[180px] bg-slate-100 dark:bg-slate-800">
                    {!indoorImgFailed ? (
                      <img
                        src={indoorImage}
                        alt="Sunlit winter living room with HEPA purifier and indoor plants"
                        referrerPolicy="no-referrer"
                        onError={() => setIndoorImgFailed(true)}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full bg-gradient-to-br from-slate-200 to-teal-100 dark:from-slate-800 dark:to-teal-950" />
                    )}
                  </div>
                  <div className="md:col-span-7 p-6 flex flex-col justify-between gap-4">
                    <div>
                      <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                        Indoor Air Quality Hacks
                      </h3>
                      <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                        Practical interventions calibrated to your home heating, cooking fuel, and
                        filtration budget.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg self-start">
                      {(['All', 'Free', 'Budget', 'Moderate'] as const).map((tier) => (
                        <button
                          key={tier}
                          type="button"
                          onClick={() => setHackFilter(tier)}
                          className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                            hackFilter === tier
                              ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                          }`}
                        >
                          {tier}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="p-6 divide-y divide-slate-200 dark:divide-slate-800">
                  {filteredHacks.length === 0 && (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      No {hackFilter.toLowerCase()} hacks in today’s plan. Try another cost tier.
                    </p>
                  )}
                  {filteredHacks.map((hack, idx) => (
                    <div key={`${hack.title}-${idx}`} className="py-4 first:pt-0 last:pb-0">
                      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
                        <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                          {hack.title}
                        </h4>
                        <span className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                          {hack.costTier} · {hack.difficulty} · {hack.estimatedPm25Drop}
                        </span>
                      </div>
                      <ol className="list-decimal list-inside text-sm text-slate-700 dark:text-slate-300 space-y-1 mb-2">
                        {hack.steps.map((step, sIdx) => (
                          <li key={sIdx}>{step}</li>
                        ))}
                      </ol>
                      <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          Why it works:
                        </span>{' '}
                        {hack.scienceExplanation}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Sustainable Alternatives & Suggested Community Challenge */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-6">
                <div>
                  <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white mb-1">
                    Sustainable Lifestyle Alternatives
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
                    Long-term swaps showing monthly household CO₂e reduction and street-level impact.
                  </p>
                  <div className="divide-y divide-slate-200 dark:divide-slate-800">
                    {plan.sustainableAlternatives.map((alt, idx) => (
                      <div key={idx} className="py-3.5 first:pt-0 last:pb-0">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <p className="text-sm font-semibold text-slate-900 dark:text-white">
                            {alt.currentHabit} → {alt.sustainableAlternative}
                          </p>
                          <span className="font-mono text-xs font-medium text-[var(--accent-primary)] tabular-nums">
                            -{alt.monthlyCo2SavedKg} kg CO₂e / month
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                          {alt.communityImpact}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="pt-5 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <p className="text-xs font-medium text-[var(--accent-primary)]">
                      AI-Suggested Neighborhood Challenge · +{plan.suggestedChallenge.points} pts ·{' '}
                      {plan.suggestedChallenge.co2SavedKg} kg CO₂e
                    </p>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white mt-0.5">
                      {plan.suggestedChallenge.title}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                      {plan.suggestedChallenge.description}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={addingChallenge || challengeAdded}
                    onClick={handleAddSuggestedChallenge}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                  >
                    {challengeAdded ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                    <span>{challengeAdded ? 'Added to Challenges' : 'Add to My Challenges'}</span>
                  </button>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Live Contextual AI Advisor Chat (Right 5 cols) */}
        <div className="xl:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col h-[680px] sticky top-20">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Private Air Quality Advisor
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Ask follow-up questions grounded in live {user.profile.city} telemetry.
              </p>
            </div>
            {messages.length > 0 && (
              <button
                type="button"
                onClick={handleClearChat}
                className="p-2 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 transition-colors"
                title="Clear private chat history"
                aria-label="Clear private chat history"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>

          <div ref={chatScrollRef} className="flex-1 overflow-y-auto p-5 space-y-4" aria-live="polite">
            {messages.length === 0 ? (
              <div className="space-y-4">
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Conversations are stored only in this browser and are never shared on the community
                  leaderboard. Try a quick prompt below:
                </p>
                <div className="space-y-2">
                  {QUICK_QUESTIONS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => handleSendChat(q)}
                      disabled={chatLoading}
                      className="w-full text-left px-3.5 py-2.5 text-xs text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg hover:border-[var(--accent-primary)] transition-colors"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[90%] rounded-xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                      msg.role === 'user'
                        ? 'bg-[var(--accent-primary)] text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {msg.content}
                  </div>
                  <span className="text-[11px] text-slate-400 font-mono tabular-nums mt-1 px-1">
                    {msg.role === 'user' ? 'You' : 'BreatheWise AI'} ·{' '}
                    {new Date(msg.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
              ))
            )}
            {chatLoading && (
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Analyzing local particulates and household context...
              </div>
            )}
            {offlineChatNotice && !chatLoading && (
              <p className="text-[11px] text-amber-700 dark:text-amber-400">
                Built-in guidance: {offlineChatNotice}{' '}
                <button type="button" onClick={onOpenKeys} className="underline font-semibold">
                  Open API Keys
                </button>
              </p>
            )}
          </div>

          {rememberedNotice && (
            <div className="mx-5 mb-2 p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-300">
              {rememberedNotice}
            </div>
          )}

          {chatError && (
            <div className="mx-5 mb-2 p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
              {chatError}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSendChat();
            }}
            className="p-4 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2"
          >
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder="Ask about indoor filters, masks, routes..."
              maxLength={1200}
              className="flex-1 px-3.5 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[var(--accent-ring)] focus:border-[var(--accent-primary)]"
            />
            <button
              type="submit"
              disabled={chatLoading || chatInput.trim().length < 2}
              className="inline-flex items-center justify-center p-2.5 text-white rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-50 transition-colors"
              aria-label="Send message"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
