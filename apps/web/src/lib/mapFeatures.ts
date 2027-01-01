import { RESULT_TIER_COLORS, resultSpoken, resultTheme, resultTier, rowResult } from './compliance';
import { ageLabel, inspectionAge } from '@dinesafe/inspection/age';
import type { Restaurant } from '../types';

// How a restaurant is drawn on the map. A dot takes the color of the result
// its agency published; `tier` lets a cluster ring count its mix.

/** Outline of a dot whose last inspection is 12+ months old. */
export const OVERDUE_OUTLINE = '#64748b';

export function toFeatureCollection(restaurants: Restaurant[]): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: restaurants.map((r) => {
      const res = rowResult(r);
      return {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [r.longitude, r.latitude] },
        properties: {
          id: r.id,
          name: r.name,
          color: resultTheme(res).markerColor,
          tier: resultTier(res),
          overdue: inspectionAge(r.latest_inspection_date) !== null,
        },
      };
    }),
  };
}

/** Accessible name of a single-restaurant marker. */
export function dotLabel(
  r: Pick<Restaurant, 'name' | 'city' | 'latest_score' | 'latest_compliance' | 'latest_inspection_date'>
): string {
  const age = inspectionAge(r.latest_inspection_date);
  return `${r.name}, ${r.city}. ${resultSpoken(rowResult(r))}.${age ? ` ${ageLabel(age)}.` : ''}`;
}

/** Per-tier counts (t0…tN) from a cluster feature's properties. */
export function tierCounts(props: Record<string, number>): number[] {
  return RESULT_TIER_COLORS.map((_, i) => props[`t${i}`] || 0);
}
