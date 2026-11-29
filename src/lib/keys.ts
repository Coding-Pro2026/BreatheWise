/**
 * Stable React keys derived from item content (not array position), with duplicates
 * disambiguated deterministically ("title", "title#2"...). Index keys make React reuse the wrong
 * row's DOM/state when a list is regenerated, e.g. a new AI plan.
 */
export function keyed<T>(items: readonly T[], keyOf: (item: T) => string): Array<{ key: string; item: T }> {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const base = keyOf(item) || 'item';
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { key: n === 1 ? base : `${base}#${n}`, item };
  });
}
