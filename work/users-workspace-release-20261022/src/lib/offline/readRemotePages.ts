import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';

// A default PostgREST response is capped. Never rebuild totals from one page.
export async function readRemotePages<T>(query: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const identity = getSyncIdentity();
  const rows: T[] = [];
  const size = 500;
  for (let from = 0; ; from += size) {
    assertSyncIdentity(identity);
    const result = await query(from, from + size - 1);
    assertSyncIdentity(identity);
    if (result.error) throw result.error;
    rows.push(...(result.data ?? []));
    if ((result.data?.length ?? 0) < size) return rows;
  }
}
