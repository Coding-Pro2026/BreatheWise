import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  HeartPulse,
  KeyRound,
  LayoutDashboard,
  Menu,
  Moon,
  Share2,
  ShieldCheck,
  Sparkles,
  Sun,
  TrendingUp,
  Trophy,
  Wind,
  X,
} from 'lucide-react';
import { api, DATA_KEY } from './lib/api';
import { getSettings, reloadSettings, SETTINGS_KEY, subscribeSettings } from './lib/storage';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Onboarding } from './components/Onboarding';
import type { AirQualityData, CitySearchResult, UserAccount } from './types';

// Workspace views are code-split so the first screen loads without the charting libraries
const OverviewView = lazy(() => import('./components/OverviewView').then((m) => ({ default: m.OverviewView })));
const AirTrendsView = lazy(() => import('./components/AirTrendsView').then((m) => ({ default: m.AirTrendsView })));
const HealthAdviceView = lazy(() => import('./components/HealthAdviceView').then((m) => ({ default: m.HealthAdviceView })));
const AssistantView = lazy(() => import('./components/AssistantView').then((m) => ({ default: m.AssistantView })));
const CommunityView = lazy(() => import('./components/CommunityView').then((m) => ({ default: m.CommunityView })));
const FitnessView = lazy(() => import('./components/FitnessView').then((m) => ({ default: m.FitnessView })));
const SocialShareView = lazy(() => import('./components/SocialShareView').then((m) => ({ default: m.SocialShareView })));
const PrivacySettingsView = lazy(() =>
  import('./components/PrivacySettingsView').then((m) => ({ default: m.PrivacySettingsView }))
);
const ApiKeysView = lazy(() => import('./components/ApiKeysView').then((m) => ({ default: m.ApiKeysView })));

type TabKey = 'overview' | 'trends' | 'health' | 'assistant' | 'community' | 'fitness' | 'social' | 'keys' | 'settings';

const NAV_ITEMS: Array<{
  id: TabKey;
  label: string;
  breadcrumb: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'overview', label: 'Air Overview', breadcrumb: 'Air Overview', icon: LayoutDashboard },
  { id: 'trends', label: 'Air Trends', breadcrumb: 'Air Trends Visualizer', icon: TrendingUp },
  { id: 'health', label: 'Health Advisor', breadcrumb: 'Personalized Health Advice', icon: HeartPulse },
  { id: 'assistant', label: 'AI Assistant', breadcrumb: 'GenAI Action Planner', icon: Sparkles },
  { id: 'community', label: 'Challenges & Board', breadcrumb: 'Community Leaderboard', icon: Trophy },
  { id: 'fitness', label: 'Fitness Log', breadcrumb: 'Fitness & Exertion', icon: Activity },
  { id: 'social', label: 'Share Progress', breadcrumb: 'Social Impact Studio', icon: Share2 },
  { id: 'keys', label: 'API Keys', breadcrumb: 'API Keys & Data Sources', icon: KeyRound },
  { id: 'settings', label: 'Privacy & Theme', breadcrumb: 'Privacy & Customization', icon: ShieldCheck },
];

function ViewFallback() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading view">
      <div className="h-28 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse" />
      <div className="h-64 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse" />
    </div>
  );
}

function prefersDark(): boolean {
  try {
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  } catch {
    return false;
  }
}

function AppShell() {
  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState<UserAccount | null>(null);
  const [guestTheme, setGuestTheme] = useState<'light' | 'dark'>(prefersDark() ? 'dark' : 'light');
  const [activeTab, setActiveTab] = useState<TabKey>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [aiKeySet, setAiKeySet] = useState(Boolean(getSettings().geminiApiKey));

  const [airQuality, setAirQuality] = useState<AirQualityData | null>(null);
  const [aqLoading, setAqLoading] = useState(false);
  const [aqError, setAqError] = useState<string | null>(null);
  const [currentRank, setCurrentRank] = useState<number | null>(null);
  const [challengeRefreshSignal, setChallengeRefreshSignal] = useState(0);
  const [externalChangeSignal, setExternalChangeSignal] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const aqRequestId = useRef(0);
  const drawerCloseRef = useRef<HTMLButtonElement | null>(null);

  const activeTheme = user ? user.preferences.theme : guestTheme;
  const activeAccent = user ? user.preferences.accent : 'teal';
  const reducedMotion = user ? user.preferences.reducedMotion : false;

  // Load the profile saved in this browser
  useEffect(() => {
    api
      .getProfile()
      .then(setUser)
      .catch(() => setUser(null))
      .finally(() => setBooting(false));
  }, []);

  useEffect(() => subscribeSettings((s) => setAiKeySet(Boolean(s.geminiApiKey))), []);

  // Keep multiple open tabs consistent: reload when another tab changes data or keys
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === SETTINGS_KEY) {
        reloadSettings();
      } else if (e.key === DATA_KEY || e.key === null) {
        api.getProfile().then((next) => {
          setUser(next);
          if (!next) {
            setAirQuality(null);
            setNotice('BreatheWise data was cleared in another tab.');
          }
          setExternalChangeSignal((n) => n + 1);
        });
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  // Keep <html> dark class, accent palette, and reduced-motion synchronized
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', activeTheme === 'dark');
    root.style.colorScheme = activeTheme;
    root.setAttribute('data-accent', activeAccent);
    root.setAttribute('data-reduced-motion', String(reducedMotion));
  }, [activeTheme, activeAccent, reducedMotion]);

  // Mobile drawer: move focus inside when opened and close on Escape from anywhere
  useEffect(() => {
    if (!mobileMenuOpen) return;
    drawerCloseRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileMenuOpen]);

  const loadAirQuality = useCallback(async (lat: number, lon: number, city: string, force = false) => {
    // Ignore responses from superseded requests (e.g. rapid city switching)
    const requestId = ++aqRequestId.current;
    setAqLoading(true);
    setAqError(null);
    try {
      const { airQuality: data } = await api.getAirQuality(lat, lon, city, '', { force });
      if (requestId === aqRequestId.current) setAirQuality(data);
    } catch (err) {
      if (requestId === aqRequestId.current) {
        setAqError(err instanceof Error ? err.message : 'Unable to fetch live air quality.');
      }
    } finally {
      if (requestId === aqRequestId.current) setAqLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    loadAirQuality(user.profile.latitude, user.profile.longitude, user.profile.city);
  }, [user?.id, user?.profile.latitude, user?.profile.longitude, user?.profile.city, loadAirQuality]);

  useEffect(() => {
    if (!user) return;
    api
      .getLeaderboard('global')
      .then((res) => setCurrentRank(res.currentUserRank))
      .catch(() => setCurrentRank(null));
  }, [user?.id, user?.points, user?.privacy.leaderboardOptIn]);

  const handleReady = useCallback((account: UserAccount) => {
    setNotice(null);
    setAirQuality(null);
    setAqError(null);
    setUser(account);
    setActiveTab('overview');
  }, []);

  const handleDataErased = (keysRemoved: boolean) => {
    setUser(null);
    setAirQuality(null);
    setAqError(null);
    setCurrentRank(null);
    setMobileMenuOpen(false);
    setNotice(
      keysRemoved
        ? 'All BreatheWise data and saved API keys were erased from this browser.'
        : 'Your BreatheWise data was erased from this browser. Saved API keys were kept.'
    );
  };

  const handleToggleTheme = async () => {
    if (!user) {
      setGuestTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
      return;
    }
    const nextTheme = user.preferences.theme === 'dark' ? 'light' : 'dark';
    setUser((prev) => (prev ? { ...prev, preferences: { ...prev.preferences, theme: nextTheme } } : prev));
    try {
      const { user: updated } = await api.updateProfile({ preferences: { theme: nextTheme } });
      setUser(updated);
    } catch {
      // Keep the optimistic theme for this session
    }
  };

  const handleSelectCity = async (city: CitySearchResult) => {
    if (!user) return;
    const { user: updated } = await api.updateProfile({
      profile: { city: city.name, latitude: city.latitude, longitude: city.longitude },
    });
    setUser(updated);
  };

  if (booting) {
    return <div className="min-h-screen bg-slate-50 dark:bg-slate-950" aria-busy="true" />;
  }

  if (!user) {
    return <Onboarding theme={guestTheme} notice={notice} onToggleTheme={handleToggleTheme} onReady={handleReady} />;
  }

  const currentNav = NAV_ITEMS.find((item) => item.id === activeTab) || NAV_ITEMS[0];

  const navButtons = (onPick?: () => void) =>
    NAV_ITEMS.map((item) => {
      const Icon = item.icon;
      const active = activeTab === item.id;
      return (
        <button
          key={item.id}
          type="button"
          aria-current={active ? 'page' : undefined}
          onClick={() => {
            setActiveTab(item.id);
            onPick?.();
          }}
          className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
            active
              ? 'bg-[var(--accent-soft)] text-[var(--accent-strong)]'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/60'
          }`}
        >
          <Icon className="w-4 h-4 shrink-0" />
          <span className="truncate">{item.label}</span>
          {item.id === 'keys' && (
            <span
              className={`ml-auto w-2 h-2 rounded-full shrink-0 ${aiKeySet ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-600'}`}
              title={aiKeySet ? 'Gemini key active' : 'No Gemini key (built-in guidance)'}
            />
          )}
        </button>
      );
    });

  const profileFooter = (
    <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
      <div className="px-2">
        <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">{user.displayName}</p>
        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
          {user.profile.city} · {user.points.toLocaleString()} pts
        </p>
      </div>
      <button
        type="button"
        onClick={() => {
          setActiveTab('keys');
          setMobileMenuOpen(false);
        }}
        className="w-full text-left px-2 text-[11px] text-slate-500 dark:text-slate-400 hover:text-[var(--accent-primary)]"
      >
        AI: {aiKeySet ? 'Your Gemini key' : 'Built-in guidance (add a key)'}
      </button>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-64 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 sticky top-0 h-screen">
        <div className="h-16 px-6 flex items-center gap-2.5 border-b border-slate-200 dark:border-slate-800">
          <Wind className="w-5 h-5 text-[var(--accent-primary)] shrink-0" />
          <span className="font-display font-bold text-lg tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
            BreatheWise
          </span>
        </div>
        <nav className="flex-1 p-4 space-y-1 overflow-y-auto" aria-label="Workspace navigation">
          {navButtons()}
        </nav>
        {profileFooter}
      </aside>

      {/* Mobile Drawer Navigation */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex" role="dialog" aria-modal="true" aria-label="Navigation menu">
          <div className="fixed inset-0 bg-slate-950/50" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative z-10 w-64 max-w-[80vw] bg-white dark:bg-slate-900 h-full flex flex-col border-r border-slate-200 dark:border-slate-800">
            <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Wind className="w-5 h-5 text-[var(--accent-primary)]" />
                <span className="font-display font-bold text-base text-slate-900 dark:text-white">BreatheWise</span>
              </div>
              <button
                ref={drawerCloseRef}
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 text-slate-500"
                aria-label="Close navigation"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-4 space-y-1 overflow-y-auto" aria-label="Workspace navigation">
              {navButtons(() => setMobileMenuOpen(false))}
            </nav>
            {profileFooter}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 sticky top-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200 dark:border-slate-800 px-4 sm:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm truncate">
              <span className="text-slate-400 dark:text-slate-500 hidden sm:inline whitespace-nowrap">BreatheWise</span>
              <span className="text-slate-300 dark:text-slate-700 hidden sm:inline">/</span>
              <h1 className="font-display font-semibold text-slate-900 dark:text-white truncate">{currentNav.breadcrumb}</h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleToggleTheme}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              aria-label="Toggle dark and light mode"
            >
              {activeTheme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{activeTheme === 'dark' ? 'Light' : 'Dark'}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('assistant')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] transition-colors whitespace-nowrap shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Ask AI</span>
            </button>
          </div>
        </header>

        <main className="flex-1 w-full max-w-[1280px] mx-auto px-4 sm:px-8 py-6">
          {user.isDemo && (
            <div className="mb-5 p-3 rounded-lg bg-[var(--accent-soft)] text-xs text-[var(--accent-strong)] flex flex-wrap items-center justify-between gap-2">
              <span>You are exploring sample data. Start your own private profile any time from Privacy &amp; Theme.</span>
              <button type="button" onClick={() => setActiveTab('settings')} className="font-semibold underline">
                Start my own profile
              </button>
            </div>
          )}
          <AnimatePresence mode="wait">
            <motion.div
              key={`${activeTab}-${externalChangeSignal}`}
              initial={reducedMotion ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reducedMotion ? undefined : { opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
            >
              <Suspense fallback={<ViewFallback />}>
                {activeTab === 'overview' && (
                  <OverviewView
                    user={user}
                    airQuality={airQuality}
                    aqLoading={aqLoading}
                    aqError={aqError}
                    currentRank={currentRank}
                    onRefreshAq={() => loadAirQuality(user.profile.latitude, user.profile.longitude, user.profile.city, true)}
                    onSelectCity={handleSelectCity}
                    onNavigate={(tab) => setActiveTab(tab)}
                  />
                )}
                {activeTab === 'trends' && (
                  <AirTrendsView
                    user={user}
                    airQuality={airQuality}
                    aqLoading={aqLoading}
                    aqError={aqError}
                    onRefreshAq={() => loadAirQuality(user.profile.latitude, user.profile.longitude, user.profile.city, true)}
                  />
                )}
                {activeTab === 'health' && (
                  <HealthAdviceView user={user} airQuality={airQuality} onOpenKeys={() => setActiveTab('keys')} />
                )}
                {activeTab === 'assistant' && (
                  <AssistantView
                    user={user}
                    airQuality={airQuality}
                    onUserUpdated={setUser}
                    onChallengeAdded={() => setChallengeRefreshSignal((n) => n + 1)}
                    onOpenKeys={() => setActiveTab('keys')}
                  />
                )}
                {activeTab === 'community' && (
                  <CommunityView
                    user={user}
                    onUserUpdated={setUser}
                    onRankChanged={setCurrentRank}
                    refreshSignal={challengeRefreshSignal}
                  />
                )}
                {activeTab === 'fitness' && <FitnessView user={user} airQuality={airQuality} />}
                {activeTab === 'social' && <SocialShareView user={user} airQuality={airQuality} currentRank={currentRank} />}
                {activeTab === 'keys' && <ApiKeysView />}
                {activeTab === 'settings' && (
                  <PrivacySettingsView user={user} onUserUpdated={setUser} onDataErased={handleDataErased} onRestored={handleReady} />
                )}
              </Suspense>
            </motion.div>
          </AnimatePresence>
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppShell />
    </ErrorBoundary>
  );
}
