import { supabase } from '@/lib/supabase/client';
import type { SnapshotOptions } from '@/lib/offline/syncSnapshotProtocol';

export async function requestSyncSnapshot(
  known: Array<{ table: string; id: string; hash: string }>,
  options: SnapshotOptions,
  timeoutMs = 25000,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // Bound the full RPC, including JSON body consumption after response headers.
    // A late read-only result cannot reach projection after this promise rejects.
    return await Promise.race([
      Promise.resolve(supabase.rpc('pull_sync_delta', {
        p_known: known, p_include_team: !!options.includeTeam, p_include_planning: !!options.includePlanning,
      })),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error(
          'La descarga excedio el tiempo de espera. La copia local y los pendientes se conservaron; puedes volver a sincronizar.',
        ), { code: 'SYNC_DOWNLOAD_TIMEOUT' })), timeoutMs);
      }),
    ]);
  } finally { if (timer !== undefined) clearTimeout(timer); }
}
