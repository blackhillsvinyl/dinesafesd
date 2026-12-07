import type { Restaurant, RestaurantIndex } from '../types';

// Which states the app shows. Mirrors apps/web/src/lib/scope.ts: Wyoming map
// locations are only partly verified, so Wyoming is hidden for now. Set to
// true to put the app back to both states (records, map area and copy),
// exactly as before.
export const WYOMING_IN_APP = false;

/** Wyoming by state, or by source when a row has no state. */
export function isWyomingRecord(r: Pick<Restaurant, 'state' | 'source'>): boolean {
  const state = (r.state ?? '').trim().toUpperCase();
  if (state) return state === 'WY';
  return (r.source ?? '').startsWith('wy_');
}

/** The index as the app shows it: Wyoming rows and source runs dropped while hidden. */
export function scopeIndex(index: RestaurantIndex): RestaurantIndex {
  if (WYOMING_IN_APP) return index;
  return {
    ...index,
    sources: Object.fromEntries(
      Object.entries(index.sources ?? {}).filter(([key]) => !key.startsWith('wy_'))
    ),
    restaurants: index.restaurants.filter((r) => !isWyomingRecord(r)),
  };
}

export interface MapArea {
  /** The area itself; the opening view fits it. */
  coverage: { west: number; south: number; east: number; north: number };
  /**
   * The farthest the map can pan: 2° east and west of the coverage box; much
   * more north and south so a portrait phone can still fit the whole area.
   */
  maxBounds: { ne: [number, number]; sw: [number, number] };
  minZoom: number;
  /** Middle of the coverage box, and roughly the zoom that fits it on a phone. */
  defaultCenter: [number, number];
  defaultZoom: number;
  /** Search radius that reaches every corner of the area from the middle. */
  maxRadiusMiles: number;
  /** "South Dakota" or "South Dakota and Wyoming", for copy. */
  region: string;
}

const TWO_STATES: MapArea = {
  coverage: { west: -111.06, south: 40.99, east: -96.44, north: 45.95 },
  maxBounds: { ne: [-94.44, 56], sw: [-113.06, 31] },
  minZoom: 3.5,
  defaultCenter: [-103.75, 43.47],
  defaultZoom: 4,
  maxRadiusMiles: 450,
  region: 'South Dakota and Wyoming',
};

const SOUTH_DAKOTA: MapArea = {
  coverage: { west: -104.06, south: 42.48, east: -96.44, north: 45.95 },
  maxBounds: { ne: [-94.44, 50.7], sw: [-106.06, 37.7] },
  minZoom: 4.5,
  defaultCenter: [-100.25, 44.215],
  defaultZoom: 5,
  maxRadiusMiles: 250,
  region: 'South Dakota',
};

/** Mirrors coverageFor('sd') in apps/web/src/lib/scope.ts. */
export const MAP_AREA: MapArea = WYOMING_IN_APP ? TWO_STATES : SOUTH_DAKOTA;
