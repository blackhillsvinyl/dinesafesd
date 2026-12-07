/**
 * Match a restaurant to OpenStreetMap places (businesses, venues). Pure
 * decision logic, no network. Used after the parcel pass for Wyoming.
 *
 * Two ways to match, most trusted first:
 *  1. Address: an OSM place tagged with the same street address (number,
 *     street name, and directional/type where both sides give one) near the
 *     town. Any business at that address puts the pin on the right building;
 *     several places at one address must sit together (a strip mall), else
 *     the address is ambiguous.
 *  2. Name: an OSM place with the same business name near the town, where
 *     every same-named place sits together. Refused when the OSM place's
 *     tagged house number contradicts ours, and when our own data has two
 *     same-named places in that town (a chain: the name cannot tell which).
 */
import { canonStreet, distanceMeters, type CanonStreet } from './parcel-match.js';

export interface OsmPlace {
  name: string | null;
  /** "224 S Main Street" when OSM tags a house number and street, else null */
  address: string | null;
  lat: number;
  lng: number;
}

export type OsmDecision =
  | { kind: 'address' | 'name'; lat: number; lng: number; matched: string }
  | { kind: 'none' | 'ambiguous' | 'conflict'; detail: string };

export const OSM_GUARDS = { maxKm: 25, clusterMeters: 300 };

/** Business-name key: upper case, no punctuation, no store numbers or company suffixes. */
export function nameKey(name: string): string {
  return name
    .toUpperCase()
    .replace(/[’']/g, '')
    .replace(/&/g, ' AND ')
    .replace(/#\s*\d+/g, ' ')
    .replace(/\(.*?\)/g, ' ')
    .replace(/\b(LLC|INC|CORP|CORPORATION|LTD|LLP|CO|COMPANY|DBA)\b\.?/g, ' ')
    .replace(/^THE\s+/, '')
    .replace(/[^A-Z0-9 ]/g, ' ')
    .replace(/\s+\d+[A-Z]?$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const key = (s: CanonStreet) => `${s.num}|${s.dir}|${s.name}|${s.type}`;
const fits = (a: string, b: string) => a === b || a === '' || b === '';

function cluster<T extends { lat: number; lng: number }>(items: T[], meters: number): { lat: number; lng: number } | null {
  if (items.some((x) => distanceMeters(items[0], x) > meters)) return null;
  return {
    lat: items.reduce((n, x) => n + x.lat, 0) / items.length,
    lng: items.reduce((n, x) => n + x.lng, 0) / items.length,
  };
}

export function decideOsm(
  record: { name: string; address: string; anchor: { lat: number; lng: number }; chainInTown: boolean },
  places: OsmPlace[],
  guards = OSM_GUARDS
): OsmDecision {
  const near = places.filter((p) => distanceMeters(record.anchor, p) / 1000 <= guards.maxKm);
  const want = canonStreet(record.address);

  // 1. Address
  if (want) {
    const withAddr = near
      .map((p) => ({ p, s: p.address ? canonStreet(p.address) : null }))
      .filter((x): x is { p: OsmPlace; s: CanonStreet } => !!x.s && x.s.num === want.num && x.s.name === want.name);
    let hits = withAddr.filter((x) => x.s.dir === want.dir && x.s.type === want.type);
    if (hits.length === 0) {
      const loose = withAddr.filter((x) => fits(x.s.dir, want.dir) && fits(x.s.type, want.type));
      if (new Set(loose.map((x) => key(x.s))).size === 1) hits = loose;
      else if (loose.length > 0) return { kind: 'ambiguous', detail: 'several OSM addresses fit' };
    }
    if (hits.length > 0) {
      const c = cluster(hits.map((x) => x.p), guards.clusterMeters);
      if (!c) return { kind: 'ambiguous', detail: 'OSM places with this address are not together' };
      return { kind: 'address', ...c, matched: `${hits[0].p.name ?? '(unnamed)'} — ${hits[0].p.address}` };
    }
  }

  // 2. Name
  const wantName = nameKey(record.name);
  if (wantName.length < 4) return { kind: 'none', detail: 'no OSM address match; name too short to match on' };
  let named = near.filter((p) => p.name && nameKey(p.name) === wantName);
  if (named.length === 0) {
    named = near.filter((p) => {
      if (!p.name) return false;
      const n = nameKey(p.name);
      return (n.startsWith(wantName + ' ') || wantName.startsWith(n + ' ')) && Math.min(n.length, wantName.length) >= 5;
    });
  }
  if (named.length === 0) return { kind: 'none', detail: 'no OSM place with this address or name near the town' };
  if (record.chainInTown) return { kind: 'ambiguous', detail: 'more than one place with this name in town' };
  const c = cluster(named, guards.clusterMeters);
  if (!c) return { kind: 'ambiguous', detail: 'OSM places with this name are not together' };
  // A tagged house number that disagrees with ours means a different branch
  if (want) {
    for (const p of named) {
      const s = p.address ? canonStreet(p.address) : null;
      if (s && s.num !== want.num) return { kind: 'conflict', detail: `OSM has this name at ${p.address}` };
    }
  }
  return { kind: 'name', ...c, matched: named[0].name! };
}
