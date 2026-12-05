import { RESULT_TIER_COLORS, resultSpoken, resultTheme, resultTier, rowResult } from './compliance';
import type { Restaurant } from '../types';

// How a restaurant is drawn on the map. A dot takes the color of the result
// its agency published; `tier` lets a cluster ring count its mix.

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
        },
      };
    }),
  };
}

/** Accessible name of a single-restaurant marker. */
export function dotLabel(r: Pick<Restaurant, 'name' | 'city' | 'latest_score' | 'latest_compliance'>): string {
  return `${r.name}, ${r.city}. ${resultSpoken(rowResult(r))}.`;
}

/** Per-tier counts (t0…tN) from a cluster feature's properties. */
export function tierCounts(props: Record<string, number>): number[] {
  return RESULT_TIER_COLORS.map((_, i) => props[`t${i}`] || 0);
}
