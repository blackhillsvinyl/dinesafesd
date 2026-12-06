import 'dotenv/config';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR, store } from '../lib/store.js';
import { townAnchor } from '../lib/town-anchors.js';
import { takeState } from '../lib/portal-parsing.js';

/**
 * Move every record without a verified location to its town anchor
 * (precision 'city'), and repair street words the portal left in the city
 * field. Verified pins (rooftop/address) are never touched. No source
 * requests. Usage: tsx src/jobs/apply-town-anchors.ts --state=wy
 */
const { state } = takeState(process.argv.slice(2));
const STATE = state.toUpperCase();

const index = JSON.parse(readFileSync(path.join(DATA_DIR, 'index.json'), 'utf8')) as {
  restaurants: Array<{ id: string; state: string; geo_precision: string | null }>;
};

let moved = 0;
let unchanged = 0;
const unknown = new Map<string, number>();
for (const row of index.restaurants) {
  if (row.state !== STATE) continue;
  if (row.geo_precision === 'rooftop' || row.geo_precision === 'address') continue;
  const r = store.getRestaurant(row.id);
  if (!r) continue;
  const anchor = townAnchor(STATE, r.city);
  if (!anchor) {
    unknown.set(r.city, (unknown.get(r.city) ?? 0) + 1);
    continue;
  }
  const address = anchor.addressPrefix ? `${r.address} ${anchor.addressPrefix}` : r.address;
  if (
    r.latitude === anchor.lat &&
    r.longitude === anchor.lng &&
    r.geo_precision === 'city' &&
    r.city === anchor.name &&
    r.address === address
  ) {
    unchanged++;
    continue;
  }
  store.upsertRestaurant({
    external_id: r.id,
    name: r.name,
    address,
    city: anchor.name,
    state: r.state,
    zip_code: r.zip_code,
    phone: r.phone,
    latitude: anchor.lat,
    longitude: anchor.lng,
    source: r.source,
    geo_precision: 'city',
    source_address: r.source_address,
  });
  moved++;
}

const { restaurantsWritten } = store.save();
console.log(`${STATE}: moved ${moved} record(s) to their town, ${unchanged} already there, wrote ${restaurantsWritten} file(s)`);
if (unknown.size) {
  console.log(`No town anchor for ${[...unknown.values()].reduce((a, b) => a + b, 0)} record(s):`);
  for (const [city, n] of [...unknown].sort((a, b) => b[1] - a[1])) console.log(`  ${n}  ${city}`);
}
