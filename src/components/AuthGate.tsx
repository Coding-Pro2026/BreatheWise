import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  ArrowRight,
  Check,
  Copy,
  Eye,
  EyeOff,
  Lock,
  Moon,
  ShieldCheck,
  Sun,
  UserCheck,
  Wind,
} from 'lucide-react';
import { api, ApiError, isTrustedWindowMessage, setAuthToken } from '../lib/api';
import type { AuthConfigStatus, UserAccount } from '../types';

interface AuthGateProps {
  theme: 'light' | 'dark';
  notice?: string | null;
  onToggleTheme: () => void;
  onAuthenticated: (token: string, user: UserAccount) => void;
}

export function AuthGate({ theme, notice, onToggleTheme, onAuthenticated }: AuthGateProps) {
  const [mode, setMode] = useState<'signin' | 'register'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [city, setCity] = useState('New Delhi');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState<'demo' | 'form' | 'google' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [config, setConfig] = useState<AuthConfigStatus | null>(null);
  const [showGoogleGuide, setShowGoogleGuide] = useState(false);
  const [copiedCallback, setCopiedCallback] = useState(false);
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const popupRef = useRef<Window | null>(null);
  const popupWatchRef = useRef<number | null>(null);

  const stopPopupWatch = () => {
    if (popupWatchRef.current !== null) {
      window.clearInterval(popupWatchRef.current);
      popupWatchRef.current = null;
    }
  };

  useEffect(() => stopPopupWatch, []);

  useEffect(() => {
    api
      .getAuthConfig()
      .then(setConfig)
      .catch(() => {
        // Non-blocking
      });
  }, []);

  useEffect(() => {
    const handleMessage = async (event: MessageEvent) => {
      // Only our own OAuth popup (same origin) may deliver sign-in results
      if (!isTrustedWindowMessage(event)) return;
      if (popupRef.current && event.source && event.source !== popupRef.current) return;

      if (event.data?.type === 'GOOGLE_OAUTH_SUCCESS' && typeof event.data.exchangeCode === 'string') {
        stopPopupWatch();
        popupRef.current = null;
        setLoading('google');
        setError(null);
        try {
          const { token } = await api.exchangeOAuthCode(event.data.exchangeCode);
          setAuthToken(token);
          const { user } = await api.getMe();
          onAuthenticated(token, user);
        } catch (err) {
          setAuthToken(null);
          setError(err instanceof Error ? err.message : 'Unable to finalize Google Sign-In.');
        } finally {
          setLoading(null);
        }
      } else if (event.data?.type === 'GOOGLE_OAUTH_ERROR') {
        stopPopupWatch();
        popupRef.current = null;
        setLoading(null);
        setError(
          typeof event.data.error === 'string' ? event.data.error : 'Google Sign-In was cancelled or failed.'
        );
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [onAuthenticated]);

  const handleTestLogin = async () => {
    setError(null);
    setLoading('demo');
    try {
      const { token, user } = await api.loginDemo();
      onAuthenticated(token, user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not launch test sandbox.');
    } finally {
      setLoading(null);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    if (config && !config.googleConfigured) {
      setShowGoogleGuide(true);
      return;
    }

    setLoading('google');
    try {
      const { url } = await api.getGoogleAuthUrl();
      const popup = window.open(url, 'breathewise_google_oauth', 'width=540,height=660');
      if (!popup) {
        setLoading(null);
        setError('Popup was blocked by your browser. Please allow popups for Google Sign-In.');
        return;
      }
      popupRef.current = popup;
      stopPopupWatch();
      // Reset the button if the user closes the popup without finishing sign-in
      popupWatchRef.current = window.setInterval(() => {
        if (popup.closed) {
          stopPopupWatch();
          if (popupRef.current === popup) popupRef.current = null;
          setLoading((current) => (current === 'google' ? null : current));
        }
      }, 700);
    } catch (err) {
      setLoading(null);
      if (err instanceof ApiError && err.status === 503) {
        setShowGoogleGuide(true);
      } else {
        setError(err instanceof Error ? err.message : 'Google Sign-In unavailable.');
      }
    }
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading('form');

    try {
      if (mode === 'register') {
        const { token, user } = await api.register({
          email,
          password,
          displayName,
          city,
        });
        onAuthenticated(token, user);
      } else {
        const { token, user } = await api.login({ email, password });
        onAuthenticated(token, user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(null);
    }
  };

  const googleCallbackUrl = config
    ? `${config.appUrl}/auth/google/callback`
    : `${window.location.origin}/auth/google/callback`;

  const copyCallback = async () => {
    try {
      await navigator.clipboard.writeText(googleCallbackUrl);
      setCopiedCallback(true);
      setTimeout(() => setCopiedCallback(false), 2000);
    } catch {
      // Ignore clipboard failures in restricted frames
    }
  };

  return (
    <div className="min-h-screen grid lg:grid-cols-12 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Editorial Atmospheric Left Column */}
      <div className="relative lg:col-span-6 xl:col-span-7 flex flex-col justify-between overflow-hidden bg-slate-900 min-h-[340px] lg:min-h-screen">
        {!heroImgFailed ? (
          <img
            src="/src/assets/images/hero_winter_skyline_1795952689925.jpg"
            alt="Winter urban skyline breaking into crisp morning sunlight"
            referrerPolicy="no-referrer"
            onError={() => setHeroImgFailed(true)}
            className="absolute inset-0 w-full h-full object-cover"
          />
        ) : (
          <div className="absolute inset-0 bg-gradient-to-br from-slate-800 via-slate-900 to-teal-950" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/45 to-slate-950/30" />

        <div className="relative z-10 flex items-center justify-between px-8 py-6">
          <div className="flex items-center gap-2.5 text-white">
            <Wind className="w-5 h-5 text-teal-300" />
            <span className="font-display font-bold text-lg tracking-tight whitespace-nowrap">
              BreatheWise
            </span>
          </div>
          <span className="text-xs text-slate-200/90 font-medium">
            Urban Air Quality Assistant
          </span>
        </div>

        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35 }}
          className="relative z-10 px-8 pb-10 pt-16 max-w-2xl"
        >
          <p className="text-xs font-medium text-teal-300 mb-3 tracking-wide">
            Real-Time Atmospheric Guidance · Community Action · Private by Design
          </p>
          <h1
            className="font-display text-3xl sm:text-4xl xl:text-5xl font-bold text-white leading-tight mb-4"
            style={{ textWrap: 'balance' }}
          >
            Navigate severe winter smog with clarity and measurable impact.
          </h1>
          <p className="text-sm sm:text-base text-slate-200 leading-relaxed max-w-xl mb-8">
            Tailored low-emission daily routines, indoor air quality strategies, wearable fitness
            exertion scoring, and neighborhood challenges—built with strict per-user data isolation.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 pt-6 border-t border-white/15 text-slate-200">
            <div>
              <p className="text-sm font-semibold text-white">Live Local AQI</p>
              <p className="text-xs text-slate-300 mt-1">
                Hourly PM2.5, NO₂, and optimal ventilation timing worldwide.
              </p>
            </div>
            <div>
              <p className="text-sm font-semibold text-white">Isolated User Data</p>
              <p className="text-xs text-slate-300 mt-1">
                Health sensitivity, chats, and fitness logs stay private to your account.
              </p>
            </div>
            <div>
              <p className="text-sm font-semibold text-white">Community Impact</p>
              <p className="text-xs text-slate-300 mt-1">
                Earn verified points, climb neighborhood ranks, and share impact cards.
              </p>
            </div>
          </div>
        </motion.div>
      </div>

      {/* Interactive Authentication Right Column */}
      <div className="lg:col-span-6 xl:col-span-5 flex flex-col justify-between px-6 py-8 sm:px-12 lg:px-14 bg-white dark:bg-slate-950">
        <div className="flex items-center justify-end">
          <button
            type="button"
            onClick={onToggleTheme}
            className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors whitespace-nowrap"
            aria-label="Toggle color theme"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            <span>{theme === 'dark' ? 'Light mode' : 'Dark mode'}</span>
          </button>
        </div>

        <div className="my-auto py-8 max-w-md w-full mx-auto">
          <div className="mb-7">
            <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-slate-100">
              {mode === 'signin' ? 'Sign in to your workspace' : 'Create your private account'}
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5">
              Start immediately with an isolated test sandbox, or sign in with Google or email.
            </p>
          </div>

          {/* Primary Instant Test Login for Testing */}
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 mb-6">
            <div className="flex items-start justify-between gap-3 mb-3">
              <div>
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-[var(--accent-primary)]" />
                  Instant Test Login
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                  Launches an isolated sandbox account pre-loaded with sample winter air metrics so
                  your session stays separate from other testers.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleTestLogin}
              disabled={loading !== null}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-60 transition-colors"
            >
              <span>{loading === 'demo' ? 'Starting isolated sandbox...' : 'Continue with Test Login'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          {/* Sign in with Google */}
          <button
            type="button"
            onClick={handleGoogleSignIn}
            disabled={loading !== null}
            className="w-full inline-flex items-center justify-center gap-2.5 px-4 py-2.5 text-sm font-medium text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 transition-colors mb-5"
          >
            <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.45c-.28 1.49-1.12 2.75-2.38 3.6v2.98h3.85c2.25-2.07 3.57-5.13 3.57-8.61z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.85-2.98c-1.07.72-2.44 1.15-4.08 1.15-3.14 0-5.8-2.12-6.75-4.97H1.27v3.08C3.24 21.28 7.31 24 12 24z"
              />
              <path
                fill="#FBBC05"
                d="M5.25 14.29A7.18 7.18 0 0 1 4.87 12c0-.79.14-1.56.38-2.29V6.63H1.27A11.98 11.98 0 0 0 0 12c0 1.94.46 3.77 1.27 5.37l3.98-3.08z"
              />
              <path
                fill="#EA4335"
                d="M12 4.75c1.76 0 3.34.61 4.59 1.8l3.44-3.44C17.94 1.19 15.23 0 12 0 7.31 0 3.24 2.72 1.27 6.63l3.98 3.08C6.2 6.87 8.86 4.75 12 4.75z"
              />
            </svg>
            <span>
              {loading === 'google'
                ? 'Connecting to Google...'
                : 'Sign in with Google'}
            </span>
          </button>

          {showGoogleGuide && (
            <div className="mb-5 p-4 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 space-y-2">
              <p className="font-semibold text-slate-900 dark:text-slate-100">
                Enable Google OAuth in Settings → Secrets
              </p>
              <p className="leading-relaxed">
                Add <code className="font-mono text-[11px]">GOOGLE_CLIENT_ID</code> and{' '}
                <code className="font-mono text-[11px]">GOOGLE_CLIENT_SECRET</code> in your app
                secrets and register this authorized redirect URI in Google Cloud Console:
              </p>
              <div className="flex items-center gap-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded px-2.5 py-1.5">
                <code className="font-mono text-[11px] truncate flex-1">{googleCallbackUrl}</code>
                <button
                  type="button"
                  onClick={copyCallback}
                  className="text-slate-500 hover:text-slate-900 dark:hover:text-white shrink-0"
                  aria-label="Copy Google callback URL"
                >
                  {copiedCallback ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>
          )}

          <div className="flex items-center gap-3 my-5">
            <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
            <span className="text-xs text-slate-500 dark:text-slate-400">or use email</span>
            <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
          </div>

          {/* Mode Toggle */}
          <div className="grid grid-cols-2 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg mb-5">
            <button
              type="button"
              onClick={() => {
                setMode('signin');
                setError(null);
              }}
              className={`py-2 text-xs font-medium rounded-md transition-colors ${
                mode === 'signin'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError(null);
              }}
              className={`py-2 text-xs font-medium rounded-md transition-colors ${
                mode === 'register'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Create Account
            </button>
          </div>

          {notice && !error && (
            <div
              role="status"
              className="mb-4 p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-300"
            >
              {notice}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mb-4 p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300"
            >
              {error}
            </div>
          )}

          <form onSubmit={handleFormSubmit} className="space-y-4">
            {mode === 'register' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Full Name
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={60}
                    autoComplete="name"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Priya Sharma"
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--accent-ring)] focus:border-[var(--accent-primary)]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    City
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    placeholder="New Delhi"
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--accent-ring)] focus:border-[var(--accent-primary)]"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Email Address
              </label>
              <input
                type="email"
                required
                autoComplete="email"
                maxLength={160}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@example.com"
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--accent-ring)] focus:border-[var(--accent-primary)]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Password
              </label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={mode === 'register' ? 8 : 1}
                  maxLength={128}
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'register' ? 'Minimum 8 characters' : 'Enter password'}
                  className="w-full pl-3 pr-10 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--accent-ring)] focus:border-[var(--accent-primary)]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading !== null}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-slate-900 dark:bg-slate-100 dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white disabled:opacity-60 transition-colors"
            >
              <Lock className="w-4 h-4" />
              <span>
                {loading === 'form'
                  ? 'Verifying...'
                  : mode === 'register'
                  ? 'Create Private Account'
                  : 'Sign In'}
              </span>
            </button>
          </form>
        </div>

        <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 pt-4 border-t border-slate-200 dark:border-slate-800">
          <ShieldCheck className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
          <span>
            Session tokens stay in memory only. Passwords are salted & hashed server-side; all
            health and fitness logs are strictly scoped to your account.
          </span>
        </div>
      </div>
    </div>
  );
}
