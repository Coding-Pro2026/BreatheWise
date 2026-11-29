import type React from 'react';
import { useEffect, useId, useRef, useState } from 'react';
import { ArrowRight, HardDrive, KeyRound, Loader2, MapPin, Moon, ShieldCheck, Sparkles, Sun, Upload, Wind } from 'lucide-react';
import { api } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { isStoragePersistent } from '../lib/storage';
import { cn } from '../lib/cn';
import { Button } from './ui/button';
import { Field, Input } from './ui/field';
import { Alert } from './ui/feedback';
import type { CitySearchResult, UserAccount } from '../types';
import heroImage from '../assets/images/hero_winter_skyline_1795952689925.jpg';

interface OnboardingProps {
  theme: 'light' | 'dark';
  notice?: string | null;
  onToggleTheme: () => void;
  onReady: (user: UserAccount) => void;
}

export function Onboarding({ theme, notice, onToggleTheme, onReady }: OnboardingProps) {
  const [name, setName] = useState('');
  const [cityQuery, setCityQuery] = useState('');
  const [city, setCity] = useState<CitySearchResult | null>(null);
  const [neighborhood, setNeighborhood] = useState('');
  const [suggestions, setSuggestions] = useState<CitySearchResult[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [loading, setLoading] = useState<'create' | 'sample' | 'restore' | null>(null);
  const [errors, setErrors] = useState<{ name?: string; city?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [heroFailed, setHeroFailed] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const listId = useId();
  const persistent = isStoragePersistent();

  // Debounced city autocomplete
  useEffect(() => {
    const q = cityQuery.trim();
    if (q.length < 2 || (city && city.name === q)) {
      setSuggestions([]);
      return;
    }
    let cancelled = false;
    const t = window.setTimeout(async () => {
      try {
        const { cities } = await api.searchCities(q);
        if (!cancelled) {
          setSuggestions(cities.slice(0, 6));
          setActive(0);
        }
      } catch {
        if (!cancelled) setSuggestions([]);
      }
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [cityQuery, city]);

  const pick = (c: CitySearchResult) => {
    setCity(c);
    setCityQuery(c.name);
    setOpen(false);
    setErrors((e) => ({ ...e, city: undefined }));
  };

  const onCityKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open || suggestions.length === 0) {
      if (e.key === 'ArrowDown' && suggestions.length > 0) setOpen(true);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => (i + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => (i - 1 + suggestions.length) % suggestions.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      pick(suggestions[active]);
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    const found: typeof errors = {};
    if (name.trim().length < 2) found.name = 'Enter at least 2 characters.';
    if (cityQuery.trim().length < 2) found.city = 'Enter your city.';
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setLoading('create');
    setFormError(null);
    try {
      const { user } = await api.createProfile({
        displayName: name,
        cityName: cityQuery,
        city: city && city.name === cityQuery.trim() ? city : null,
        neighborhood: neighborhood.trim() || undefined,
      });
      onReady(user);
    } catch (err) {
      setFormError(errorMessage(err, 'Could not create your profile.'));
      setLoading(null);
    }
  };

  const sample = async () => {
    setLoading('sample');
    setFormError(null);
    try {
      const { user } = await api.createSampleProfile();
      onReady(user);
    } catch (err) {
      setFormError(errorMessage(err, 'Could not open the sample profile.'));
      setLoading(null);
    }
  };

  const restore = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setFormError('Backup files must be smaller than 5 MB.');
      return;
    }
    setLoading('restore');
    setFormError(null);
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
      setFormError(errorMessage(err, 'Could not restore this backup.'));
      setLoading(null);
    }
  };

  const showList = open && suggestions.length > 0;

  return (
    <div className="grid min-h-screen bg-white text-slate-900 lg:grid-cols-12 dark:bg-slate-950 dark:text-slate-100">
      <div className="relative flex min-h-[320px] flex-col justify-between overflow-hidden bg-slate-900 lg:col-span-6 lg:min-h-screen xl:col-span-7">
        {!heroFailed ? (
          <img src={heroImage} alt="" aria-hidden="true" onError={() => setHeroFailed(true)} className="absolute inset-0 h-full w-full object-cover" />
        ) : (
          <div className="absolute inset-0 bg-gradient-to-br from-slate-800 via-slate-900 to-teal-950" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/50 to-slate-950/30" />

        <div className="relative z-10 flex items-center gap-2.5 px-8 py-6 text-white">
          <Wind className="h-5 w-5 text-teal-300" aria-hidden="true" />
          <span className="font-display text-lg font-bold tracking-[-0.02em]">BreatheWise</span>
        </div>

        <div className="relative z-10 max-w-2xl px-8 pb-10 pt-16">
          <p className="text-xs font-medium tracking-wide text-teal-300">Live air data · No sign-up · Private by design</p>
          <h1 className="mt-3 font-display text-3xl font-bold leading-tight tracking-[-0.02em] text-white sm:text-4xl xl:text-5xl" style={{ textWrap: 'balance' }}>
            Breathe easier through smog season.
          </h1>
          <p className="mt-4 max-w-xl text-sm leading-6 text-slate-200 sm:text-base">
            Live air quality for any city, clear advice on when to go out and open windows, and daily habits that cut pollution. Your data never leaves this browser.
          </p>
          <ul className="mt-8 grid gap-6 border-t border-white/15 pt-6 text-slate-200 sm:grid-cols-3">
            {[
              ['Live local air', 'Hourly PM2.5, NO₂, weather and the cleanest window to air out. No key needed.'],
              ['Stays on your device', 'Health notes, chats and workouts are stored only in this browser.'],
              ['Bring your own AI', 'Works out of the box; add your own Gemini key any time.'],
            ].map(([t, d]) => (
              <li key={t}>
                <p className="text-sm font-semibold text-white">{t}</p>
                <p className="mt-1 text-xs leading-5 text-slate-300">{d}</p>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="flex flex-col px-6 py-8 sm:px-12 lg:col-span-6 lg:px-14 xl:col-span-5">
        <div className="flex justify-end">
          <Button variant="ghost" size="sm" onClick={onToggleTheme} aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}>
            {theme === 'dark' ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
            {theme === 'dark' ? 'Light' : 'Dark'}
          </Button>
        </div>

        <main className="mx-auto my-auto w-full max-w-md py-8">
          <h2 className="font-display text-2xl font-semibold tracking-[-0.02em] text-slate-900 dark:text-white">Set up your workspace</h2>
          <p className="mt-1.5 text-sm leading-6 text-slate-600 dark:text-slate-400">No account or password. Everything is saved in this browser.</p>

          <div className="mt-6 space-y-3">
            {notice && <Alert tone="info">{notice}</Alert>}
            {!persistent && <Alert tone="warning">This browser is blocking site storage (for example private mode), so your data will be lost when you close the tab.</Alert>}
            {formError && <Alert tone="danger">{formError}</Alert>}
          </div>

          <form onSubmit={create} noValidate className="mt-6 space-y-4">
            <Field label="Your name" hint="Shown only on this device and on cards you choose to share." error={errors.name}>
              {(p) => (
                <Input
                  {...p}
                  autoComplete="name"
                  maxLength={60}
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    setErrors((er) => ({ ...er, name: undefined }));
                  }}
                  placeholder="Priya Sharma"
                />
              )}
            </Field>

            <Field label="City" error={errors.city}>
              {(p) => (
                <div className="relative">
                  <MapPin className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                  <Input
                    {...p}
                    role="combobox"
                    aria-expanded={showList}
                    aria-controls={listId}
                    aria-autocomplete="list"
                    aria-activedescendant={showList ? `${listId}-${active}` : undefined}
                    autoComplete="off"
                    maxLength={80}
                    value={cityQuery}
                    onFocus={() => setOpen(true)}
                    onBlur={() => window.setTimeout(() => setOpen(false), 120)}
                    onKeyDown={onCityKey}
                    onChange={(e) => {
                      setCityQuery(e.target.value);
                      setCity(null);
                      setOpen(true);
                      setErrors((er) => ({ ...er, city: undefined }));
                    }}
                    placeholder="Start typing, e.g. London"
                    className="pl-9"
                  />
                  {showList && (
                    <div
                      id={listId}
                      role="listbox"
                      aria-label="City suggestions"
                      className="absolute z-20 mt-1.5 max-h-64 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white p-1 shadow-[0_12px_32px_-8px_rgba(15,23,42,0.2)] dark:border-slate-700 dark:bg-slate-900"
                    >
                      {suggestions.map((c, i) => (
                        // biome-ignore lint/a11y/useFocusableInteractive: combobox pattern — focus stays in the input and the active option is conveyed via aria-activedescendant
                        <div
                          key={`${c.name}-${c.latitude}-${c.longitude}`}
                          id={`${listId}-${i}`}
                          role="option"
                          aria-selected={i === active}
                          onMouseEnter={() => setActive(i)}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            pick(c);
                          }}
                          className={cn('flex cursor-pointer justify-between gap-2 rounded-lg px-3 py-2 text-sm', i === active && 'bg-slate-100 dark:bg-slate-800')}
                        >
                          <span className="truncate">
                            {c.name}
                            {c.admin1 ? `, ${c.admin1}` : ''}
                          </span>
                          <span className="shrink-0 text-xs text-slate-500 dark:text-slate-400">{c.country}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </Field>

            <Field label="Neighborhood" optional>
              {(p) => <Input {...p} maxLength={80} value={neighborhood} onChange={(e) => setNeighborhood(e.target.value)} placeholder="Central District" />}
            </Field>

            <Button type="submit" variant="primary" className="w-full" disabled={loading !== null}>
              {loading === 'create' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              {loading === 'create' ? 'Setting up…' : 'Create my profile'}
              {loading !== 'create' && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
            </Button>
          </form>

          <div className="my-6 flex items-center gap-3" aria-hidden="true">
            <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
            <span className="text-xs text-slate-500 dark:text-slate-400">or</span>
            <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <Button onClick={sample} disabled={loading !== null}>
              {loading === 'sample' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Sparkles className="h-4 w-4 text-[var(--accent-primary)]" aria-hidden="true" />}
              Explore sample data
            </Button>
            <Button onClick={() => fileRef.current?.click()} disabled={loading !== null}>
              {loading === 'restore' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Upload className="h-4 w-4" aria-hidden="true" />}
              Restore a backup
            </Button>
            <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={restore} aria-label="Choose a BreatheWise backup file" />
          </div>
        </main>

        <ul className="space-y-2 border-t border-slate-200 pt-4 text-xs leading-5 text-slate-500 dark:border-slate-800 dark:text-slate-400">
          <li className="flex gap-2">
            <HardDrive className="h-4 w-4 shrink-0 text-[var(--accent-primary)]" aria-hidden="true" />
            Data is stored only in this browser. Export a backup any time from Privacy &amp; Display.
          </li>
          <li className="flex gap-2">
            <KeyRound className="h-4 w-4 shrink-0 text-[var(--accent-primary)]" aria-hidden="true" />
            Optional: add your own Gemini key in API Keys. It is sent only to Google.
          </li>
          <li className="flex gap-2">
            <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--accent-primary)]" aria-hidden="true" />
            Live air quality and weather come from Open-Meteo and need no key.
          </li>
        </ul>
      </div>
    </div>
  );
}
