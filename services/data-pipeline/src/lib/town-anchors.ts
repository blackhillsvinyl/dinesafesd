/**
 * Town anchors: the position of a named place, used for records whose exact
 * location has not been verified. A record at its town anchor carries
 * geo_precision 'city' — it gets no pin, but the map can open on the right
 * town.
 *
 * Source: OpenStreetMap place nodes (city/town/village/hamlet/locality),
 * one-time Overpass extract per state in src/data/<state>-places.json, keyed
 * by the place name with everything but letters and digits removed. A name
 * shared by two places of the same rank is left out (ambiguous).
 * Re-pull: [out:json];area["ISO3166-2"="US-WY"]->.a;
 *          node[place~"^(city|town|village|hamlet|locality)$"](area.a);out;
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface TownAnchor {
  /** The place's name as mapped (proper case). */
  name: string;
  lat: number;
  lng: number;
  /** Words in front of the place name that belong to the street address. */
  addressPrefix: string;
}

type Places = Record<string, { name: string; lat: number; lng: number }>;

const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const cache = new Map<string, Places | null>();

function placesFor(state: string): Places | null {
  const key = state.toLowerCase();
  if (!cache.has(key)) {
    try {
      cache.set(key, JSON.parse(readFileSync(path.resolve(moduleDir, `../data/${key}-places.json`), 'utf8')) as Places);
    } catch {
      cache.set(key, null);
    }
  }
  return cache.get(key) ?? null;
}

const EXPAND: Record<string, string> = { mt: 'mountain', ft: 'fort', st: 'saint' };

function squash(words: string[]): string {
  return words.join('').replace(/[^a-z0-9]+/g, '');
}

/**
 * Find the town a source "city" value names. The portal sometimes leaves the
 * tail of the street in the city ("RD STE 108 GILLETTE"), so the longest
 * trailing run of words that names a place wins and the rest is handed back
 * as addressPrefix. Abbreviations (MT. VIEW, FT BRIDGER) and joined names
 * (LAGRANGE, PINEHAVEN) match their mapped spelling.
 */
export function townAnchor(state: string, city: string, places: Places | null = placesFor(state)): TownAnchor | null {
  if (!places) return null;
  // "MT.VIEW" -> "MT VIEW"
  const original = city.replace(/\./g, '. ').trim().split(/\s+/).filter(Boolean);
  const words = original.map((w) => w.toLowerCase().replace(/[^a-z0-9]+/g, ''));
  for (let start = 0; start < words.length; start++) {
    const tail = words.slice(start);
    if (tail.some((w) => !w)) continue;
    const candidates = [squash(tail), squash(tail.map((w, i) => (i === 0 ? EXPAND[w] ?? w : w)))];
    for (const key of candidates) {
      const hit = places[key];
      if (hit) return { ...hit, addressPrefix: original.slice(0, start).join(' ') };
    }
  }
  return null;
}
