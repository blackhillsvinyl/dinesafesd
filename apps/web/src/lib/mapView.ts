// Where the map may look, and where it starts. Mirrored by the mobile app
// (apps/mobile/app/(tabs)/index.tsx).

/** [[west, south], [east, north]] */
export type LngLatBox = [[number, number], [number, number]];

/** One box around South Dakota and Wyoming. The opening view fits it. */
export const COVERAGE_BOUNDS: LngLatBox = [
  [-111.06, 40.99],
  [-96.44, 45.95],
];

/**
 * The farthest the map can pan. East and west are padded 2° so towns on a
 * state line (Sioux Falls, Evanston) can still sit mid-screen. North and
 * south are padded much further: MapLibre zooms in to keep the view inside
 * these limits, and a portrait phone that fits the box's 14.62° of longitude
 * shows about 22° of latitude — a tighter limit would make the two-state
 * view impossible on a phone.
 */
export const MAX_BOUNDS: LngLatBox = [
  [-113.06, 31],
  [-94.44, 56],
];

/** Low enough that a 320px-wide screen can fit the coverage box (about 3.7). */
export const MIN_ZOOM = 3.5;

export function inCoverage(lng: number, lat: number): boolean {
  const [[w, s], [e, n]] = COVERAGE_BOUNDS;
  return lng >= w && lng <= e && lat >= s && lat <= n;
}

export const OUT_OF_AREA_NOTICE =
  "You're outside South Dakota and Wyoming — the map stays within the two states.";

/** About a 30-mile-wide view: the visitor's town. */
export const LOCATION_START_ZOOM = 11;

export type LocationPermission = 'granted' | 'denied' | 'prompt' | 'unknown';

/**
 * Whether to request the visitor's location as the map opens. Only on a
 * fresh page load, never over a view the visitor already chose (a restored
 * camera or a URL that names a place), and never after a refusal.
 */
export function shouldStartAtLocation(o: {
  freshLoad: boolean;
  hasSavedView: boolean;
  urlHasTarget: boolean;
  hasGeolocation: boolean;
  permission: LocationPermission;
}): boolean {
  return (
    o.freshLoad &&
    !o.hasSavedView &&
    !o.urlHasTarget &&
    o.hasGeolocation &&
    o.permission !== 'denied'
  );
}

/** Where to move for a start-up fix; null leaves the two-state view alone. */
export function locationStartCamera(
  fix: { longitude: number; latitude: number } | null
): { center: [number, number]; zoom: number } | null {
  if (!fix || !inCoverage(fix.longitude, fix.latitude)) return null;
  return { center: [fix.longitude, fix.latitude], zoom: LOCATION_START_ZOOM };
}
