import type { Restaurant } from '../types';

export * from '@dinesafe/inspection/search';

/**
 * Key for a restaurant's city. South Dakota keeps the bare lower-cased name
 * (links like ?city=rapid+city predate Wyoming); any other state appends its
 * code, so Buffalo SD and Buffalo WY never merge.
 */
export function cityKey(r: Pick<Restaurant, 'city' | 'state'>): string {
  const name = (r.city ?? '').trim().toLowerCase();
  const state = (r.state ?? '').trim().toLowerCase();
  return !state || state === 'sd' ? name : `${name}, ${state}`;
}

export interface CityOption {
  /** Key used for matching and in URLs (see cityKey). */
  key: string;
  name: string;
  state: string;
  /** "City, ST" — what people read. */
  label: string;
  count: number;
}

/** City filter options, biggest first. Skips address fragments that leaked into the city field. */
export function buildCityOptions(restaurants: Restaurant[], minCount = 3): CityOption[] {
  const counts = new Map<string, CityOption>();
  for (const r of restaurants) {
    const name = (r.city ?? '').trim();
    if (!name || /\d/.test(name) || name.length > 30) continue;
    const key = cityKey(r);
    const c = counts.get(key);
    if (c) c.count++;
    else {
      const state = (r.state ?? '').trim().toUpperCase() || 'SD';
      counts.set(key, { key, name, state, label: `${name}, ${state}`, count: 1 });
    }
  }
  return [...counts.values()].filter((c) => c.count >= minCount).sort((a, b) => b.count - a.count);
}

export function inCity(r: Pick<Restaurant, 'city' | 'state'>, key: string): boolean {
  return cityKey(r) === key;
}
