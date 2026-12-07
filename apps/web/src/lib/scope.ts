import type { Restaurant, RestaurantIndex } from '../types';

// Which state's records a page shows. The main site is scope 'sd'; the
// Wyoming preview lives under /wy as scope 'wy'. Pure: no DOM, no React, so
// the app, the prerender step and the tests all read the same rule.

/**
 * Wyoming map locations are only partly verified, so for now Wyoming is
 * shown only at /wy. Set to true to put the main site back to both states,
 * exactly as it was (two-state map, copy, filters and legend).
 */
export const WYOMING_ON_MAIN_SITE = false;

export type Scope = 'sd' | 'wy';

export const WY_BASE = '/wy';

/** Wyoming by state, or by source when a row has no state. */
export function isWyomingRecord(r: Pick<Restaurant, 'state' | 'source'>): boolean {
  const state = (r.state ?? '').trim().toUpperCase();
  if (state) return state === 'WY';
  return isWyomingSource(r.source ?? '');
}

export function isWyomingSource(source: string): boolean {
  return source.startsWith('wy_');
}

export function inScope(
  r: Pick<Restaurant, 'state' | 'source'>,
  scope: Scope,
  wyOnMain: boolean = WYOMING_ON_MAIN_SITE
): boolean {
  if (scope === 'wy') return isWyomingRecord(r);
  return wyOnMain || !isWyomingRecord(r);
}

/** Whether a pipeline source's health notice belongs on a scope's pages. */
export function sourceInScope(source: string, scope: Scope, wyOnMain: boolean = WYOMING_ON_MAIN_SITE): boolean {
  if (scope === 'wy') return isWyomingSource(source);
  return wyOnMain || !isWyomingSource(source);
}

/** The index as a scope sees it: its rows and its sources' runs. */
export function scopeIndex(
  index: RestaurantIndex,
  scope: Scope,
  wyOnMain: boolean = WYOMING_ON_MAIN_SITE
): RestaurantIndex {
  if (scope === 'sd' && wyOnMain) return index;
  return {
    ...index,
    sources: Object.fromEntries(
      Object.entries(index.sources ?? {}).filter(([key]) => sourceInScope(key, scope, wyOnMain))
    ),
    restaurants: index.restaurants.filter((r) => inScope(r, scope, wyOnMain)),
  };
}

/**
 * Scope of a URL path: /wy and everything under it, and restaurant pages
 * whose id names a Wyoming source (ids start with their source key).
 */
export function scopeOfPath(pathname: string): Scope {
  if (pathname === WY_BASE || pathname.startsWith(`${WY_BASE}/`)) return 'wy';
  const id = /^\/r\/([^/]+)\/?$/.exec(pathname)?.[1];
  if (id && isWyomingSource(decodeURIComponent(id))) return 'wy';
  return 'sd';
}

/** A main-site path ("/", "/search", "/latest?city=x") inside a scope. */
export function scopePath(scope: Scope, path: string): string {
  if (scope === 'sd') return path;
  if (path === '/') return WY_BASE;
  return WY_BASE + path;
}

export interface ScopeFeatures {
  /** Wyoming legend rows, compliance display, "Hide out of compliance", no-score notes. */
  showsWyoming: boolean;
  /** The "preview of Wyoming coverage" banner. */
  preview: boolean;
  /** Map list and search say which places are on the map and list the rest. */
  listsUnlocated: boolean;
  /** Kept out of search engines and the sitemap. */
  noindex: boolean;
}

export function scopeFeatures(scope: Scope, wyOnMain: boolean = WYOMING_ON_MAIN_SITE): ScopeFeatures {
  if (scope === 'wy') return { showsWyoming: true, preview: true, listsUnlocated: true, noindex: true };
  return { showsWyoming: wyOnMain, preview: false, listsUnlocated: false, noindex: false };
}

// ---------- Map coverage ----------

/** [[west, south], [east, north]] */
export type LngLatBox = [[number, number], [number, number]];

export interface Coverage {
  /** The area itself. The opening view fits it. */
  bounds: LngLatBox;
  /**
   * The farthest the map can pan. East and west are padded 2° so towns on a
   * state line can still sit mid-screen. North and south are padded much
   * further (about 1.7° of latitude per degree of box longitude): MapLibre
   * zooms in to keep the view inside these limits, and a portrait phone that
   * fits the box's width shows far more latitude than the box has.
   */
  maxBounds: LngLatBox;
  /** Low enough that a 320px-wide screen can fit the box. */
  minZoom: number;
  /** Shown when "Near me" finds the visitor outside the area. */
  outOfArea: string;
}

/** South Dakota and Wyoming together (the main site with Wyoming switched on). */
export const TWO_STATE_COVERAGE: Coverage = {
  bounds: [
    [-111.06, 40.99],
    [-96.44, 45.95],
  ],
  // A portrait phone that fits 14.62° of longitude shows about 22° of latitude
  maxBounds: [
    [-113.06, 31],
    [-94.44, 56],
  ],
  minZoom: 3.5, // fit zoom at 320px is about 3.7
  outOfArea: "You're outside South Dakota and Wyoming — the map stays within the two states.",
};

export const SD_COVERAGE: Coverage = {
  bounds: [
    [-104.06, 42.48],
    [-96.44, 45.95],
  ],
  // 7.62° wide → 13° tall, centered on the box (44.2°N)
  maxBounds: [
    [-106.06, 37.7],
    [-94.44, 50.7],
  ],
  minZoom: 4.5, // fit zoom at 320px is about 4.7
  outOfArea: "You're outside South Dakota — the map stays within the state.",
};

export const WY_COVERAGE: Coverage = {
  bounds: [
    [-111.06, 40.99],
    [-104.05, 45.01],
  ],
  // 7.01° wide → 12° tall, centered on the box (43°N)
  maxBounds: [
    [-113.06, 37],
    [-102.05, 49],
  ],
  minZoom: 4.5, // fit zoom at 320px is about 4.8
  outOfArea: "You're outside Wyoming — the map stays within the state.",
};

export function coverageFor(scope: Scope, wyOnMain: boolean = WYOMING_ON_MAIN_SITE): Coverage {
  if (scope === 'wy') return WY_COVERAGE;
  return wyOnMain ? TWO_STATE_COVERAGE : SD_COVERAGE;
}

// ---------- Copy ----------

export interface ScopeCopy {
  /** "South Dakota", "South Dakota and Wyoming", "Wyoming" */
  region: string;
  homeIntro: string;
  homeTitle: string;
  /** Screen-reader heading of the map page; also the prerendered heading. */
  mapHeading: string;
  /** Accessible name of the map canvas. */
  mapLabel: string;
  searchTitle: string;
  searchDescription: string;
  latestTitle: string;
  latestDescription: string;
  /** Web app manifest description (main site only). */
  manifestDescription: string;
  banner: { lead: string; text: string } | null;
}

const SD_ONLY_COPY: ScopeCopy = {
  region: 'South Dakota',
  homeIntro:
    'South Dakota restaurant health inspections. Search official scores, violations, and inspection history. Free—no account needed.',
  homeTitle: 'DineSafeSD — South Dakota Restaurant Health Inspections',
  mapHeading: 'South Dakota restaurant health inspection map',
  mapLabel: 'Map of South Dakota restaurants. Arrow keys pan, plus and minus zoom.',
  searchTitle: 'Search South Dakota restaurant inspections | DineSafeSD',
  searchDescription:
    'Search South Dakota restaurants by name, city, ZIP, or address and see official health inspection scores and violations.',
  latestTitle: 'Latest South Dakota restaurant inspection reports | DineSafeSD',
  latestDescription:
    'The most recent restaurant health inspection reports published by the South Dakota Department of Health and the City of Sioux Falls.',
  manifestDescription: 'Restaurant health inspection scores across South Dakota.',
  banner: null,
};

const TWO_STATE_COPY: ScopeCopy = {
  region: 'South Dakota and Wyoming',
  homeIntro:
    'South Dakota and Wyoming restaurant health inspections. Search official scores, compliance results, violations, and inspection history. Free—no account needed.',
  homeTitle: 'DineSafeSD — South Dakota and Wyoming Restaurant Health Inspections',
  mapHeading: 'South Dakota and Wyoming restaurant health inspection map',
  mapLabel: 'Map of South Dakota and Wyoming restaurants. Arrow keys pan, plus and minus zoom.',
  searchTitle: 'Search South Dakota and Wyoming restaurant inspections | DineSafeSD',
  searchDescription:
    'Search South Dakota and Wyoming restaurants by name, city, ZIP, or address and see official health inspection results and violations.',
  latestTitle: 'Latest South Dakota and Wyoming restaurant inspection reports | DineSafeSD',
  latestDescription:
    'The most recent restaurant health inspection reports published by the South Dakota Department of Health, the City of Sioux Falls, and the Wyoming Department of Agriculture.',
  manifestDescription: 'Restaurant health inspection results across South Dakota and Wyoming.',
  banner: null,
};

const WY_COPY: ScopeCopy = {
  region: 'Wyoming',
  homeIntro:
    'Wyoming restaurant health inspections. Search official compliance results, violations, and inspection history. Free—no account needed.',
  homeTitle: 'DineSafeSD — Wyoming Restaurant Health Inspections (preview)',
  mapHeading: 'Wyoming restaurant health inspection map',
  mapLabel: 'Map of Wyoming restaurants. Arrow keys pan, plus and minus zoom.',
  searchTitle: 'Search Wyoming restaurant inspections (preview) | DineSafeSD',
  searchDescription:
    'Search Wyoming restaurants by name, city, ZIP, or address and see official health inspection results and violations.',
  latestTitle: 'Latest Wyoming restaurant inspection reports (preview) | DineSafeSD',
  latestDescription: 'The most recent restaurant health inspection reports published by Wyoming health agencies.',
  manifestDescription: 'Restaurant health inspection results across Wyoming.',
  banner: {
    lead: 'Preview of Wyoming coverage.',
    text: 'Places without a verified location are listed but not yet on the map.',
  },
};

export function scopeCopy(scope: Scope, wyOnMain: boolean = WYOMING_ON_MAIN_SITE): ScopeCopy {
  if (scope === 'wy') return WY_COPY;
  return wyOnMain ? TWO_STATE_COPY : SD_ONLY_COPY;
}
