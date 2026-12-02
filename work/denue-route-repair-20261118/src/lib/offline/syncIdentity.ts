// Identity is deliberately not read from a cached profile or another tab's storage.
let actorUserId: string | null = null;
let generation = 0;

export function setSyncIdentity(userId: string | null) {
  if (actorUserId !== userId) generation += 1;
  actorUserId = userId;
}

export function getSyncIdentity() {
  return { userId: actorUserId, generation };
}

export function assertSyncIdentity(expected: ReturnType<typeof getSyncIdentity>) {
  if (expected.generation !== generation || expected.userId !== actorUserId) {
    throw Object.assign(new Error('La cuenta cambio durante la sincronizacion. Los datos pendientes siguen guardados.'), { code: 'SYNC_SESSION_CHANGED' });
  }
}
