import { getSyncQueueStats } from '@/lib/offline/sync-engine';
import { getSyncIdentity, assertSyncIdentity } from '@/lib/offline/syncIdentity';
import { getSupplementalSyncState, emptySupplementalSync } from '@/lib/offline/supplementalSync';

// Used by screens/coordinator, not inside the business queue's transactions.
export async function getUnifiedSyncStats() {
  const identity=getSyncIdentity(),regular=await getSyncQueueStats();
  const supplemental=identity.userId?await getSupplementalSyncState(identity.userId):emptySupplementalSync();
  assertSyncIdentity(identity);
  return {...regular,supplemental,pending:regular.pending+supplemental.pending,errors:regular.errors+supplemental.errors};
}
