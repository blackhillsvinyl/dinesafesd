import 'dotenv/config';
import { SafeFoodPortalSource } from '../sources/safefood-portal.js';
import { portalForState } from '../sources/portal-configs.js';
import { store } from '../lib/store.js';
import { dohRunComplete } from '../lib/run-record.js';
import { takeState } from '../lib/portal-parsing.js';

const { state, rest } = takeState(process.argv.slice(2));
const portal = portalForState(state);

// Comma-separated so multi-word names ("Fall River", "Oglala Lakota") survive
// shell tokenization; plain space-separated single-word names still work.
const counties = rest.join(' ').split(',').map((s) => s.trim()).filter(Boolean);

if (counties.length === 0) {
  console.error('Usage: tsx src/jobs/sync-counties.ts [--state=sd|wy] <County1>[,County2,...]');
  console.error('Example: tsx src/jobs/sync-counties.ts "Minnehaha,Fall River"');
  process.exit(1);
}

async function main() {
  console.log(`Syncing ${counties.length} ${portal.state} county(ies): ${counties.join(', ')}`);
  console.log(`Started at: ${new Date().toISOString()}\n`);

  const pipeline = new SafeFoodPortalSource({ mode: 'full', counties }, portal);

  try {
    await pipeline.initialize();
    const failed = await pipeline.syncAll();
    const { restaurantsWritten } = store.save();
    console.log('Saved ' + restaurantsWritten + ' restaurant files');
    if (!dohRunComplete(failed)) {
      // Progress is saved, but the run did not cover everything it was asked to
      console.error('INCOMPLETE: could not read ' + [...failed.failedCounties, ...failed.failedRecords].join('; '));
      process.exitCode = 1;
      return;
    }
    console.log('\nSync completed successfully!');
  } catch (error) {
    console.error('Sync failed:', error);
    process.exit(1);
  } finally {
    await pipeline.close();
  }

  console.log(`Finished at: ${new Date().toISOString()}`);
}

main();
