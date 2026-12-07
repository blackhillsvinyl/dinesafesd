import 'dotenv/config';
import { store } from '../lib/store.js';
import { LOCAL_DEPARTMENTS, LOCAL_DEPARTMENTS_ENABLED, MyHealthDepartmentSource, RefusedError, type LocalDepartment } from '../sources/my-health-department.js';
import { dohRunRecord } from '../lib/run-record.js';

/**
 * Wyoming local health departments (Cheyenne-Laramie, Casper-Natrona, Teton).
 * Each department runs independently and records its own outcome.
 *
 * Usage: tsx src/jobs/sync-local-departments.ts [--full] [slug-or-source-id,...]
 *   e.g. tsx src/jobs/sync-local-departments.ts --full tetonwy
 */
/** Set once the site refuses a request; later departments in the run are skipped. */
let refused: string | null = null;

export async function runLocalDepartment(dept: LocalDepartment, full: boolean): Promise<boolean> {
  if (refused) {
    console.error(`${dept.agency}: skipped — the site refused requests earlier in this run (${refused})`);
    store.recordRun(dept.sourceId, { status: 'failure', restaurants_upserted: null, inspections_upserted: null, error: 'skipped: ' + refused });
    return false;
  }
  console.log(`\n========== ${dept.agency} (${full ? 'all published history' : 'last 7 days'}) ==========`);
  const source = new MyHealthDepartmentSource(dept, { full });
  try {
    const failed = await source.sync();
    const stats = source.getStats();
    console.log(`Restaurants: ${stats.restaurants}  Inspections: ${stats.inspections}  Violations: ${stats.violations}  Other programs skipped: ${stats.skippedOtherPrograms}`);
    const run = dohRunRecord(stats, { failedCounties: [], failedRecords: failed.failedRecords });
    store.recordRun(dept.sourceId, run);
    return run.status === 'success';
  } catch (error) {
    // The list could not be read (refused, captcha, outage): what was read
    // before the failure is still saved by the caller.
    if (error instanceof RefusedError) refused = error.message;
    console.error(`${dept.agency} sync failed:`, error);
    store.recordRun(dept.sourceId, {
      status: 'failure',
      restaurants_upserted: null,
      inspections_upserted: null,
      error: String(error),
    });
    return false;
  }
}

async function main() {
  if (!LOCAL_DEPARTMENTS_ENABLED) {
    console.error('Local health departments are switched off (LOCAL_DEPARTMENTS_ENABLED in sources/my-health-department.ts): the site blocks automated access.');
    process.exit(1);
  }
  const args = process.argv.slice(2);
  const full = args.includes('--full');
  const wanted = args
    .filter((a) => !a.startsWith('--'))
    .join(',')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const depts = wanted.length
    ? LOCAL_DEPARTMENTS.filter((d) => wanted.includes(d.slug) || wanted.includes(d.sourceId))
    : LOCAL_DEPARTMENTS;
  if (depts.length === 0) {
    console.error('No such department. Known: ' + LOCAL_DEPARTMENTS.map((d) => d.slug).join(', '));
    process.exit(1);
  }
  let ok = true;
  for (const dept of depts) {
    ok = (await runLocalDepartment(dept, full)) && ok;
    const { restaurantsWritten } = store.save();
    console.log(`Saved ${restaurantsWritten} restaurant file(s)`);
  }
  if (!ok) process.exit(1);
}

// Only when run directly (daily-sync imports runLocalDepartment)
if (process.argv[1]?.endsWith('sync-local-departments.ts')) main();
