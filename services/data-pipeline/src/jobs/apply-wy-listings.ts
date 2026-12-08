import 'dotenv/config';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR, store } from '../lib/store.js';
import { townAnchor } from '../lib/town-anchors.js';
import { canonStreet, distanceMeters } from '../lib/parcel-match.js';
import { locateWyAddress, nominatimAddress } from '../lib/wy-geo.js';

/**
 * Apply Wyoming listing research (results-*.jsonl from the listing agents) to
 * records still without a verified location. Same guardrails as every other
 * placement path; nothing an agent says is taken on its own:
 *
 *  1. The listed street address is checked against government address points,
 *     assessor parcels, house-number points and OpenStreetMap near the
 *     record's town (lib/wy-geo.ts). A confirmed address is pinned there.
 *  2. Otherwise listing coordinates are used only when a page stated them
 *     (coord_source), confidence is high or medium, and they sit within 25 km
 *     (high: 40 km — rural lodges and camps) of the record's town.
 *  3. Low confidence, skipped, or failing both: not written, listed in the
 *     report.
 *
 * Usage: tsx src/jobs/apply-wy-listings.ts <dir with results-*.jsonl> [--dry]
 */
interface Result {
  id: string;
  found_name?: string;
  street_address?: string | null;
  city?: string | null;
  lat?: number | null;
  lng?: number | null;
  coord_source?: string | null;
  source_url?: string;
  confidence?: string;
  note?: string;
  skipped?: string;
}

const dir = process.argv[2];
const dry = process.argv.includes('--dry');
// --osm-search: also try OpenStreetMap's address search (1 request/s) for
// listing addresses no local source confirms.
const osmSearch = process.argv.includes('--osm-search');
if (!dir) throw new Error('usage: apply-wy-listings <dir with results-*.jsonl> [--dry]');

async function main() {
  const results = new Map<string, Result>();
  for (const f of readdirSync(dir).filter((f) => /^results-(r[23]-)?\d+\.jsonl$/.test(f)).sort()) {
    for (const line of readFileSync(path.join(dir, f), 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        const r = JSON.parse(line) as Result;
        if (r.id) results.set(r.id, r); // a later line for the same id wins
      } catch {
        console.warn(`  unreadable line in ${f}: ${line.slice(0, 80)}`);
      }
    }
  }
  const counts: Record<string, number> = {};
  const report: string[] = [];
  const bump = (k: string) => (counts[k] = (counts[k] ?? 0) + 1);
  type Placement = { r: NonNullable<ReturnType<typeof store.getRestaurant>>; res: Result; placed: { lat: number; lng: number; precision: 'rooftop' | 'address'; via: string } };
  const placements: Placement[] = [];

  for (const res of results.values()) {
    const r = store.getRestaurant(res.id);
    if (!r || r.state !== 'WY') { bump('unknown-id'); continue; }
    if (r.geo_precision === 'rooftop' || r.geo_precision === 'address') { bump('already-pinned'); continue; }
    if (res.skipped) { bump('skipped'); report.push(`| ${r.name} | ${r.city} | not found: ${res.skipped} |`); continue; }
    if (res.confidence !== 'high' && res.confidence !== 'medium') {
      bump('low-confidence');
      report.push(`| ${r.name} | ${r.city} | low confidence: ${res.note ?? ''} |`);
      continue;
    }
    // A mobile unit has no fixed location to pin, whatever its base is
    if (/\bmobile\b|\(VIN\b/i.test(`${r.name} ${r.address}`)) {
      bump('mobile-unit');
      report.push(`| ${r.name} | ${r.city} | mobile unit: no fixed location |`);
      continue;
    }
    const anchor = townAnchor('WY', r.city);
    if (!anchor) { bump('no-town'); continue; }

    // Medium confidence means the address or phone could not be confirmed.
    // If the listing's street then contradicts the record's, it may be a
    // different place: refused. (High confidence matched name + address or
    // phone, so a corrected number there is trusted.)
    if (res.confidence === 'medium' && res.street_address) {
      const rec = canonStreet(r.address);
      const words = (s: string) => s.toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !/^\d+$/.test(w));
      const lst = canonStreet(res.street_address);
      const numberConflict = rec && lst && rec.num !== lst.num;
      const lDir = res.street_address.trim().match(/^(?:\d+\s+)?([NSEW])(?:\.|\s|ORTH|OUTH|AST|EST)/i)?.[1]?.toUpperCase();
      const dirConflict = !!(rec?.dir && lDir && lDir !== rec.dir);
      const streetConflict = rec && !words(res.street_address).some((w) => rec.name.split(' ').includes(w));
      if (numberConflict || streetConflict || dirConflict) {
        bump('medium-address-conflict');
        report.push(`| ${r.name} | ${r.city} | listing address ${res.street_address} contradicts the record (${r.address}) |`);
        continue;
      }
    }

    let placed: { lat: number; lng: number; precision: 'rooftop' | 'address'; via: string } | null = null;
    if (res.street_address) {
      try {
        placed = await locateWyAddress(res.street_address, anchor);
        if (!placed && osmSearch) placed = await nominatimAddress(res.street_address, anchor.name, anchor);
      } catch (e) {
        bump('lookup-failed');
        report.push(`| ${r.name} | ${r.city} | lookup failed: ${String(e).slice(0, 60)} |`);
        continue;
      }
    }
    // Coordinates from a map *search* link are a third party geocoding the
    // address, not a listing for this place: not used.
    const searchLink = /search|query=|maps\?q=/i.test(String(res.coord_source ?? ''));
    if (!placed && typeof res.lat === 'number' && typeof res.lng === 'number' && res.coord_source && !searchLink) {
      const km = distanceMeters(anchor, { lat: res.lat, lng: res.lng }) / 1000;
      const limit = res.confidence === 'high' ? 40 : 25;
      if (km <= limit) placed = { lat: res.lat, lng: res.lng, precision: 'address', via: `listing coordinates (${res.coord_source})` };
      else {
        bump('coords-too-far');
        report.push(`| ${r.name} | ${r.city} | listing coordinates ${km.toFixed(0)} km from town |`);
        continue;
      }
    }
    if (!placed) {
      bump('unconfirmed');
      report.push(`| ${r.name} | ${r.city} | listing address ${res.street_address ?? '(none)'} not confirmed by any map source |`);
      continue;
    }
    placements.push({ r, res, placed });
  }

  // Three or more different places landing on one point means the research
  // found a shared address (a campus or base postal address), not each
  // building: none of them is placed.
  const pile = (a: Placement) =>
    placements.filter((b) => b.r.address !== a.r.address && distanceMeters(a.placed, b.placed) < 30).length + 1;
  for (const p of placements) {
    const { r, res, placed } = p;
    if (pile(p) >= 3) {
      bump('shared-point');
      report.push(`| ${r.name} | ${r.city} | listing gives a shared address (several places on one point) |`);
      continue;
    }
    bump(placed.via.startsWith('listing') ? 'placed-by-listing-coords' : 'placed-by-confirmed-address');
    if (dry) {
      console.log(`  [${res.confidence}] ${r.name} | ${r.address}, ${r.city} -> ${res.street_address ?? ''} via ${placed.via} @ ${placed.lat.toFixed(5)},${placed.lng.toFixed(5)}`);
      continue;
    }
    store.upsertRestaurant({
      external_id: r.id, name: r.name, address: r.address, city: r.city, state: r.state, zip_code: r.zip_code,
      phone: r.phone, latitude: placed.lat, longitude: placed.lng, source: r.source, geo_precision: placed.precision,
      source_address: r.source_address,
    });
  }
  if (!dry) {
    console.log(`Wrote ${store.save().restaurantsWritten} file(s)`);
    writeFileSync(path.join(dir, 'apply-report.md'), '| Name | City | Why not placed |\n|---|---|---|\n' + report.sort().join('\n') + '\n');
  }
  console.log('Result:', JSON.stringify(counts));
}

main();
