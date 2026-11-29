import type React from 'react';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { lazyWithReload } from './lib/lazyWithReload';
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
import { errorMessage } from './lib/errors';
import { getSettings, reloadSettings, SETTINGS_KEY, subscribeSettings } from './lib/storage';
import { cn } from './lib/cn';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Onboarding } from './components/Onboarding';
import { Button } from './components/ui/button';
import { ConfirmProvider, useConfirm } from './components/ui/dialog';
import { Skeleton } from './components/ui/skeleton';
import { ToastProvider, useToast } from './components/ui/toast';
import type { AirQualityData, CitySearchResult, UserAccount } from './types';

// Workspace views are code-split so the first screen loads without the charting libraries
const OverviewView = lazyWithReload(() => import('./components/OverviewView').then((m) => ({ default: m.OverviewView })));
const AirTrendsView = lazyWithReload(() => import('./components/AirTrendsView').then((m) => ({ default: m.AirTrendsView })));
const HealthAdviceView = lazyWithReload(() => import('./components/HealthAdviceView').then((m) => ({ default: m.HealthAdviceView })));
const AssistantView = lazyWithReload(() => import('./components/AssistantView').then((m) => ({ default: m.AssistantView })));
const CommunityView = lazyWithReload(() => import('./components/CommunityView').then((m) => ({ default: m.CommunityView })));
const FitnessView = lazyWithReload(() => import('./components/FitnessView').then((m) => ({ default: m.FitnessView })));
const SocialShareView = lazyWithReload(() => import('./components/SocialShareView').then((m) => ({ default: m.SocialShareView })));
const PrivacySettingsView = lazyWithReload(() => import('./components/PrivacySettingsView').then((m) => ({ default: m.PrivacySettingsView })));
const ApiKeysView = lazyWithReload(() => import('./components/ApiKeysView').then((m) => ({ default: m.ApiKeysView })));

export type TabKey = 'overview' | 'trends' | 'health' | 'assistant' | 'community' | 'fitness' | 'social' | 'keys' | 'settings';

interface NavItem {
  id: TabKey;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_GROUPS: Array<{ label: string; items: NavItem[] }> = [
  {
    label: 'Air',
    items: [
      { id: 'overview', label: 'Overview', icon: LayoutDashboard },
      { id: 'trends', label: 'Trends', icon: TrendingUp },
    ],
  },
  {
    label: 'Health & AI',
    items: [
      { id: 'health', label: 'Health Advisor', icon: HeartPulse },
      { id: 'assistant', label: 'Action Planner', icon: Sparkles },
    ],
  },
  {
    label: 'Community',
    items: [
      { id: 'community', label: 'Challenges', icon: Trophy },
      { id: 'fitness', label: 'Workouts', icon: Activity },
      { id: 'social', label: 'Share Progress', icon: Share2 },
    ],
  },
  {
    label: 'Settings',
    items: [
      { id: 'keys', label: 'API Keys', icon: KeyRound },
      { id: 'settings', label: 'Privacy & Display', icon: ShieldCheck },
    ],
  },
];

const ALL_ITEMS = NAV_GROUPS.flatMap((g) => g.items);

function ViewFallback() {
  return (
    <div className="space-y-6" role="status" aria-busy="true" aria-label="Loading screen">
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-40 w-full rounded-2xl" />
      <Skeleton className="h-64 w-full rounded-2xl" />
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
  const toast = useToast();
  const confirm = useConfirm();
  const [booting, setBooting] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);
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
  const mainRef = useRef<HTMLElement | null>(null);

  const activeTheme = user ? user.preferences.theme : guestTheme;
  const activeAccent = user ? user.preferences.accent : 'teal';
  const reducedMotion = user ? user.preferences.reducedMotion : false;

  const loadProfile = useCallback(async () => {
    setBootError(null);
    try {
      setUser(await api.getProfile());
    } catch (err) {
      setBootError(errorMessage(err, 'Could not read your saved data.'));
    } finally {
      setBooting(false);
    }
  }, []);

  useEffect(() => {
    loadProfile();
  }, [loadProfile]);

  useEffect(() => subscribeSettings((s) => setAiKeySet(Boolean(s.geminiApiKey))), []);

  // Last line of defence: surface async failures that a handler forgot to catch
  useEffect(() => {
    const onRejection = (e: PromiseRejectionEvent) => {
      console.error('Unhandled promise rejection:', e.reason);
      toast.error(errorMessage(e.reason, 'Something went wrong. Please try again.'));
    };
    window.addEventListener('unhandledrejection', onRejection);
    return () => window.removeEventListener('unhandledrejection', onRejection);
  }, [toast]);

  // Keep multiple open tabs consistent: reload when another tab changes data or keys
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === SETTINGS_KEY) {
        reloadSettings();
      } else if (e.key === DATA_KEY || e.key === null) {
        api
          .getProfile()
          .then((next) => {
            setUser(next);
            if (!next) {
              setAirQuality(null);
              setNotice('BreatheWise data was cleared in another tab.');
            }
            setExternalChangeSignal((n) => n + 1);
          })
          .catch(() => undefined);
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
      if (requestId === aqRequestId.current) setAqError(errorMessage(err, 'Unable to fetch live air quality.'));
    } finally {
      if (requestId === aqRequestId.current) setAqLoading(false);
    }
  }, []);

  // The profile's location as plain values, so effects below depend on exactly what they use
  const lat = user?.profile.latitude;
  const lon = user?.profile.longitude;
  const city = user?.profile.city;
  const locationKey = user ? `${city}|${lat},${lon}` : '';

  // Self-healing: whenever there is a profile but no air data for its city (first load, backup
  // restore, another tab...), fetch it. Stops on error until the user retries.
  const needsAirQuality = Boolean(user) && (!airQuality || airQuality.city !== city) && !aqLoading && !aqError;
  useEffect(() => {
    if (!needsAirQuality || lat === undefined || lon === undefined || city === undefined) return;
    loadAirQuality(lat, lon, city);
  }, [needsAirQuality, lat, lon, city, loadAirQuality]);

  // When the location changes (including same-named cities with different coordinates), drop the
  // previous location's error and fetch fresh data. Concurrent identical requests are coalesced.
  const lastLocation = useRef(locationKey);
  useEffect(() => {
    if (locationKey === lastLocation.current) return;
    lastLocation.current = locationKey;
    setAqError(null);
    if (lat !== undefined && lon !== undefined && city !== undefined) loadAirQuality(lat, lon, city);
  }, [locationKey, lat, lon, city, loadAirQuality]);

  const refreshAirQuality = useCallback(() => {
    if (lat !== undefined && lon !== undefined && city !== undefined) loadAirQuality(lat, lon, city, true);
  }, [lat, lon, city, loadAirQuality]);

  // Re-rank when anything that affects the leaderboard changes
  const rankKey = user ? `${user.id}|${user.points}|${user.privacy.leaderboardOptIn}|${user.privacy.anonymousMode}` : null;
  useEffect(() => {
    if (!rankKey) return;
    let active = true;
    api
      .getLeaderboard('global')
      .then((res) => {
        if (active) setCurrentRank(res.currentUserRank);
      })
      .catch(() => {
        if (active) setCurrentRank(null);
      });
    return () => {
      active = false;
    };
  }, [rankKey]);

  const navigate = useCallback((tab: TabKey) => {
    setActiveTab(tab);
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0 });
  }, []);

  const handleReady = useCallback((account: UserAccount) => {
    setNotice(null);
    setAirQuality(null);
    setAqError(null);
    setUser(account);
    setActiveTab('overview');
  }, []);

  const handleDataErased = useCallback((keysRemoved: boolean) => {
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
  }, []);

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
    } catch (err) {
      toast.warning(errorMessage(err, 'Theme changed for this session but could not be saved.'));
    }
  };

  const handleSelectCity = async (city: CitySearchResult) => {
    if (!user) return;
    // The neighborhood belonged to the previous city, so replace it with the new city's region
    const { user: updated } = await api.updateProfile({
      profile: {
        city: city.name,
        latitude: city.latitude,
        longitude: city.longitude,
        neighborhood: (city.admin1 && city.admin1 !== city.name ? city.admin1 : 'City Center').slice(0, 80),
      },
    });
    setUser(updated);
    toast.success(`Location set to ${city.name}.`);
  };

  const startOwnProfile = async () => {
    const ok = await confirm({
      title: 'Start your own profile?',
      description: 'This clears the sample data so you can set up your own private profile. Saved API keys are kept.',
      confirmLabel: 'Clear sample data',
    });
    if (!ok) return;
    try {
      await api.deleteAllData();
      handleDataErased(false);
      setNotice(null);
    } catch (err) {
      toast.error(errorMessage(err, 'Could not clear the sample data.'));
    }
  };

  if (booting) {
    return <div className="min-h-screen bg-slate-50 dark:bg-slate-950" role="status" aria-busy="true" aria-label="Loading BreatheWise" />;
  }

  if (bootError) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6 dark:bg-slate-950">
        <div role="alert" className="max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-slate-900">
          <h1 className="font-display text-lg font-semibold text-slate-900 dark:text-white">Couldn’t open BreatheWise</h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">{bootError}</p>
          <Button variant="primary" className="mt-6" onClick={loadProfile}>
            Try again
          </Button>
        </div>
      </div>
    );
  }

  if (!user) {
    return <Onboarding theme={guestTheme} notice={notice} onToggleTheme={handleToggleTheme} onReady={handleReady} />;
  }

  const currentItem = ALL_ITEMS.find((item) => item.id === activeTab) || ALL_ITEMS[0];
  const openKeys = () => navigate('keys');

  const navList = (
    <nav className="flex-1 overflow-y-auto px-3 py-4" aria-label="Main">
      {NAV_GROUPS.map((group) => (
        <div key={group.label} className="mb-5 last:mb-0">
          <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500 dark:text-slate-400">{group.label}</p>
          <ul className="space-y-0.5">
            {group.items.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => navigate(item.id)}
                    className={cn(
                      'flex h-9 w-full items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors duration-150',
                      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]',
                      active
                        ? 'bg-[var(--accent-soft)] text-[var(--accent-strong)]'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/70 dark:hover:text-white'
                    )}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="truncate">{item.label}</span>
                    {item.id === 'keys' && (
                      // Decorative status dot; the state is also stated in text in the sidebar footer
                      <span
                        aria-hidden="true"
                        title={aiKeySet ? 'Gemini key active' : 'No Gemini key'}
                        className={cn('ml-auto h-2 w-2 shrink-0 rounded-full', aiKeySet ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-600')}
                      />
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );

  const profileFooter = (
    <div className="border-t border-slate-200 p-4 dark:border-slate-800">
      <p className="truncate text-[13px] font-semibold text-slate-900 dark:text-white">{user.displayName}</p>
      <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
        {user.profile.city} · {user.points.toLocaleString()} pts
      </p>
      <button
        type="button"
        onClick={openKeys}
        className="mt-1 rounded text-xs text-slate-500 hover:text-[var(--accent-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] dark:text-slate-400"
      >
        AI: {aiKeySet ? 'your Gemini key' : 'built-in (add a key)'}
      </button>
    </div>
  );

  const brand = (
    <div className="flex items-center gap-2.5">
      <Wind className="h-5 w-5 shrink-0 text-[var(--accent-primary)]" aria-hidden="true" />
      <span className="font-display text-[17px] font-bold tracking-[-0.02em] text-slate-900 dark:text-white">BreatheWise</span>
    </div>
  );

  const viewProps = { user, airQuality };

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Native fragment link: <main tabIndex={-1}> receives focus without any script */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[80] focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:shadow-lg dark:focus:bg-slate-900"
      >
        Skip to content
      </a>

      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-slate-200 bg-white lg:flex dark:border-slate-800 dark:bg-slate-900">
        <div className="flex h-16 items-center border-b border-slate-200 px-6 dark:border-slate-800">{brand}</div>
        {navList}
        {profileFooter}
      </aside>

      {/* Mobile drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation menu">
          <div className="fixed inset-0 bg-slate-950/50" aria-hidden="true" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative z-10 flex h-full w-72 max-w-[85vw] flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="flex h-16 items-center justify-between border-b border-slate-200 px-5 dark:border-slate-800">
              {brand}
              <Button ref={drawerCloseRef} variant="ghost" size="sm" className="w-8 px-0" onClick={() => setMobileMenuOpen(false)} aria-label="Close navigation">
                <X className="h-5 w-5" aria-hidden="true" />
              </Button>
            </div>
            {navList}
            {profileFooter}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-slate-200 bg-white/90 px-4 backdrop-blur sm:px-8 dark:border-slate-800 dark:bg-slate-900/90">
          <div className="flex min-w-0 items-center gap-2">
            <Button variant="ghost" size="sm" className="-ml-2 w-9 px-0 lg:hidden" onClick={() => setMobileMenuOpen(true)} aria-label="Open navigation">
              <Menu className="h-5 w-5" aria-hidden="true" />
            </Button>
            <h1 className="truncate font-display text-[15px] font-semibold text-slate-900 dark:text-white">{currentItem.label}</h1>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button variant="ghost" size="sm" className="w-9 px-0" onClick={handleToggleTheme} aria-label={activeTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}>
              {activeTheme === 'dark' ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
            </Button>
            <Button variant="primary" size="sm" onClick={() => navigate('assistant')}>
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              Ask AI
            </Button>
          </div>
        </header>

        <main ref={mainRef} id="main-content" tabIndex={-1} className="mx-auto w-full max-w-[1280px] flex-1 px-4 py-6 focus:outline-none sm:px-8 sm:py-8">
          {user.isDemo && (
            <div className="mb-6 flex flex-col gap-3 rounded-xl border border-[var(--accent-primary)]/25 bg-[var(--accent-soft)] px-4 py-3 text-[13px] text-[var(--accent-strong)] sm:flex-row sm:items-center sm:justify-between">
              <span>You’re exploring sample data. Your own profile starts fresh and stays private on this device.</span>
              <Button size="sm" onClick={startOwnProfile}>
                Start my own profile
              </Button>
            </div>
          )}
          <AnimatePresence mode="wait">
            <motion.div
              key={`${activeTab}-${externalChangeSignal}`}
              initial={reducedMotion ? false : { opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reducedMotion ? undefined : { opacity: 0 }}
              transition={{ duration: 0.14 }}
            >
              <ErrorBoundary variant="view" resetKey={activeTab}>
                <Suspense fallback={<ViewFallback />}>
                  {activeTab === 'overview' && (
                    <OverviewView
                      {...viewProps}
                      aqLoading={aqLoading}
                      aqError={aqError}
                      currentRank={currentRank}
                      onRefreshAq={refreshAirQuality}
                      onSelectCity={handleSelectCity}
                      onNavigate={navigate}
                    />
                  )}
                  {activeTab === 'trends' && <AirTrendsView {...viewProps} aqLoading={aqLoading} aqError={aqError} onRefreshAq={refreshAirQuality} />}
                  {activeTab === 'health' && <HealthAdviceView {...viewProps} onOpenKeys={openKeys} />}
                  {activeTab === 'assistant' && (
                    <AssistantView
                      {...viewProps}
                      onUserUpdated={setUser}
                      onChallengeAdded={() => setChallengeRefreshSignal((n) => n + 1)}
                      onOpenKeys={openKeys}
                    />
                  )}
                  {activeTab === 'community' && (
                    <CommunityView user={user} onUserUpdated={setUser} onRankChanged={setCurrentRank} refreshSignal={challengeRefreshSignal} />
                  )}
                  {activeTab === 'fitness' && <FitnessView {...viewProps} />}
                  {activeTab === 'social' && <SocialShareView {...viewProps} currentRank={currentRank} />}
                  {activeTab === 'keys' && <ApiKeysView />}
                  {activeTab === 'settings' && (
                    <PrivacySettingsView user={user} onUserUpdated={setUser} onDataErased={handleDataErased} onRestored={handleReady} />
                  )}
                </Suspense>
              </ErrorBoundary>
            </motion.div>
          </AnimatePresence>
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary variant="page">
      <ToastProvider>
        <ConfirmProvider>
          <AppShell />
        </ConfirmProvider>
      </ToastProvider>
    </ErrorBoundary>
  );
}
