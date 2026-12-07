import 'dotenv/config';
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATA_DIR, store } from '../lib/store.js';
import { decideOsm, nameKey, type OsmPlace } from '../lib/osm-match.js';
import { townAnchor } from '../lib/town-anchors.js';

/**
 * Wyoming location verification, second pass: OpenStreetMap places, from the
 * committed extract src/data/osm-places-wy.json.gz (re-pull with the Overpass
 * query in this file's header). Runs after verify:wy-parcels on records that
 * are still at their town. See lib/osm-match.ts for the rules.
 *
 * Re-pull: [out:json][timeout:170];area["ISO3166-2"="US-WY"]->.a;(
 *   nwr["amenity"](area.a); nwr["shop"](area.a); nwr["tourism"](area.a);
 *   nwr["leisure"](area.a); nwr["club"](area.a); nwr["craft"](area.a););out center tags;
 *
 * Usage: tsx src/jobs/verify-wy-osm.ts [--dry]
 */
const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const dry = process.argv.includes('--dry');

const raw = JSON.parse(gunzipSync(readFileSync(path.resolve(moduleDir, '../data/osm-places-wy.json.gz'))).toString('utf8')) as {
  places: Array<[string | null, string | null, number, number]>;
};
const places: OsmPlace[] = raw.places.map(([name, address, lat, lng]) => ({ name, address, lat, lng }));

const index = JSON.parse(readFileSync(path.join(DATA_DIR, 'index.json'), 'utf8')) as {
  restaurants: Array<{ id: string; name: string; city: string; state: string; geo_precision: string | null }>;
};
const wy = index.restaurants.filter((r) => r.state === 'WY');
const perTown = new Map<string, number>();
for (const r of wy) {
  const k = `${nameKey(r.name)}|${r.city.toLowerCase()}`;
  perTown.set(k, (perTown.get(k) ?? 0) + 1);
}

const counts: Record<string, number> = {};
const unresolved: string[] = [];
for (const row of wy) {
  if (row.geo_precision === 'rooftop' || row.geo_precision === 'address') continue;
  const r = store.getRestaurant(row.id);
  if (!r) continue;
  const anchor = townAnchor('WY', r.city);
  if (!anchor) {
    counts['no-town'] = (counts['no-town'] ?? 0) + 1;
    unresolved.push(`| ${r.name} | ${r.address} | ${r.city} | no town anchor |`);
    continue;
  }
  const d = decideOsm(
    { name: r.name, address: r.address, anchor, chainInTown: (perTown.get(`${nameKey(r.name)}|${r.city.toLowerCase()}`) ?? 0) > 1 },
    places
  );
  counts[d.kind] = (counts[d.kind] ?? 0) + 1;
  if (!('lat' in d)) {
    unresolved.push(`| ${r.name} | ${r.address} | ${r.city} | ${d.kind}: ${d.detail} |`);
    continue;
  }
  if (dry) {
    console.log(`  [${d.kind}] ${r.name} | ${r.address}, ${r.city} -> ${d.matched} @ ${d.lat.toFixed(5)},${d.lng.toFixed(5)}`);
    continue;
  }
  store.upsertRestaurant({
    external_id: r.id, name: r.name, address: r.address, city: r.city, state: r.state, zip_code: r.zip_code,
    phone: r.phone, latitude: d.lat, longitude: d.lng, source: r.source, geo_precision: 'address',
    source_address: r.source_address,
  });
}
if (!dry) {
  const { restaurantsWritten } = store.save();
  console.log(`Wrote ${restaurantsWritten} file(s)`);
  writeFileSync(
    path.resolve(DATA_DIR, '../../../../docs/geo-unresolved-wy.md'),
    '# Wyoming records without a verified location\n\n' +
      'Written by `npm run verify:wy-osm` (after `verify:wy-parcels`). These stay at their town with no pin.\n\n' +
      '| Name | Address | City | Why |\n|---|---|---|---|\n' + unresolved.sort().join('\n') + '\n'
  );
}
console.log('Result:', JSON.stringify(counts));
