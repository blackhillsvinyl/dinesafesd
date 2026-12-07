/**
 * Match a restaurant's street address to county-assessor parcels (situs
 * address + centroid). Pure decision logic — no network — so the guards are
 * unit-tested. Used for Wyoming, where the statewide parcel layer is the
 * coordinate source and its situs address carries no city or ZIP.
 *
 * A wrong pin is worse than no pin, so anything uncertain is refused:
 *   - street number, name, directional and type must agree (a missing
 *     directional or type on one side is tolerated only when that leaves
 *     exactly one address);
 *   - every matching parcel must sit together (split lots), else ambiguous;
 *   - ranch-sized parcels are refused (their center can be far from the
 *     building);
 *   - the result must be near the restaurant's town.
 */
import { normalizeStreet } from './address.js';

export interface ParcelCandidate {
  address: string;
  acres: number | null;
  lat: number;
  lng: number;
}

export type ParcelDecision =
  | { kind: 'match'; lat: number; lng: number; matched: string; relaxed: boolean }
  | { kind: 'none' | 'ambiguous' | 'too-large' | 'too-far'; detail: string };

export interface ParcelGuards {
  maxAcres: number;
  maxKm: number;
  clusterMeters: number;
}

export const PARCEL_GUARDS: ParcelGuards = { maxAcres: 5, maxKm: 25, clusterMeters: 150 };

const TYPE_ABBR: Record<string, string> = {
  STREET: 'ST', AVENUE: 'AVE', BOULEVARD: 'BLVD', DRIVE: 'DR', ROAD: 'RD', CIRCLE: 'CIR', LANE: 'LN',
  COURT: 'CT', PLACE: 'PL', HIGHWAY: 'HWY', TRAIL: 'TRL', PARKWAY: 'PKWY', TERRACE: 'TER', SQUARE: 'SQ',
  CROSSING: 'XING', EXPRESSWAY: 'EXPY',
};
const TYPES = new Set([...Object.values(TYPE_ABBR), 'WAY', 'LOOP', 'PASS']);
const DIR_WORDS: Record<string, string> = {
  NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W', NORTHEAST: 'NE', NORTHWEST: 'NW', SOUTHEAST: 'SE', SOUTHWEST: 'SW',
};
const DIRS = new Set(Object.values(DIR_WORDS));
const ORDINALS: Record<string, string> = {
  FIRST: '1ST', SECOND: '2ND', THIRD: '3RD', FOURTH: '4TH', FIFTH: '5TH', SIXTH: '6TH', SEVENTH: '7TH',
  EIGHTH: '8TH', NINTH: '9TH', TENTH: '10TH', ELEVENTH: '11TH', TWELFTH: '12TH',
};
const ROUTE_PREFIX = new Set(['US', 'WY', 'STATE', 'ST']);

export interface CanonStreet {
  num: string;
  dir: string;
  name: string;
  type: string;
}

/** "224 South Main Street Ste B" -> { num: '224', dir: 'S', name: 'MAIN', type: 'ST' } */
export function canonStreet(street: string): CanonStreet | null {
  const cleaned = normalizeStreet(street.toUpperCase().replace(/[.,]/g, ' ')).street;
  let tokens = cleaned.split(/\s+/).filter(Boolean);
  if (tokens.length < 2 || !/^\d+[A-Z]?$/.test(tokens[0])) return null;
  const num = tokens[0].replace(/[A-Z]$/, '');
  // "14/16" and "14-16" name the same paired route
  tokens = tokens.slice(1).map((t) => ORDINALS[t] ?? TYPE_ABBR[t] ?? t.replace(/^(\d+)\/(\d+)$/, '$1-$2'));

  // Directional: leading ("S MAIN ST") or trailing ("MAIN ST S"); a spelled
  // direction counts only when it is not the street's own name ("NORTH ST")
  let dir = '';
  const asDir = (t: string) => (DIRS.has(t) ? t : DIR_WORDS[t] ?? '');
  if (tokens.length > 1 && asDir(tokens[0]) && (DIRS.has(tokens[0]) || !TYPES.has(tokens[1]))) {
    dir = asDir(tokens[0]);
    tokens = tokens.slice(1);
  } else if (tokens.length > 2 && asDir(tokens[tokens.length - 1])) {
    dir = asDir(tokens[tokens.length - 1]);
    tokens = tokens.slice(0, -1);
  }

  // Routes: "US HWY 30", "HIGHWAY 30", "WY 59 HWY" all become name "HWY 30"
  const route = tokens.find((t) => /^\d+(-\d+)?[A-Z]?$/.test(t));
  if (route && tokens.includes('HWY')) {
    const rest = tokens.filter((t) => t !== 'HWY' && t !== route && !ROUTE_PREFIX.has(t));
    if (rest.length === 0) return { num, dir, name: `HWY ${route}`, type: '' };
  }

  let type = '';
  if (tokens.length > 1 && TYPES.has(tokens[tokens.length - 1])) type = tokens.pop()!;
  const name = tokens.join(' ');
  if (!name) return null;
  return { num, dir, name, type };
}

/**
 * A parcel situs written as a number range ("61-69 N MAIN ST") covers every
 * number in the range on the same side of the street (same odd/even). When
 * `num` falls in it, read the situs as "<num> N MAIN ST"; otherwise leave it.
 */
export function inRange(address: string, num: string): string {
  const m = address.trim().match(/^(\d+)\s*-\s*(\d+)\s+(.+)$/);
  if (!m) return address;
  const lo = Number(m[1]);
  const hi = Number(m[2]);
  const n = Number(num);
  if (hi <= lo || hi - lo > 200 || n < lo || n > hi || n % 2 !== lo % 2) return address;
  return `${num} ${m[3]}`;
}

function sameOrMissing(a: string, b: string): boolean {
  return a === b || a === '' || b === '';
}

export function distanceMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6_371_000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function decideParcel(
  street: string,
  anchor: { lat: number; lng: number },
  candidates: ParcelCandidate[],
  guards: ParcelGuards = PARCEL_GUARDS
): ParcelDecision {
  const want = canonStreet(street);
  if (!want) return { kind: 'none', detail: 'no house number in the address' };

  const parsed = candidates
    .map((c) => ({ c, s: canonStreet(inRange(c.address, want.num)) }))
    .filter((x): x is { c: ParcelCandidate; s: CanonStreet } => x.s !== null && x.s.num === want.num && x.s.name === want.name);
  const key = (s: CanonStreet) => `${s.num}|${s.dir}|${s.name}|${s.type}`;

  let chosen = parsed.filter((x) => x.s.dir === want.dir && x.s.type === want.type);
  let relaxed = false;
  if (chosen.length === 0) {
    const loose = parsed.filter((x) => sameOrMissing(x.s.dir, want.dir) && sameOrMissing(x.s.type, want.type));
    const distinct = new Set(loose.map((x) => key(x.s)));
    if (distinct.size > 1) return { kind: 'ambiguous', detail: `several addresses fit: ${[...distinct].join(' ; ')}` };
    chosen = loose;
    relaxed = true;
  }
  if (chosen.length === 0) return { kind: 'none', detail: 'no parcel with this address near the town' };

  const sized = chosen.filter((x) => x.c.acres !== null && x.c.acres <= guards.maxAcres);
  if (sized.length === 0) {
    return { kind: 'too-large', detail: `parcel is over ${guards.maxAcres} acres or has no recorded size` };
  }
  const first = sized[0].c;
  if (sized.some((x) => distanceMeters(first, x.c) > guards.clusterMeters)) {
    return { kind: 'ambiguous', detail: 'parcels with this address are not next to each other' };
  }
  const lat = sized.reduce((n, x) => n + x.c.lat, 0) / sized.length;
  const lng = sized.reduce((n, x) => n + x.c.lng, 0) / sized.length;
  const km = distanceMeters(anchor, { lat, lng }) / 1000;
  if (km > guards.maxKm) return { kind: 'too-far', detail: `${km.toFixed(1)} km from the town` };
  return { kind: 'match', lat, lng, matched: sized[0].c.address.replace(/\s+/g, ' ').trim(), relaxed };
}

/** Area-weighted centroid of a polygon's largest ring ([lng, lat] pairs). */
export function ringCentroid(rings: number[][][]): { lat: number; lng: number } | null {
  let best: { area: number; lat: number; lng: number } | null = null;
  for (const ring of rings) {
    if (ring.length < 3) continue;
    let a = 0;
    let cx = 0;
    let cy = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const cross = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
      a += cross;
      cx += (ring[j][0] + ring[i][0]) * cross;
      cy += (ring[j][1] + ring[i][1]) * cross;
    }
    if (a === 0) continue;
    const c = { area: Math.abs(a / 2), lng: cx / (3 * a), lat: cy / (3 * a) };
    if (!best || c.area > best.area) best = c;
  }
  return best ? { lat: best.lat, lng: best.lng } : null;
}
