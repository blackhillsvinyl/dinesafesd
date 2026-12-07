import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATA_DIR, store } from '../lib/store.js';
import { canonStreet, decideParcel, distanceMeters, type ParcelCandidate } from '../lib/parcel-match.js';
import { townAnchor } from '../lib/town-anchors.js';

/**
 * Wyoming location verification: government address points (E911 / site
 * addresses). Committed extract src/data/address-points-wy.json.gz, built
 * from the USDOT National Address Database (Wyoming county contributions)
 * and county/city layers (Gillette, City of Laramie, Sheridan, Carbon, Hot
 * Springs and Weston counties; Goshen County parcel situs). Same matching
 * rules as the parcel pass (lib/parcel-match.ts), limited to points within
 * 25 km of the record's town. A match is a building's own address point:
 * precision 'rooftop'.
 *
 * Usage: tsx src/jobs/verify-wy-points.ts [--dry]
 */
const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const dry = process.argv.includes('--dry');
const MAX_KM = 25;

const raw = JSON.parse(gunzipSync(readFileSync(path.resolve(moduleDir, '../data/address-points-wy.json.gz'))).toString('utf8')) as {
  points: Array<[string, number, number]>;
};
// Index by house number: a record only ever compares against its own number
const byNum = new Map<string, ParcelCandidate[]>();
for (const [address, lat, lng] of raw.points) {
  const num = canonStreet(address)?.num;
  if (!num) continue;
  if (!byNum.has(num)) byNum.set(num, []);
  byNum.get(num)!.push({ address, acres: 0, lat, lng });
}

const index = JSON.parse(readFileSync(path.join(DATA_DIR, 'index.json'), 'utf8')) as {
  restaurants: Array<{ id: string; state: string; geo_precision: string | null }>;
};
const counts: Record<string, number> = {};
for (const row of index.restaurants) {
  if (row.state !== 'WY' || row.geo_precision === 'rooftop' || row.geo_precision === 'address') continue;
  const r = store.getRestaurant(row.id);
  if (!r) continue;
  const anchor = townAnchor('WY', r.city);
  const num = canonStreet(r.address)?.num;
  if (!anchor || !num) {
    counts['no-town-or-number'] = (counts['no-town-or-number'] ?? 0) + 1;
    continue;
  }
  const near = (byNum.get(num) ?? []).filter((p) => distanceMeters(anchor, p) / 1000 <= MAX_KM);
  const d = decideParcel(r.address, anchor, near, { maxAcres: 1, maxKm: MAX_KM, clusterMeters: 150 });
  counts[d.kind] = (counts[d.kind] ?? 0) + 1;
  if (d.kind !== 'match') continue;
  if (dry) {
    console.log(`  ${r.name} | ${r.address}, ${r.city} -> ${d.matched}${d.relaxed ? ' (relaxed)' : ''} @ ${d.lat.toFixed(5)},${d.lng.toFixed(5)}`);
    continue;
  }
  store.upsertRestaurant({
    external_id: r.id, name: r.name, address: r.address, city: r.city, state: r.state, zip_code: r.zip_code,
    phone: r.phone, latitude: d.lat, longitude: d.lng, source: r.source, geo_precision: 'rooftop',
    source_address: r.source_address,
  });
}
if (!dry) console.log(`Wrote ${store.save().restaurantsWritten} file(s)`);
console.log('Result:', JSON.stringify(counts));
