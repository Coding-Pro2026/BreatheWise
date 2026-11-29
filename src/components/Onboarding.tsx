import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { ArrowRight, HardDrive, KeyRound, MapPin, Moon, ShieldCheck, Sparkles, Sun, Upload, Wind } from 'lucide-react';
import { api } from '../lib/api';
import { isStoragePersistent } from '../lib/storage';
import type { CitySearchResult, UserAccount } from '../types';
import heroImage from '../assets/images/hero_winter_skyline_1795952689925.jpg';

interface OnboardingProps {
  theme: 'light' | 'dark';
  notice?: string | null;
  onToggleTheme: () => void;
  onReady: (user: UserAccount) => void;
}

const inputClass =
  'w-full px-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--accent-ring)] focus:border-[var(--accent-primary)]';

export function Onboarding({ theme, notice, onToggleTheme, onReady }: OnboardingProps) {
  const [displayName, setDisplayName] = useState('');
  const [cityQuery, setCityQuery] = useState('');
  const [selectedCity, setSelectedCity] = useState<CitySearchResult | null>(null);
  const [neighborhood, setNeighborhood] = useState('');
  const [suggestions, setSuggestions] = useState<CitySearchResult[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [loading, setLoading] = useState<'create' | 'sample' | 'restore' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const persistent = isStoragePersistent();

  // City autocomplete (debounced) against Open-Meteo geocoding
  useEffect(() => {
    const q = cityQuery.trim();
    if (q.length < 2 || (selectedCity && selectedCity.name === q)) {
      setSuggestions([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const { cities } = await api.searchCities(q);
      if (!cancelled) setSuggestions(cities.slice(0, 6));
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [cityQuery, selectedCity]);

  const pickCity = (c: CitySearchResult) => {
    setSelectedCity(c);
    setCityQuery(c.name);
    setShowSuggestions(false);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading('create');
    try {
      const city = selectedCity && selectedCity.name === cityQuery.trim() ? selectedCity : null;
      const { user } = await api.createProfile({
        displayName,
        cityName: cityQuery,
        city,
        neighborhood: neighborhood.trim() || undefined,
      });
      onReady(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create your profile.');
    } finally {
      setLoading(null);
    }
  };

  const handleSample = async () => {
    setError(null);
    setLoading('sample');
    try {
      const { user } = await api.createSampleProfile();
      onReady(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start the sample profile.');
    } finally {
      setLoading(null);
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
    setLoading('restore');
    try {
      let parsed: unknown;
      try {
        parsed = JSON.parse(await file.text());
      } catch {
        throw new Error('This file is not valid JSON.');
      }
      const { user } = await api.importPrivacyData(parsed);
      onReady(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not restore this backup.');
    } finally {
      setLoading(null);
    }
  };

  return (
    <div className="min-h-screen grid lg:grid-cols-12 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Editorial left column */}
      <div className="relative lg:col-span-6 xl:col-span-7 flex flex-col justify-between overflow-hidden bg-slate-900 min-h-[340px] lg:min-h-screen">
        {!heroImgFailed ? (
          <img
            src={heroImage}
            alt="Winter urban skyline breaking into crisp morning sunlight"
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
            <span className="font-display font-bold text-lg tracking-tight whitespace-nowrap">BreatheWise</span>
          </div>
          <span className="text-xs text-slate-200/90 font-medium">Urban Air Quality Assistant</span>
        </div>

        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35 }}
          className="relative z-10 px-8 pb-10 pt-16 max-w-2xl"
        >
          <p className="text-xs font-medium text-teal-300 mb-3 tracking-wide">
            Live Air Data · No Sign-Up · Private by Design
          </p>
          <h1 className="font-display text-3xl sm:text-4xl xl:text-5xl font-bold text-white leading-tight mb-4" style={{ textWrap: 'balance' }}>
            Navigate severe winter smog with clarity and measurable impact.
          </h1>
          <p className="text-sm sm:text-base text-slate-200 leading-relaxed max-w-xl mb-8">
            Live air quality and weather for any city, low-emission daily routines, indoor air strategies, workout
            exposure scoring, and clean-air challenges. Your data never leaves this browser.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 pt-6 border-t border-white/15 text-slate-200">
            <div>
              <p className="text-sm font-semibold text-white">Live Local AQI</p>
              <p className="text-xs text-slate-300 mt-1">Hourly PM2.5, NO₂, weather and the cleanest ventilation window. No key needed.</p>
            </div>
            <div>
              <p className="text-sm font-semibold text-white">Stays on Your Device</p>
              <p className="text-xs text-slate-300 mt-1">Health notes, chats and workouts are stored only in this browser.</p>
            </div>
            <div>
              <p className="text-sm font-semibold text-white">Bring Your Own AI</p>
              <p className="text-xs text-slate-300 mt-1">Works out of the box; add your own Gemini key any time for GenAI answers.</p>
            </div>
          </div>
        </motion.div>
      </div>

      {/* Get-started column */}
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
          <div className="mb-6">
            <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-slate-100">Set up your private workspace</h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5">
              No account or password needed. Everything is saved in this browser.
            </p>
          </div>

          {notice && !error && (
            <div role="status" className="mb-4 p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-300">
              {notice}
            </div>
          )}
          {!persistent && (
            <div role="status" className="mb-4 p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-300">
              This browser is blocking site storage (for example, private mode), so your data will be lost when you close the tab.
            </div>
          )}
          {error && (
            <div role="alert" className="mb-4 p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          <form onSubmit={handleCreate} className="space-y-4">
            <div>
              <label htmlFor="onb-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Your name (shown only on your device and share cards)
              </label>
              <input
                id="onb-name"
                type="text"
                required
                minLength={2}
                maxLength={60}
                autoComplete="name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Priya Sharma"
                className={inputClass}
              />
            </div>

            <div className="relative">
              <label htmlFor="onb-city" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                City
              </label>
              <div className="relative">
                <MapPin className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="onb-city"
                  type="text"
                  required
                  minLength={2}
                  maxLength={80}
                  autoComplete="off"
                  value={cityQuery}
                  onFocus={() => setShowSuggestions(true)}
                  onBlur={() => window.setTimeout(() => setShowSuggestions(false), 150)}
                  onChange={(e) => {
                    setCityQuery(e.target.value);
                    setSelectedCity(null);
                    setShowSuggestions(true);
                  }}
                  placeholder="Start typing, e.g. London"
                  className={`${inputClass} pl-9`}
                  role="combobox"
                  aria-expanded={showSuggestions && suggestions.length > 0}
                  aria-controls="onb-city-list"
                  aria-autocomplete="list"
                />
              </div>
              {showSuggestions && suggestions.length > 0 && (
                <ul
                  id="onb-city-list"
                  role="listbox"
                  className="absolute z-20 mt-1 w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg shadow-lg overflow-hidden max-h-60 overflow-y-auto"
                >
                  {suggestions.map((c) => (
                    <li key={`${c.name}-${c.latitude}-${c.longitude}`} role="option" aria-selected={false}>
                      <button
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          pickCity(c);
                        }}
                        className="w-full text-left px-3 py-2 text-sm hover:bg-slate-50 dark:hover:bg-slate-800 flex justify-between gap-2"
                      >
                        <span className="truncate">
                          {c.name}
                          {c.admin1 ? `, ${c.admin1}` : ''}
                        </span>
                        <span className="text-xs text-slate-500 shrink-0">{c.country}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <label htmlFor="onb-neighborhood" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Neighborhood <span className="text-slate-400 font-normal">(optional)</span>
              </label>
              <input
                id="onb-neighborhood"
                type="text"
                maxLength={80}
                value={neighborhood}
                onChange={(e) => setNeighborhood(e.target.value)}
                placeholder="Central District"
                className={inputClass}
              />
            </div>

            <button
              type="submit"
              disabled={loading !== null}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-60 transition-colors"
            >
              <span>{loading === 'create' ? 'Finding live air data...' : 'Create My Profile'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          <div className="flex items-center gap-3 my-5">
            <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
            <span className="text-xs text-slate-500 dark:text-slate-400">or</span>
            <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={handleSample}
              disabled={loading !== null}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 transition-colors"
            >
              <Sparkles className="w-4 h-4 text-[var(--accent-primary)]" />
              <span>{loading === 'sample' ? 'Loading...' : 'Explore Sample Data'}</span>
            </button>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={loading !== null}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 transition-colors"
            >
              <Upload className="w-4 h-4" />
              <span>{loading === 'restore' ? 'Restoring...' : 'Restore a Backup'}</span>
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={handleRestore}
              aria-label="Restore a BreatheWise backup file"
            />
          </div>
        </div>

        <div className="space-y-2 text-xs text-slate-500 dark:text-slate-400 pt-4 border-t border-slate-200 dark:border-slate-800">
          <p className="flex items-start gap-2">
            <HardDrive className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
            <span>Your profile, health notes and workouts are stored only in this browser. Export a backup any time from Privacy &amp; Theme.</span>
          </p>
          <p className="flex items-start gap-2">
            <KeyRound className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
            <span>Optional: add your own Gemini API key in the API Keys tab. It is sent only to Google, never to us.</span>
          </p>
          <p className="flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
            <span>Live air quality and weather come from Open-Meteo and need no key.</span>
          </p>
        </div>
      </div>
    </div>
  );
}
