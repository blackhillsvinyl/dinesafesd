import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATA_DIR, store } from '../lib/store.js';
import { canonStreet, distanceMeters } from '../lib/parcel-match.js';
import { decideHouseNumber, type NumberPoint } from '../lib/house-number-match.js';
import { townAnchor } from '../lib/town-anchors.js';

/**
 * Wyoming location verification for counties whose maps publish house-number
 * points without street names (Park, Johnson, Platte, Big Horn, Sublette,
 * Carbon): committed extract src/data/house-numbers-wy.json.gz. Each point
 * with our house number near our town is checked against the assessor parcel
 * it falls in (statewide State Lands parcels) for our street; see
 * lib/house-number-match.ts. A match is precision 'address'.
 *
 * Usage: tsx src/jobs/verify-wy-numbers.ts [--dry]
 */
const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const dry = process.argv.includes('--dry');
const PARCELS = 'https://gis2.statelands.wyo.gov/arcgis/rest/services/oslisde/Parcels2025/MapServer/0/query';
const MAX_KM = 25;

const raw = JSON.parse(gunzipSync(readFileSync(path.resolve(moduleDir, '../data/house-numbers-wy.json.gz'))).toString('utf8')) as {
  points: Array<[string, number, number]>;
};
const byNum = new Map<string, Array<{ lat: number; lng: number }>>();
for (const [n, lat, lng] of raw.points) {
  if (!byNum.has(n)) byNum.set(n, []);
  byNum.get(n)!.push({ lat, lng });
}

async function parcelAddressesAt(lat: number, lng: number): Promise<string[]> {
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

async function main() {
  const index = JSON.parse(readFileSync(path.join(DATA_DIR, 'index.json'), 'utf8')) as {
    restaurants: Array<{ id: string; state: string; geo_precision: string | null }>;
  };
  const counts: Record<string, number> = {};
  let failed = 0;
  let inARow = 0;
  let stopped = false;
  for (const row of index.restaurants) {
    if (stopped) break;
    if (row.state !== 'WY' || row.geo_precision === 'rooftop' || row.geo_precision === 'address') continue;
    const r = store.getRestaurant(row.id);
    if (!r) continue;
    const anchor = townAnchor('WY', r.city);
    const num = canonStreet(r.address)?.num;
    if (!anchor || !num) continue;
    const near = (byNum.get(num) ?? []).filter((p) => distanceMeters(anchor, p) / 1000 <= MAX_KM);
    if (near.length === 0) {
      counts['no-point'] = (counts['no-point'] ?? 0) + 1;
      continue;
    }
    let points: NumberPoint[];
    try {
      points = [];
      for (const p of near) {
        points.push({ ...p, parcelAddresses: await parcelAddressesAt(p.lat, p.lng) });
        await new Promise((res) => setTimeout(res, 150));
      }
    } catch (e) {
      failed++;
      if (++inARow >= 5) {
        console.error('  The parcel service failed 5 times in a row (likely down); stopping this pass. Remaining records are tried next run.');
        stopped = true;
      }
      console.error(`  parcel lookup failed for ${r.name}: ${String(e).slice(0, 100)}`);
      continue;
    }
    inARow = 0;
    const d = decideHouseNumber(r.address, points);
    counts[d.kind] = (counts[d.kind] ?? 0) + 1;
    if (d.kind !== 'match') continue;
    if (dry) {
      console.log(`  ${r.name} | ${r.address}, ${r.city} -> point in parcel ${d.via} @ ${d.lat.toFixed(5)},${d.lng.toFixed(5)}`);
      continue;
    }
    store.upsertRestaurant({
      external_id: r.id, name: r.name, address: r.address, city: r.city, state: r.state, zip_code: r.zip_code,
      phone: r.phone, latitude: d.lat, longitude: d.lng, source: r.source, geo_precision: 'address',
      source_address: r.source_address,
    });
  }
  if (!dry) console.log(`Wrote ${store.save().restaurantsWritten} file(s)`);
  console.log('Result:', JSON.stringify(counts), '| lookups failed:', failed);
  if (failed) process.exitCode = 1;
}

main();
