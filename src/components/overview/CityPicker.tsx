import type React from 'react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown, Loader2, MapPin, Search } from 'lucide-react';
import { api } from '../../lib/api';
import { WINTER_SMOG_PRESETS } from '../../lib/airQuality';
import { cn } from '../../lib/cn';
import { Button } from '../ui/button';
import type { CitySearchResult } from '../../types';

interface CityPickerProps {
  currentCity: string;
  onSelect: (city: CitySearchResult) => Promise<void>;
}

/**
 * "Change location" popover with an ARIA 1.2 combobox: type to search, ↑/↓ to move,
 * Enter to choose, Esc to close (focus returns to the trigger).
 */
export function CityPicker({ currentCity, onSelect }: CityPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<CitySearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const listId = useId();
  const optionId = (i: number) => `${listId}-opt-${i}`;

  const trimmed = query.trim();
  const showingPresets = trimmed.length < 2;
  const options = showingPresets ? WINTER_SMOG_PRESETS : results;

  // Debounced geocoding search
  useEffect(() => {
    if (!open || showingPresets) {
      setResults([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(async () => {
      const { cities } = await api.searchCities(trimmed);
      if (!cancelled) {
        setResults(cities);
        setActiveIndex(0);
        setSearching(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trimmed, open, showingPresets]);

  // Stable (only touches setters and refs), so effects can depend on it safely
  const close = useCallback((restoreFocus = true) => {
    setOpen(false);
    setQuery('');
    setError(null);
    setActiveIndex(0);
    if (restoreFocus) triggerRef.current?.focus();
  }, []);

  // Focus the search field on open; close on outside click
  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    const onPointer = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!panelRef.current?.contains(target) && !triggerRef.current?.contains(target)) close(false);
    };
    document.addEventListener('pointerdown', onPointer);
    return () => document.removeEventListener('pointerdown', onPointer);
  }, [open, close]);

  const choose = async (city: CitySearchResult) => {
    if (saving) return;
    setSaving(`${city.latitude},${city.longitude}`);
    setError(null);
    try {
      await onSelect(city);
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not switch location. Please try again.');
    } finally {
      setSaving(null);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => (options.length ? (i + 1) % options.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => (options.length ? (i - 1 + options.length) % options.length : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (options[activeIndex]) choose(options[activeIndex]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close();
    } else if (e.key === 'Tab') {
      close(false);
    }
  };

  const isCurrent = (c: CitySearchResult) => c.name.toLowerCase() === currentCity.toLowerCase();

  return (
    <div className="relative">
      <Button
        ref={triggerRef}
        size="sm"
        variant="secondary"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <MapPin className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
        Change
        <ChevronDown className={cn('h-3.5 w-3.5 text-slate-400 transition-transform duration-150', open && 'rotate-180')} aria-hidden="true" />
      </Button>

      {open && (
        <div
          ref={panelRef}
          role="dialog"
          aria-label="Change location"
          className="absolute left-0 top-full z-40 mt-2 w-[min(22rem,calc(100vw-2rem))] origin-top-left overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[0_12px_32px_-8px_rgba(15,23,42,0.18)] dark:border-slate-700 dark:bg-slate-900"
        >
          <div className="relative border-b border-slate-100 dark:border-slate-800">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
            <input
              ref={inputRef}
              type="text"
              role="combobox"
              aria-expanded={options.length > 0}
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={options[activeIndex] ? optionId(activeIndex) : undefined}
              aria-label="Search for a city"
              value={query}
              maxLength={80}
              onChange={(e) => {
                setQuery(e.target.value);
                setActiveIndex(0);
              }}
              onKeyDown={onKeyDown}
              placeholder="Search any city…"
              className="h-12 w-full bg-transparent pl-11 pr-4 text-sm text-slate-900 placeholder:text-slate-500 focus:outline-none dark:text-slate-100"
            />
          </div>

          <p className="px-4 pb-1 pt-3 text-[11px] font-medium uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400" aria-hidden="true">
            {showingPresets ? 'Winter smog hotspots' : 'Results'}
          </p>

          {/* Status messages sit outside the listbox: a listbox may only contain options */}
          {searching && (
            <p className="flex items-center gap-2 px-4 py-3 text-[13px] text-slate-500 dark:text-slate-400" role="status">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Searching…
            </p>
          )}
          {!searching && !showingPresets && options.length === 0 && (
            <p className="px-4 py-3 text-[13px] text-slate-500 dark:text-slate-400" role="status">
              No cities match “{trimmed}”. Check the spelling or try a nearby larger city.
            </p>
          )}

          <div id={listId} role="listbox" aria-label={showingPresets ? 'Winter smog hotspots' : 'City results'} className="max-h-72 overflow-y-auto px-2 pb-2">
            {!searching &&
              options.map((c, i) => {
                const key = `${c.latitude},${c.longitude}`;
                const active = i === activeIndex;
                return (
                  // biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/useFocusableInteractive: combobox pattern — keyboard selection (arrows/Enter) is handled by the input, which keeps focus via aria-activedescendant
                  <div
                    key={`${c.name}-${key}`}
                    id={optionId(i)}
                    role="option"
                    aria-selected={active}
                    onMouseEnter={() => setActiveIndex(i)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => choose(c)}
                    className={cn(
                      'flex cursor-pointer items-center justify-between gap-3 rounded-lg px-2 py-2 transition-colors duration-100',
                      active ? 'bg-slate-100 dark:bg-slate-800' : ''
                    )}
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-slate-900 dark:text-slate-100">{c.name}</span>
                      <span className="block truncate text-xs text-slate-500 dark:text-slate-400">
                        {[c.admin1, c.country].filter(Boolean).join(', ')}
                      </span>
                    </span>
                    {saving === key ? (
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin text-slate-500 dark:text-slate-400" aria-label="Switching" />
                    ) : isCurrent(c) ? (
                      <Check className="h-4 w-4 shrink-0 text-[var(--accent-primary)]" aria-label="Current location" />
                    ) : null}
                  </div>
                );
              })}
          </div>

          {error && (
            <p role="alert" className="border-t border-slate-100 px-4 py-3 text-[13px] text-red-700 dark:border-slate-800 dark:text-red-400">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
