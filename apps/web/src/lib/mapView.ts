// Where the map may look, and where it starts. The boxes themselves live in
// lib/scope.ts. Mirrored by the mobile app (apps/mobile/app/(tabs)/index.tsx).
import { coverageFor } from './scope';
import type { LngLatBox } from './scope';

export type { LngLatBox } from './scope';

// The main site's area (South Dakota while Wyoming is concealed; both
// states once it is switched on). Other scopes pass their own box.
const MAIN = coverageFor('sd');

export const COVERAGE_BOUNDS: LngLatBox = MAIN.bounds;
export const MAX_BOUNDS: LngLatBox = MAIN.maxBounds;
export const MIN_ZOOM = MAIN.minZoom;
export const OUT_OF_AREA_NOTICE = MAIN.outOfArea;

export function inCoverage(lng: number, lat: number, box: LngLatBox = COVERAGE_BOUNDS): boolean {
  const [[w, s], [e, n]] = box;
  return lng >= w && lng <= e && lat >= s && lat <= n;
}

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

/** Where to move for a start-up fix; null leaves the opening view alone. */
export function locationStartCamera(
  fix: { longitude: number; latitude: number } | null,
  box: LngLatBox = COVERAGE_BOUNDS
): { center: [number, number]; zoom: number } | null {
  if (!fix || !inCoverage(fix.longitude, fix.latitude, box)) return null;
  return { center: [fix.longitude, fix.latitude], zoom: LOCATION_START_ZOOM };
}
