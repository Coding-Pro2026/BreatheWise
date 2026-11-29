import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Brain,
  Check,
  CheckCircle2,
  HeartPulse,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { api } from '../lib/api';
import type {
  AirQualityData,
  ChatMessage,
  HealthConditionProfile,
  HealthDayAdvisory,
  HealthMemoryFact,
  PersonalizedHealthAdvice,
  UserAccount,
} from '../types';

interface HealthAdviceViewProps {
  user: UserAccount;
  airQuality: AirQualityData | null;
  onOpenKeys: () => void;
}

const CONDITION_PRESETS = [
  'Asthma',
  'Allergic Rhinitis',
  'Dust / Smog Sensitivity',
  'COPD / Chronic Bronchitis',
  'Sinus / Airway Migraines',
  'Exercise-Induced Bronchospasm',
];

const TRIGGER_PRESETS = [
  'PM2.5 Fine Smoke',
  'PM10 Dust & Road Grit',
  'NO₂ Traffic Exhaust',
  'Ground-Level Ozone',
  'Cold Dry Winter Air',
  'Wood Smoke / Biomass',
];

const MEDICATION_PRESETS = [
  'Rescue Inhaler (Albuterol / Salbutamol)',
  'Daily Controller Inhaler',
  'Non-Drowsy Antihistamine',
  'Saline Nasal Rinse / Spray',
  'Sealed N95 / FFP2 Mask',
  'Lubricating Eye Drops',
];

const HEALTH_CHAT_PROMPTS = [
  'I have asthma triggered by PM2.5 and cold air, and I carry an albuterol rescue inhaler. Which days should I avoid going outside?',
  'I am allergic to traffic exhaust (NO2) and dust. Do I need my antihistamine and mask for tomorrow’s commute?',
  'Remember that my child gets a winter cough when AQI goes above 120. Plan safe outdoor timing for us.',
];

function getVerdictStyle(verdict: HealthDayAdvisory['verdict']): {
  text: string;
  surface: string;
  icon: React.ComponentType<{ className?: string }>;
} {
  if (verdict === 'Safe') {
    return {
      text: 'text-emerald-700 dark:text-emerald-400',
      surface: 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900',
      icon: CheckCircle2,
    };
  }
  if (verdict === 'Caution') {
    return {
      text: 'text-amber-700 dark:text-amber-400',
      surface: 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900',
      icon: AlertTriangle,
    };
  }
  return {
    text: 'text-rose-700 dark:text-rose-400',
    surface: 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-900',
    icon: ShieldAlert,
  };
}

function getTriggerStatusColor(status: 'Low' | 'Elevated' | 'High'): string {
  if (status === 'Low') return 'text-emerald-700 dark:text-emerald-400';
  if (status === 'Elevated') return 'text-amber-700 dark:text-amber-400';
  return 'text-rose-700 dark:text-rose-400';
}

function categoryLabel(cat: HealthMemoryFact['category']): string {
  switch (cat) {
    case 'condition':
      return 'Condition';
    case 'allergy_trigger':
      return 'Allergy / Trigger';
    case 'medication':
      return 'Medication / Gear';
    case 'lifestyle_constraint':
      return 'Routine Constraint';
  }
}

export function HealthAdviceView({ user, airQuality, onOpenKeys }: HealthAdviceViewProps) {
  const [healthProfile, setHealthProfile] = useState<HealthConditionProfile>({
    conditions: [],
    pollutantTriggers: [],
    medications: [],
    additionalNotes: '',
  });
  const [memories, setMemories] = useState<HealthMemoryFact[]>([]);
  const [advice, setAdvice] = useState<PersonalizedHealthAdvice | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileSaved, setProfileSaved] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Manual memory quick add
  const [newMemCategory, setNewMemCategory] = useState<HealthMemoryFact['category']>('allergy_trigger');
  const [newMemFact, setNewMemFact] = useState('');
  const [addingMem, setAddingMem] = useState(false);

  // Custom item inputs
  const [customTrigger, setCustomTrigger] = useState('');
  const [customMed, setCustomMed] = useState('');

  // Shared GenAI Health Memory Chat
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const [rememberedToast, setRememberedToast] = useState<string | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const [offlineChatNotice, setOfflineChatNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([api.getHealthAdvisor(), api.getChatHistory()])
      .then(([hRes, cRes]) => {
        if (!active) return;
        setHealthProfile(hRes.healthProfile);
        setMemories(hRes.memories);
        setAdvice(hRes.advice);
        setMessages(cRes.messages);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to load health advisor.');
      })
      .finally(() => {
        if (active) setLoading(false);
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

  useEffect(() => {
    if (!rememberedToast) return;
    const t = window.setTimeout(() => setRememberedToast(null), 6500);
    return () => window.clearTimeout(t);
  }, [rememberedToast]);

  useEffect(() => {
    if (!profileSaved) return;
    const t = window.setTimeout(() => setProfileSaved(false), 2400);
    return () => window.clearTimeout(t);
  }, [profileSaved]);

  const toggleSelection = (
    field: 'conditions' | 'pollutantTriggers' | 'medications',
    item: string
  ) => {
    setHealthProfile((prev) => {
      const exists = prev[field].includes(item);
      return {
        ...prev,
        [field]: exists ? prev[field].filter((x) => x !== item) : [...prev[field], item],
      };
    });
  };

  const addCustomItem = (
    field: 'pollutantTriggers' | 'medications',
    value: string,
    clearFn: () => void
  ) => {
    const trimmed = value.trim();
    if (!trimmed) return;
    setHealthProfile((prev) => ({
      ...prev,
      [field]: prev[field].includes(trimmed) ? prev[field] : [...prev[field], trimmed],
    }));
    clearFn();
  };

  const handleSaveProfile = async (alsoGenerate = false) => {
    setSavingProfile(true);
    setError(null);
    try {
      const { healthProfile: updated } = await api.updateHealthProfile(healthProfile);
      setHealthProfile(updated);
      setProfileSaved(true);
      if (alsoGenerate) {
        await handleGenerateAdvice();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save health profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleGenerateAdvice = async () => {
    setGenerating(true);
    setError(null);
    try {
      const { advice: fresh } = await api.generateHealthRecommendations();
      setAdvice(fresh);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate health recommendations.');
    } finally {
      setGenerating(false);
    }
  };

  const handleAddManualMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newMemFact.trim().length < 4) return;
    setAddingMem(true);
    setError(null);
    try {
      const res = await api.addHealthMemory({
        category: newMemCategory,
        fact: newMemFact.trim(),
      });
      setMemories(res.memories);
      setNewMemFact('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save health note.');
    } finally {
      setAddingMem(false);
    }
  };

  const handleDeleteMemory = async (id: string) => {
    try {
      await api.deleteHealthMemory(id);
      setMemories((prev) => prev.filter((m) => m.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete health memory.');
    }
  };

  const handleSendHealthChat = async (promptOverride?: string) => {
    const content = (promptOverride ?? chatInput).trim();
    if (!content || chatLoading) return;
    setChatLoading(true);
    setError(null);
    if (!promptOverride) setChatInput('');

    try {
      const res = await api.sendChatMessage(content);
      setMessages((prev) => [...prev, res.userMessage, res.assistantMessage]);
      setOfflineChatNotice(res.engine === 'offline' ? res.fallbackReason || 'Built-in guidance was used.' : null);
      if (res.newlyRemembered && res.newlyRemembered.length > 0) {
        setMemories((prev) => [...res.newlyRemembered, ...prev]);
        setRememberedToast(
          `Remembered ${res.newlyRemembered.length} new health detail(s): ${res.newlyRemembered
            .map((m) => m.fact)
            .join('; ')}`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach AI advisor.');
      if (!promptOverride) setChatInput(content);
    } finally {
      setChatLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium text-[var(--accent-primary)] mb-1">
            <HeartPulse className="w-4 h-4 shrink-0" />
            <span>Private Health Profile · Persistent AI Chat Memory · Forecast Preparedness</span>
          </div>
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            Personalized Health &amp; Forecast Recommendations
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-2xl leading-relaxed">
            Tell BreatheWise about your allergies, asthma, or medications—either below or directly
            in chat. The AI remembers your health needs and maps {user.profile.city}’s weather and
            smog forecast into clear go/stay-indoors and inhaler/gear reminders.
          </p>
        </div>

        <button
          type="button"
          onClick={() => handleSaveProfile(true)}
          disabled={generating || savingProfile}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 self-start lg:self-auto"
        >
          {generating ? (
            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Sparkles className="w-3.5 h-3.5" />
          )}
          <span>
            {generating
              ? 'Generating Health Forecast...'
              : advice
              ? 'Refresh Forecast Advice'
              : 'Generate Personalized Advice'}
          </span>
        </button>
      </div>

      {error && (
        <div className="p-3.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {rememberedToast && (
        <div className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
          <Brain className="w-4 h-4 shrink-0" />
          <span>{rememberedToast}</span>
        </div>
      )}

      {/* Main Split: Recommendations + Health Profile (7 cols) | AI Health Memory & Chat (5 cols) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-7 space-y-6">
          {/* Personalized Day-by-Day Forecast Advice */}
          {loading ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
              <div className="h-5 w-1/2 bg-slate-100 dark:bg-slate-800 rounded animate-pulse" />
              <div className="h-24 bg-slate-100 dark:bg-slate-800 rounded animate-pulse" />
            </div>
          ) : !advice ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center">
              <HeartPulse className="w-8 h-8 text-[var(--accent-primary)] mx-auto mb-3" />
              <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                Get daily go/stay-indoors &amp; inhaler preparedness guidance
              </h3>
              <p className="text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto mt-2 mb-6 leading-relaxed">
                Select your conditions, pollutant triggers, or medications below—or share them in
                the health chat—then generate your multi-day {user.profile.city} forecast advisory.
              </p>
              <button
                type="button"
                onClick={() => handleSaveProfile(true)}
                disabled={generating}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-60 transition-colors"
              >
                <Sparkles className="w-4 h-4" />
                <span>{generating ? 'Analyzing forecast...' : 'Generate My Health Advisory'}</span>
              </button>
            </div>
          ) : (
            <div className="space-y-6">
              {/* Executive Health Outlook & Medication / Gear Checklist */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 mb-2">
                    <span>
                      {advice.city}
                      {airQuality ? ` · Live AQI ${airQuality.current.usAqi} (${airQuality.riskLevel})` : ''}
                    </span>
                    <span className="font-mono tabular-nums">
                      Updated {new Date(advice.generatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                  <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                    {advice.headline}
                  </h3>
                  {advice.engine === 'offline' && (
                    <p className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 rounded-md px-2 py-1">
                      <span>Built-in guidance from live air data. {advice.fallbackReason || ''}</span>
                      <button type="button" onClick={onOpenKeys} className="underline font-semibold">
                        Open API Keys
                      </button>
                    </p>
                  )}
                  <p className="text-sm text-slate-700 dark:text-slate-300 mt-2 leading-relaxed">
                    {advice.overallRiskNote}
                  </p>
                </div>

                <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white mb-2.5">
                    Today’s Medication &amp; Preparedness Reminders
                  </p>
                  <ul className="space-y-2 text-sm text-slate-700 dark:text-slate-300">
                    {advice.medicationReminders.map((rem, idx) => (
                      <li key={idx} className="flex items-start gap-2.5">
                        <Check className="w-4 h-4 text-[var(--accent-primary)] shrink-0 mt-0.5" />
                        <span>{rem}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Personal Trigger Forecast Watch */}
                {advice.triggerExposureBreakdown.length > 0 && (
                  <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
                    <p className="text-xs font-semibold text-slate-900 dark:text-white mb-3">
                      Your Trigger Watch
                    </p>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {advice.triggerExposureBreakdown.map((item, idx) => (
                        <div key={idx} className="py-2.5 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-baseline justify-between gap-1.5">
                          <div>
                            <span className="text-sm font-medium text-slate-900 dark:text-white">
                              {item.trigger}
                            </span>
                            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                              {item.forecastNote}
                            </p>
                          </div>
                          <span
                            className={`text-xs font-semibold whitespace-nowrap shrink-0 ${getTriggerStatusColor(
                              item.status
                            )}`}
                          >
                            {item.status} Risk
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Day-by-Day Go / Caution / Avoid Outdoors Cards */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
                <div>
                  <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                    Day-by-Day Outdoor Go / Stay-Indoors Forecast
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Tailored strictly to your saved conditions, allergies, and remembered chat context.
                  </p>
                </div>

                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {advice.dayByDayForecast.map((day, idx) => {
                    const vStyle = getVerdictStyle(day.verdict);
                    const VerdictIcon = vStyle.icon;
                    return (
                      <div key={`${day.date}-${idx}`} className="py-5 first:pt-2 last:pb-0 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div>
                            <h4 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                              {day.dayLabel}
                              <span className="ml-2 font-mono text-xs font-normal text-slate-500 dark:text-slate-400">
                                {day.date}
                              </span>
                            </h4>
                          </div>
                          <div
                            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md border text-xs font-semibold ${vStyle.surface} ${vStyle.text}`}
                          >
                            <VerdictIcon className="w-3.5 h-3.5 shrink-0" />
                            <span>{day.verdict}</span>
                          </div>
                        </div>

                        <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                          {day.summary}
                        </p>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1 text-xs">
                          <div>
                            <p className="font-semibold text-slate-800 dark:text-slate-200 mb-1">
                              Pack &amp; Carry Checklist
                            </p>
                            <ul className="space-y-1 text-slate-600 dark:text-slate-400">
                              {day.carryChecklist.map((c, cIdx) => (
                                <li key={cIdx}>· {c}</li>
                              ))}
                            </ul>
                          </div>

                          <div className="space-y-1.5 text-slate-600 dark:text-slate-400">
                            <p>
                              <span className="font-semibold text-slate-800 dark:text-slate-200">
                                Highest-risk window:
                              </span>{' '}
                              <span className="font-mono">{day.avoidWindow}</span>
                            </p>
                            {day.triggerAlerts.length > 0 && (
                              <p>
                                <span className="font-semibold text-slate-800 dark:text-slate-200">
                                  Active triggers:
                                </span>{' '}
                                {day.triggerAlerts.join(' · ')}
                              </p>
                            )}
                            <p>
                              <span className="font-semibold text-slate-800 dark:text-slate-200">
                                Indoor alternative:
                              </span>{' '}
                              {day.indoorAlternative}
                            </p>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <p className="text-[11px] text-slate-500 dark:text-slate-400 pt-4 border-t border-slate-200 dark:border-slate-800 leading-relaxed">
                  {advice.clinicalDisclaimer}
                </p>
              </div>
            </div>
          )}

          {/* Personal Health Conditions, Triggers & Medications Selector */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  My Private Health &amp; Allergy Profile
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Stored only in this browser and never shown on leaderboards or share cards.
                </p>
              </div>
              {profileSaved && (
                <span className="text-xs text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1">
                  <Check className="w-3.5 h-3.5" /> Saved
                </span>
              )}
            </div>

            {/* Conditions */}
            <div>
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
                Health Conditions
              </p>
              <div className="flex flex-wrap gap-2">
                {CONDITION_PRESETS.map((item) => {
                  const active = healthProfile.conditions.includes(item);
                  return (
                    <button
                      key={item}
                      type="button"
                      onClick={() => toggleSelection('conditions', item)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors ${
                        active
                          ? 'bg-[var(--accent-primary)] text-white border-[var(--accent-primary)]'
                          : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-slate-400'
                      }`}
                    >
                      {item}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Pollutant / Weather Triggers */}
            <div>
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
                Pollutant &amp; Weather Triggers / Allergies
              </p>
              <div className="flex flex-wrap gap-2 mb-2.5">
                {Array.from(new Set([...TRIGGER_PRESETS, ...healthProfile.pollutantTriggers])).map(
                  (item) => {
                    const active = healthProfile.pollutantTriggers.includes(item);
                    return (
                      <button
                        key={item}
                        type="button"
                        onClick={() => toggleSelection('pollutantTriggers', item)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors ${
                          active
                            ? 'bg-[var(--accent-primary)] text-white border-[var(--accent-primary)]'
                            : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-slate-400'
                        }`}
                      >
                        {item}
                      </button>
                    );
                  }
                )}
              </div>
              <div className="flex items-center gap-2 max-w-sm">
                <input
                  type="text"
                  maxLength={60}
                  value={customTrigger}
                  onChange={(e) => setCustomTrigger(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addCustomItem('pollutantTriggers', customTrigger, () => setCustomTrigger(''));
                    }
                  }}
                  placeholder="Add custom allergen (e.g., Pollen, Mold)..."
                  className="flex-1 px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                />
                <button
                  type="button"
                  onClick={() =>
                    addCustomItem('pollutantTriggers', customTrigger, () => setCustomTrigger(''))
                  }
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Add
                </button>
              </div>
            </div>

            {/* Medications & Inhalers */}
            <div>
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
                Inhalers, Medications &amp; Protective Gear
              </p>
              <div className="flex flex-wrap gap-2 mb-2.5">
                {Array.from(new Set([...MEDICATION_PRESETS, ...healthProfile.medications])).map(
                  (item) => {
                    const active = healthProfile.medications.includes(item);
                    return (
                      <button
                        key={item}
                        type="button"
                        onClick={() => toggleSelection('medications', item)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors ${
                          active
                            ? 'bg-[var(--accent-primary)] text-white border-[var(--accent-primary)]'
                            : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-slate-400'
                        }`}
                      >
                        {item}
                      </button>
                    );
                  }
                )}
              </div>
              <div className="flex items-center gap-2 max-w-sm">
                <input
                  type="text"
                  maxLength={80}
                  value={customMed}
                  onChange={(e) => setCustomMed(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addCustomItem('medications', customMed, () => setCustomMed(''));
                    }
                  }}
                  placeholder="Add inhaler or medication name..."
                  className="flex-1 px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                />
                <button
                  type="button"
                  onClick={() => addCustomItem('medications', customMed, () => setCustomMed(''))}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Add
                </button>
              </div>
            </div>

            {/* Additional Notes */}
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Personal Schedule or Clinician Guidance Notes
              </label>
              <textarea
                rows={2}
                maxLength={600}
                value={healthProfile.additionalNotes}
                onChange={(e) =>
                  setHealthProfile({ ...healthProfile, additionalNotes: e.target.value })
                }
                placeholder="e.g., I commute by foot at 08:15; doctor advised keeping rescue inhaler on hand when PM2.5 > 50."
                className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
            </div>

            <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                disabled={savingProfile}
                onClick={() => handleSaveProfile(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {savingProfile ? 'Saving...' : 'Save Profile'}
              </button>
              <button
                type="button"
                disabled={savingProfile || generating}
                onClick={() => handleSaveProfile(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-60"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Save &amp; Update Forecast Advice</span>
              </button>
            </div>
          </div>
        </div>

        {/* Right Column (5 cols): AI Health Memory Bank + Persistent Memory Chat */}
        <div className="xl:col-span-5 space-y-6">
          {/* AI Health Memory Bank */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <Brain className="w-4 h-4 text-[var(--accent-primary)]" />
                  <span>What BreatheWise Remembers</span>
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Automatically learned when you chat about allergies, inhalers, or symptoms—and
                  applied to every future forecast.
                </p>
              </div>
              <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                {memories.length} saved
              </span>
            </div>

            {memories.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-3 border-y border-slate-100 dark:border-slate-800 leading-relaxed">
                No remembered health facts yet. Mention an allergy, inhaler, or trigger in the chat
                below (or add one manually) and BreatheWise will remember it automatically.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800 max-h-60 overflow-y-auto">
                {memories.map((mem) => (
                  <li key={mem.id} className="py-2.5 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-900 dark:text-slate-100 leading-relaxed">
                        {mem.fact}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {categoryLabel(mem.category)} ·{' '}
                        {mem.source === 'chat' ? 'Learned from AI chat' : 'Added manually'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteMemory(mem.id)}
                      className="p-1 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 shrink-0"
                      aria-label="Forget this health detail"
                      title="Forget this health detail"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {/* Manual Memory Add */}
            <form onSubmit={handleAddManualMemory} className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <select
                  value={newMemCategory}
                  onChange={(e) =>
                    setNewMemCategory(e.target.value as HealthMemoryFact['category'])
                  }
                  className="px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                >
                  <option value="allergy_trigger">Allergy / Trigger</option>
                  <option value="condition">Condition</option>
                  <option value="medication">Inhaler / Med</option>
                  <option value="lifestyle_constraint">Routine</option>
                </select>
                <input
                  type="text"
                  value={newMemFact}
                  onChange={(e) => setNewMemFact(e.target.value)}
                  maxLength={180}
                  placeholder="Add a detail to remember..."
                  className="flex-1 px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                />
                <button
                  type="submit"
                  disabled={addingMem || newMemFact.trim().length < 4}
                  className="inline-flex items-center justify-center p-1.5 text-white rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
                  aria-label="Save memory"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
            </form>
          </div>

          {/* Health-Memory GenAI Chat */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col h-[500px]">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Chat With Your Health Advisor
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Share allergies or inhaler needs here—saved automatically to memory.
                </p>
              </div>
              <ShieldCheck className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
            </div>

            <div ref={chatScrollRef} className="flex-1 overflow-y-auto p-4 space-y-3.5" aria-live="polite">
              {messages.length === 0 ? (
                <div className="space-y-3">
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    Try telling BreatheWise about your triggers or medications so it remembers them
                    on future high-smog days:
                  </p>
                  <div className="space-y-2">
                    {HEALTH_CHAT_PROMPTS.map((q) => (
                      <button
                        key={q}
                        type="button"
                        disabled={chatLoading}
                        onClick={() => handleSendHealthChat(q)}
                        className="w-full text-left px-3 py-2 text-xs text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg hover:border-[var(--accent-primary)] transition-colors leading-relaxed"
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
                      className={`max-w-[92%] rounded-xl px-3.5 py-2.5 text-xs sm:text-sm leading-relaxed whitespace-pre-wrap ${
                        msg.role === 'user'
                          ? 'bg-[var(--accent-primary)] text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {msg.content}
                    </div>
                  </div>
                ))
              )}
              {chatLoading && (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Checking forecast &amp; updating your private health memory...
                </p>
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

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSendHealthChat();
              }}
              className="p-3.5 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2"
            >
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                maxLength={1200}
                placeholder="e.g., I'm allergic to dust & need my inhaler on high PM2.5 days..."
                className="flex-1 px-3 py-2 text-xs sm:text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[var(--accent-ring)] focus:border-[var(--accent-primary)]"
              />
              <button
                type="submit"
                disabled={chatLoading || chatInput.trim().length < 2}
                className="inline-flex items-center justify-center p-2 text-white rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
                aria-label="Send message to health advisor"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
