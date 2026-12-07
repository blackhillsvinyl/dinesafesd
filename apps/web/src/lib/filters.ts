import { rowResult } from './compliance';
import { mapPlacement } from './geo';
import type { ScoreTheme } from '../scoring';
import { getScoreTheme } from '../scoring';
import type { Restaurant } from '../types';

// Filter rules shared by the map, Search and Latest. A score filter is a
// statement about scores, so it only removes places that have one: an agency
// that publishes no score (all of Wyoming) is never filtered out by it.

export interface MapFilters {
  minScore: 'all' | '90' | '95';
  noCritical: boolean;
  hideOutOfCompliance: boolean;
  favoritesOnly: boolean;
  excluded: string[]; // violation category keys to exclude
}

export const NO_FILTERS: MapFilters = {
  minScore: 'all',
  noCritical: false,
  hideOutOfCompliance: false,
  favoritesOnly: false,
  excluded: [],
};

export const NO_SCORE_NOTE =
  'Wyoming agencies do not publish scores, so Wyoming places stay in view whatever score you choose.';

/** The agency's own "out of compliance" result on the latest inspection. */
export function isOutOfCompliance(r: Pick<Restaurant, 'latest_score' | 'latest_compliance'>): boolean {
  const res = rowResult(r);
  return res.kind === 'compliance' && res.compliance === 'out';
}

export function passesMapFilters(
  r: Restaurant,
  f: MapFilters,
  isFavorite: (id: string) => boolean
): boolean {
  if (f.minScore !== 'all' && r.latest_score != null && r.latest_score < Number(f.minScore)) return false;
  if (f.noCritical && r.has_critical_violations) return false;
  if (f.hideOutOfCompliance && isOutOfCompliance(r)) return false;
  if (f.favoritesOnly && !isFavorite(r.id)) return false;
  if (f.excluded.length && r.violation_categories.some((c) => f.excluded.includes(c))) return false;
  return true;
}

export function activeMapFilterCount(f: MapFilters): number {
  return (
    (f.minScore !== 'all' ? 1 : 0) +
    (f.noCritical ? 1 : 0) +
    (f.hideOutOfCompliance ? 1 : 0) +
    (f.favoritesOnly ? 1 : 0) +
    f.excluded.length
  );
}

export type ScoreFilter = 'all' | '95' | '90' | 'below90';

export function matchesScoreFilter(r: Pick<Restaurant, 'latest_score'>, f: ScoreFilter): boolean {
  if (f === 'all' || r.latest_score == null) return true;
  if (f === 'below90') return r.latest_score < 90;
  return r.latest_score >= Number(f);
}

/**
 * Latest feed band filter. `band.key === 'none'` asks for places with no
 * score; any other band keeps places in that band plus places with no score.
 */
export function matchesScoreBand(
  score: number | null,
  band: { key: string; theme: ScoreTheme } | null
): boolean {
  if (!band) return true;
  if (band.key === 'none') return score == null;
  // same band lookup the map and legend use, so the filter can't drift
  return score == null || getScoreTheme(score) === band.theme;
}

/** Listing filter: everything, only places on the map, or only places not yet located. */
export type PlacementFilter = 'all' | 'on-map' | 'not-located';

export const PLACEMENT_FILTERS: { key: PlacementFilter; label: string }[] = [
  { key: 'all', label: 'All places' },
  { key: 'on-map', label: 'On the map' },
  { key: 'not-located', label: 'Not on the map yet' },
];

export function parsePlacementFilter(value: string | null | undefined): PlacementFilter {
  return value === 'on-map' || value === 'not-located' ? value : 'all';
}

export function matchesPlacement(
  r: Pick<Restaurant, 'geo_precision' | 'latest_inspection_date'>,
  f: PlacementFilter
): boolean {
  return f === 'all' || mapPlacement(r) === f;
}
