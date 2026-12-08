/**
 * Wyoming location sources shared by the pin passes: the State Lands
 * statewide parcel service, the committed government address-point and
 * house-number extracts, and the OpenStreetMap extract. Plus one combined
 * check (locateWyAddress) for a street address from any source.
 */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonStreet, decideParcel, distanceMeters, ringCentroid, type ParcelCandidate } from './parcel-match.js';
import { decideHouseNumber, type NumberPoint } from './house-number-match.js';
import { decideOsm, type OsmPlace } from './osm-match.js';

const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const dataFile = (name: string) => path.resolve(moduleDir, '../data/' + name);
const gz = <T>(name: string): T => JSON.parse(gunzipSync(readFileSync(dataFile(name))).toString('utf8')) as T;

export const PARCELS = 'https://gis2.statelands.wyo.gov/arcgis/rest/services/oslisde/Parcels2025/MapServer/0/query';
const BOX_LAT = 0.25; // ~28 km
const BOX_LNG = 0.35; // ~28 km at Wyoming's latitude
const MAX_KM = 25;

interface Feature {
  attributes: { locationad: string | null; landgrossa: number | null };
  geometry?: { rings: number[][][] };
}

export async function parcelsNear(num: string, anchor: { lat: number; lng: number }, streetWord: string | null): Promise<ParcelCandidate[]> {
  // Exact number, plus parcels written as a number range on the same street
  const word = streetWord?.replace(/[^A-Z0-9]/g, '');
  const range = word && word.length >= 2 ? ` OR (locationad LIKE '%-%' AND locationad LIKE '% ${word}%')` : '';
  const params = new URLSearchParams({
    where: `locationad LIKE '${num} %'${range}`,
    geometry: [anchor.lng - BOX_LNG, anchor.lat - BOX_LAT, anchor.lng + BOX_LNG, anchor.lat + BOX_LAT].join(','),
    geometryType: 'esriGeometryEnvelope',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: 'locationad,landgrossa',
    returnGeometry: 'true',
    outSR: '4326',
    f: 'json',
  });
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const resp = await fetch(`${PARCELS}?${params}`, { signal: AbortSignal.timeout(45_000) });
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      const body = (await resp.json()) as { features?: Feature[]; error?: { message: string }; exceededTransferLimit?: boolean };
      if (body.error) throw new Error(body.error.message);
      // A truncated list could hide a second matching parcel: treat as unread
      if (body.exceededTransferLimit) throw new Error('parcel list was truncated');
      const out: ParcelCandidate[] = [];
      for (const f of body.features ?? []) {
        const c = f.geometry ? ringCentroid(f.geometry.rings) : null;
        if (!c || !f.attributes.locationad) continue;
        out.push({ address: f.attributes.locationad, acres: f.attributes.landgrossa, lat: c.lat, lng: c.lng });
      }
      return out;
    } catch (e) {
      lastError = e;
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
  }
  throw lastError;
}

export async function parcelAddressesAt(lat: number, lng: number): Promise<string[]> {
  const params = new URLSearchParams({
    geometry: `${lng},${lat}`, geometryType: 'esriGeometryPoint', inSR: '4326', spatialRel: 'esriSpatialRelIntersects',
    outFields: 'locationad', returnGeometry: 'false', f: 'json',
  });
  let last: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const resp = await fetch(`${PARCELS}?${params}`, { signal: AbortSignal.timeout(45_000) });
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      const body = (await resp.json()) as { features?: Array<{ attributes: { locationad: string | null } }>; error?: { message: string } };
      if (body.error) throw new Error(body.error.message);
      return (body.features ?? []).map((f) => f.attributes.locationad ?? '').filter((a) => a.trim());
    } catch (e) {
      last = e;
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
  }
  throw last;
}

let pointsByNum: Map<string, ParcelCandidate[]> | null = null;
/** Government address points (NAD + county layers), by house number. */
export function addressPointsByNumber(): Map<string, ParcelCandidate[]> {
  if (!pointsByNum) {
    pointsByNum = new Map();
    for (const [address, lat, lng] of gz<{ points: Array<[string, number, number]> }>('address-points-wy.json.gz').points) {
      const num = canonStreet(address)?.num;
      if (!num) continue;
      if (!pointsByNum.has(num)) pointsByNum.set(num, []);
      pointsByNum.get(num)!.push({ address, acres: 0, lat, lng });
    }
  }
  return pointsByNum;
}

let numbersByNum: Map<string, Array<{ lat: number; lng: number }>> | null = null;
/** County-map house-number points (no street), by house number. */
export function houseNumberPoints(): Map<string, Array<{ lat: number; lng: number }>> {
  if (!numbersByNum) {
    numbersByNum = new Map();
    for (const [n, lat, lng] of gz<{ points: Array<[string, number, number]> }>('house-numbers-wy.json.gz').points) {
      if (!numbersByNum.has(n)) numbersByNum.set(n, []);
      numbersByNum.get(n)!.push({ lat, lng });
    }
  }
  return numbersByNum;
}

let osm: OsmPlace[] | null = null;
export function osmPlaces(): OsmPlace[] {
  if (!osm) {
    osm = gz<{ places: Array<[string | null, string | null, number, number]> }>('osm-places-wy.json.gz').places.map(
      ([name, address, lat, lng]) => ({ name, address, lat, lng })
    );
  }
  return osm;
}

export interface WyLocation {
  lat: number;
  lng: number;
  precision: 'rooftop' | 'address';
  via: string;
}

/**
 * Locate a street address near a town using every Wyoming source, most
 * trusted first: government address point, assessor parcel, house-number
 * point + parcel street, OpenStreetMap tagged address. Null when none of them
 * confirms it. Throws when a network lookup fails (unread is not "not found").
 */
export async function locateWyAddress(street: string, anchor: { lat: number; lng: number }): Promise<WyLocation | null> {
  const want = canonStreet(street);
  if (!want) return null;
  const near = <T extends { lat: number; lng: number }>(xs: T[]) => xs.filter((p) => distanceMeters(anchor, p) / 1000 <= MAX_KM);

  const point = decideParcel(street, anchor, near(addressPointsByNumber().get(want.num) ?? []), { maxAcres: 1, maxKm: MAX_KM, clusterMeters: 150 });
  if (point.kind === 'match') return { lat: point.lat, lng: point.lng, precision: 'rooftop', via: 'address point ' + point.matched };

  const parcel = decideParcel(street, anchor, await parcelsNear(want.num, anchor, want.name.split(' ')[0] ?? null));
  if (parcel.kind === 'match') return { lat: parcel.lat, lng: parcel.lng, precision: 'address', via: 'parcel ' + parcel.matched };

  const candidates = near(houseNumberPoints().get(want.num) ?? []);
  if (candidates.length > 0 && candidates.length <= 40) {
    const pts: NumberPoint[] = [];
    for (const c of candidates) pts.push({ ...c, parcelAddresses: await parcelAddressesAt(c.lat, c.lng) });
    const hn = decideHouseNumber(street, pts);
    if (hn.kind === 'match') return { lat: hn.lat, lng: hn.lng, precision: 'address', via: 'house-number point in parcel ' + hn.via };
  }

  const o = decideOsm({ name: '', address: street, anchor, chainInTown: true }, osmPlaces());
  if (o.kind === 'address') return { lat: o.lat, lng: o.lng, precision: 'address', via: 'OSM ' + o.matched };
  return null;
}

// ---- OpenStreetMap address search (Nominatim), last resort ---------------

const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
const NOMINATIM_DELAY_MS = 1150; // public usage policy: at most 1 request/s
let lastNominatim = 0;

interface NominatimHit {
  lat: string;
  lon: string;
  address?: { house_number?: string; road?: string; city?: string; town?: string; village?: string; state?: string };
}

/**
 * One structured OpenStreetMap address search. Accepted only when OSM has
 * that exact house number on the same street (directional/type agree where
 * both give one), in Wyoming, within 25 km of the town. Several hits must
 * sit together. Throws when the search cannot be read.
 */
export async function nominatimAddress(street: string, city: string, anchor: { lat: number; lng: number }): Promise<WyLocation | null> {
  const want = canonStreet(street);
  if (!want) return null;
  const wait = lastNominatim + NOMINATIM_DELAY_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastNominatim = Date.now();
  const params = new URLSearchParams({
    street: street.replace(/\s+(STE|SUITE|UNIT|APT|#)\s*\S+$/i, ''),
    city,
    state: 'Wyoming',
    countrycodes: 'us',
    format: 'jsonv2',
    addressdetails: '1',
    limit: '5',
  });
  const resp = await fetch(`${NOMINATIM}?${params}`, {
    headers: { 'User-Agent': 'DineSafeSD/1.0 (health-inspection-app)' },
    signal: AbortSignal.timeout(30_000),
  });
  if (!resp.ok) throw new Error('OpenStreetMap search returned HTTP ' + resp.status);
  const hits = (await resp.json()) as NominatimHit[];
  const fits = (a: string, b: string) => a === b || a === '' || b === '';
  const good = hits
    .filter((h) => h.address?.house_number && h.address?.road && (h.address.state ?? '') === 'Wyoming')
    .filter((h) => {
      const s = canonStreet(`${h.address!.house_number!.split(/[;,]/)[0]} ${h.address!.road}`);
      return !!s && s.num === want.num && s.name === want.name && fits(s.dir, want.dir) && fits(s.type, want.type);
    })
    .map((h) => ({ lat: Number(h.lat), lng: Number(h.lon), label: `${h.address!.house_number} ${h.address!.road}` }))
    .filter((p) => distanceMeters(anchor, p) / 1000 <= MAX_KM);
  if (good.length === 0) return null;
  if (good.some((p) => distanceMeters(good[0], p) > 150)) return null;
  return { lat: good[0].lat, lng: good[0].lng, precision: 'address', via: 'OSM address search ' + good[0].label };
}
