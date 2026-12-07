import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { store } from '../lib/store.js';
import { SafeFoodPortalSource } from '../sources/safefood-portal.js';
import { portalForState } from '../sources/portal-configs.js';
import { takeState } from '../lib/portal-parsing.js';

/**
 * Re-read specific establishments that a run could not fully read, using the
 * portal's name search inside their county. With a date, only that day is
 * searched (the inspection whose details were missing); without one, all
 * published years are.
 *
 * Usage: tsx src/jobs/retry-records.ts --state=wy <list.json>
 *   list.json: [{ "county": "Washakie", "name": "MAVERIK #166", "date": "2026-09-02" }, ...]
 */
const { state, rest } = takeState(process.argv.slice(2));
const list = JSON.parse(readFileSync(rest[0], 'utf8')) as Array<{ county: string; name: string; date?: string }>;
const portal = portalForState(state);

async function main() {
  const stillFailing: string[] = [];
  for (const item of list) {
    const day = item.date ? new Date(item.date + 'T12:00:00') : null;
    const source = new SafeFoodPortalSource(
      day
        ? { mode: 'incremental', counties: [item.county], establishmentName: item.name, dateRange: { start: day, end: day } }
        : { mode: 'full', counties: [item.county], establishmentName: item.name },
      portal
    );
    console.log(`\n=== ${item.name} (${item.county}${item.date ? ', ' + item.date : ', all years'}) ===`);
    try {
      await source.initialize();
      const failed = await source.syncAll();
      const problems = [...failed.failedCounties.map((c) => `county ${c}`), ...failed.failedRecords];
      if (problems.length) stillFailing.push(`${item.name}: ${problems.join('; ')}`);
      else if (source.getStats().restaurants === 0 && source.getStats().heldBack === 0) stillFailing.push(`${item.name}: not found by name search`);
    } catch (e) {
      stillFailing.push(`${item.name}: ${String(e).slice(0, 120)}`);
    } finally {
      await source.close();
    }
    store.save();
  }
  console.log(`\nRetried ${list.length}; still not fully read: ${stillFailing.length}`);
  for (const s of stillFailing) console.log('  ' + s);
  if (stillFailing.length) process.exitCode = 1;
}

main();
