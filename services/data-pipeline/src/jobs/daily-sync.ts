import 'dotenv/config';
import { store } from '../lib/store.js';
import { SafeFoodPortalSource } from '../sources/safefood-portal.js';
import { SD_PORTAL, WY_PORTAL, type PortalConfig } from '../sources/portal-configs.js';
import { syncSiouxFalls, sweepsRunRecord } from './sync-sioux-falls.js';
import { dohRunRecord } from '../lib/run-record.js';
import { takeState } from '../lib/portal-parsing.js';
import { LOCAL_DEPARTMENTS, LOCAL_DEPARTMENTS_ENABLED } from '../sources/my-health-department.js';
import { runLocalDepartment } from './sync-local-departments.js';

/**
 * Daily sync of one state's sources (`--state=sd` by default, or `--state=wy`).
 *
 * Runs each source independently — one failing doesn't abort the other —
 * records each source's outcome in index.json (success, partial, or failure;
 * the site tells visitors when a source could not be fully read), saves the
 * store, and exits non-zero unless every source fully succeeded.
 */

async function runPortal(portal: PortalConfig, full: boolean): Promise<boolean> {
  let pipeline: SafeFoodPortalSource;
  if (full) {
    console.log(`\n========== ${portal.agency} (statewide, full history) ==========`);
    pipeline = new SafeFoodPortalSource({ mode: 'full' }, portal);
  } else {
    console.log(`\n========== ${portal.agency} (statewide, last 7 days) ==========`);
    const endDate = new Date();
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - 7);
    pipeline = new SafeFoodPortalSource({ mode: 'incremental', dateRange: { start: startDate, end: endDate } }, portal);
  }

  try {
    await pipeline.initialize();
    const failed = await pipeline.syncAll();
    const run = dohRunRecord(pipeline.getStats(), failed);
    store.recordRun(portal.sourceId, run);
    return run.status === 'success';
  } catch (error) {
    console.error(`${portal.agency} sync failed:`, error);
    store.recordRun(portal.sourceId, {
      status: 'failure',
      restaurants_upserted: null,
      inspections_upserted: null,
      error: String(error),
    });
    return false;
  } finally {
    await pipeline.close();
  }
}

async function runSweeps(allDetails: boolean): Promise<boolean> {
  console.log('\n========== Sioux Falls SWEEPS ==========');

  try {
    const stats = await syncSiouxFalls({ allDetails });
    const run = sweepsRunRecord(stats);
    store.recordRun('sf_sweeps', run);
    return run.status === 'success';
  } catch (error) {
    console.error('Sioux Falls SWEEPS sync failed:', error);
    store.recordRun('sf_sweeps', {
      status: 'failure',
      restaurants_upserted: null,
      inspections_upserted: null,
      error: String(error),
    });
    return false;
  }
}

async function main() {
  const { state, rest } = takeState(process.argv.slice(2));
  // `--full`: statewide full history (and, for SD, every SWEEPS detail page).
  const full = rest.includes('--full');
  const allDetails = full || rest.includes('--all-details');
  console.log('Starting ' + (full ? 'FULL' : 'daily') + ' ' + state.toUpperCase() + ' sync at ' + new Date().toISOString());

  const results: Array<[string, boolean]> = [];
  if (state === 'wy') {
    results.push([WY_PORTAL.agency, await runPortal(WY_PORTAL, full)]);
    // Local health departments publish on their own platform
    // The local departments' site refuses requests from GitHub's runners
    // (403 on the first request, 2026-12-07). They are read from the
    // always-on machine instead (npm run sync:local); CI does not retry them.
    if (LOCAL_DEPARTMENTS_ENABLED && process.env.GITHUB_ACTIONS !== 'true') {
      for (const dept of LOCAL_DEPARTMENTS) results.push([dept.agency, await runLocalDepartment(dept, full)]);
    }
  } else {
    results.push(['SD DOH', await runPortal(SD_PORTAL, full)]);
    results.push(['Sioux Falls SWEEPS', await runSweeps(allDetails)]);
  }

  const { restaurantsWritten } = store.save();

  console.log('\n========== DAILY SYNC RESULT ==========');
  for (const [name, ok] of results) console.log(name + ': ' + (ok ? 'success' : 'INCOMPLETE OR FAILED'));
  console.log('Restaurant files written: ' + restaurantsWritten);
  console.log('Finished at ' + new Date().toISOString());

  if (results.some(([, ok]) => !ok)) process.exit(1);
}

main();
