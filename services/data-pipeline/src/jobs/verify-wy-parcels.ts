import 'dotenv/config';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR, store } from '../lib/store.js';
import { canonStreet, decideParcel, ringCentroid, type ParcelCandidate } from '../lib/parcel-match.js';

/**
 * Wyoming location verification: give a record a map pin when its street
 * address matches exactly one county-assessor parcel near its town.
 *
 * Source: Wyoming Office of State Lands statewide parcels (county assessor
 * data). The situs address has no city or ZIP, so each lookup is limited to a
 * box around the record's town anchor, and lib/parcel-match.ts applies the
 * guards. A match is stored with precision 'address' (parcel center, not a
 * rooftop). Verified pins are never moved; everything refused stays at its
 * town with no pin, and is listed in docs/geo-unresolved-wy.md.
 *
 * Usage: tsx src/jobs/verify-wy-parcels.ts [--dry] [--limit=N]
 */
const PARCELS = 'https://gis2.statelands.wyo.gov/arcgis/rest/services/oslisde/Parcels2025/MapServer/0/query';
const BOX_LAT = 0.25; // ~28 km
const BOX_LNG = 0.35; // ~28 km at Wyoming's latitude
const PAUSE_MS = 150;

const dry = process.argv.includes('--dry');
// Addresses already looked up and refused are skipped unless they change
// (or --all is given), so the daily run does not re-query the same ones.
const all = process.argv.includes('--all');
const TRIED_FILE = path.join(DATA_DIR, 'parcel-tried.json');
const limit = Number(process.argv.find((a) => a.startsWith('--limit='))?.split('=')[1] ?? Infinity);

interface Feature {
  attributes: { locationad: string | null; landgrossa: number | null };
  geometry?: { rings: number[][][] };
}

async function parcelsNear(num: string, anchor: { lat: number; lng: number }, streetWord: string | null): Promise<ParcelCandidate[]> {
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

async function main() {
  const index = JSON.parse(readFileSync(path.join(DATA_DIR, 'index.json'), 'utf8')) as {
    restaurants: Array<{ id: string; state: string; geo_precision: string | null }>;
  };
  const tried: Record<string, string> = (() => {
    try {
      return JSON.parse(readFileSync(TRIED_FILE, 'utf8'));
    } catch {
      return {};
    }
  })();
  const todo = index.restaurants.filter(
    (r) => r.state === 'WY' && r.geo_precision === 'city' && (all || tried[r.id] !== (r as { source_address?: string | null }).source_address)
  );
  console.log(`Wyoming records at their town with no pin: ${todo.length}${dry ? ' (dry run)' : ''}`);

  const counts: Record<string, number> = {};
  const unresolved: string[] = [];
  let failed = 0;
  let inARow = 0;
  let stopped = false;
  let done = 0;
  for (const row of todo) {
    if (done >= limit || stopped) break;
    done++;
    const r = store.getRestaurant(row.id);
    if (!r) continue;
    const num = r.address.trim().match(/^(\d+)[A-Za-z]?\s/)?.[1];
    let decision: ReturnType<typeof decideParcel>;
    if (!num) {
      decision = { kind: 'none', detail: 'no house number in the address' };
    } else {
      try {
        decision = decideParcel(r.address, { lat: r.latitude, lng: r.longitude }, await parcelsNear(num, { lat: r.latitude, lng: r.longitude }, canonStreet(r.address)?.name.split(' ')[0] ?? null));
      } catch (e) {
        failed++;
        if (++inARow >= 5) {
          console.error('  The parcel service failed 5 times in a row (likely down); stopping this pass. Remaining records are tried next run.');
          stopped = true;
        }
        console.error(`  parcel lookup failed for ${r.name} (${r.address}, ${r.city}): ${String(e).slice(0, 100)}`);
        continue;
      }
      inARow = 0;
      await new Promise((res) => setTimeout(res, PAUSE_MS));
    }
    counts[decision.kind] = (counts[decision.kind] ?? 0) + 1;
    if (decision.kind === 'match') {
      if (dry) console.log(`  ${r.name} | ${r.address}, ${r.city} -> ${decision.matched}${decision.relaxed ? ' (relaxed)' : ''} @ ${decision.lat.toFixed(5)},${decision.lng.toFixed(5)}`);
      else {
        store.upsertRestaurant({
          external_id: r.id, name: r.name, address: r.address, city: r.city, state: r.state,
          zip_code: r.zip_code, phone: r.phone, latitude: decision.lat, longitude: decision.lng,
          source: r.source, geo_precision: 'address', source_address: r.source_address,
        });
      }
    } else {
      unresolved.push(`| ${r.name} | ${r.address} | ${r.city} | ${decision.kind}: ${decision.detail} |`);
      tried[r.id] = r.source_address ?? '';
    }
    if (!dry && done % 250 === 0) {
      store.save();
      console.log(`  ...${done}/${todo.length}`, JSON.stringify(counts));
    }
  }

  if (!dry) {
    writeFileSync(TRIED_FILE, JSON.stringify(tried) + '\n');
    const { restaurantsWritten } = store.save();
    console.log(`Wrote ${restaurantsWritten} file(s)`);
  }
  console.log('Result:', JSON.stringify(counts), '| lookups failed:', failed);
  // A failed lookup is an unread parcel list, not "no parcel": report it
  if (failed > 0) process.exitCode = 1;
}

main();
