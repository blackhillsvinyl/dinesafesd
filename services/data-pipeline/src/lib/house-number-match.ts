/**
 * Pin a record from a house-number point (a county map's address label with
 * no street name) plus the assessor parcel the point falls in, which names
 * the street. Pure decision logic, no network.
 *
 * Accept only when the points carrying our house number near our town that
 * sit on our street (by their parcel's situs street) are exactly one place.
 * The parcel's own house number may differ (a lot holding 1312 and 1314 is
 * often recorded as 1314): the point gives the number, the parcel the street.
 */
import { canonStreet, distanceMeters } from './parcel-match.js';

export interface NumberPoint {
  lat: number;
  lng: number;
  /** Situs addresses of the parcel(s) the point falls in; empty if none. */
  parcelAddresses: string[];
}

export type NumberDecision =
  | { kind: 'match'; lat: number; lng: number; via: string }
  | { kind: 'none' | 'ambiguous'; detail: string };

export function decideHouseNumber(street: string, points: NumberPoint[], clusterMeters = 150): NumberDecision {
  const want = canonStreet(street);
  if (!want) return { kind: 'none', detail: 'no house number in the address' };
  const fits = (a: string, b: string) => a === b || a === '' || b === '';
  const onStreet = points.filter((p) =>
    p.parcelAddresses.some((a) => {
      // Compare the street only: put our number on the parcel's street
      const s = canonStreet(a.replace(/^\s*\d+[A-Za-z]?(\s*-\s*\d+[A-Za-z]?)?\s+/, `${want.num} `));
      return !!s && s.name === want.name && fits(s.dir, want.dir) && fits(s.type, want.type);
    })
  );
  if (onStreet.length === 0) return { kind: 'none', detail: 'no point with this number on this street near the town' };
  if (onStreet.some((p) => distanceMeters(onStreet[0], p) > clusterMeters)) {
    return { kind: 'ambiguous', detail: 'points with this number on this street are in different places' };
  }
  const lat = onStreet.reduce((n, p) => n + p.lat, 0) / onStreet.length;
  const lng = onStreet.reduce((n, p) => n + p.lng, 0) / onStreet.length;
  return { kind: 'match', lat, lng, via: onStreet[0].parcelAddresses.join(' / ') };
}
