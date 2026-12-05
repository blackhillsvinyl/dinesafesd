import 'dotenv/config';
import { SafeFoodPortalSource } from '../sources/safefood-portal.js';
import { portalForState } from '../sources/portal-configs.js';
import { store } from '../lib/store.js';
import { dohRunComplete } from '../lib/run-record.js';
import { takeState } from '../lib/portal-parsing.js';

async function main() {
  const { state } = takeState(process.argv.slice(2));
  console.log(`Starting TEST sync (single ${state.toUpperCase()} county)...`);
  console.log(`Started at: ${new Date().toISOString()}`);

  // One county: SD's largest; Wyoming's smallest that still has every row type
  const pipeline = new SafeFoodPortalSource(
    { mode: 'full', counties: [state === 'wy' ? 'Niobrara' : 'Minnehaha'] },
    portalForState(state)
  );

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
    console.log('\nTest sync completed successfully!');
  } catch (error) {
    console.error('Sync failed:', error);
    process.exit(1);
  } finally {
    await pipeline.close();
  }

  console.log(`Finished at: ${new Date().toISOString()}`);
}

main();
