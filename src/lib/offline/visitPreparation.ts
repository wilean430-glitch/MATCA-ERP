import Dexie from 'dexie';
import { offlineDb } from '@/lib/offline/db';
import { nowIso } from '@/lib/offline/offlineTypes';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import { getSellerJourneys, prepareSellerJourney, type JourneyPreparation } from '@/lib/offline/localJourneyRepository';
import { businessDateKey, latestJourney } from '@/domain/seller-operation/journeyPeriod';

export type AdminDirectVisitPreparation = {
  mode: 'admin_direct'; identity: ReturnType<typeof getSyncIdentity>;
  sellerId: string; operatorId: string; routeId: null; startedAt: string;
};
export type VisitPreparation = JourneyPreparation | AdminDirectVisitPreparation;
export const isAdminDirectPreparation = (p: VisitPreparation): p is AdminDirectVisitPreparation => 'mode' in p && p.mode === 'admin_direct';

export async function assertAdminDirectPreparation(p: AdminDirectVisitPreparation) {
  assertSyncIdentity(p.identity);
  if (!p.identity.userId || p.identity.userId !== p.sellerId || !p.operatorId || p.routeId !== null || !businessDateKey(p.startedAt)) {
    throw new Error('No se pudo confirmar la cuenta y el operador de esta visita directa.');
  }
  const auth = await offlineDb.authProfiles.get(p.sellerId);
  assertSyncIdentity(p.identity);
  if (auth?.user_id !== p.sellerId || auth.profile?.user_id !== p.sellerId || auth.profile?.is_active !== true
    || auth.profile?.deleted_at || !Array.isArray(auth.roles) || !auth.roles.includes('Administrador')) {
    throw new Error('Actualiza la sesión para confirmar tus permisos de administrador. No se abrió la visita.');
  }
}

export async function prepareVisitStart(sellerId: string, operatorId?: string | null, routeId?: string | null, directAdmin = false): Promise<VisitPreparation> {
  if (!directAdmin) return prepareSellerJourney(sellerId, operatorId, routeId);
  if (Dexie.currentTransaction) throw new Error('Prepara la visita directa antes de abrir su guardado local.');
  const preparation: AdminDirectVisitPreparation = {
    mode: 'admin_direct', identity: getSyncIdentity(), sellerId,
    operatorId: operatorId ?? '', routeId: null, startedAt: nowIso(),
  };
  if (routeId) throw new Error('Una visita de ruta debe conservar su jornada.');
  await assertAdminDirectPreparation(preparation);
  return preparation;
}

/** Read-only compatibility with the server's existing duplicate-visit window.
 * Existing journeys are never started, reopened, finished or otherwise changed here.
 */
export async function directAdminVisitWindow(p: AdminDirectVisitPreparation, arrival: string) {
  await assertAdminDirectPreparation(p);
  const rows = await getSellerJourneys(p.sellerId);
  assertSyncIdentity(p.identity);
  return latestJourney(rows.filter(j => j.status === 'active' && j.operator_id === p.operatorId
    && Date.parse(j.started_at) <= Date.parse(arrival)));
}
