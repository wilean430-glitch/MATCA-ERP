import { supabase } from '@/lib/supabase/client';
import { assertSyncIdentity, getSyncIdentity } from '@/lib/offline/syncIdentity';
import type { ProductionArea } from '@/features/production/staffApi';

export const teamGroups = { Produccion: 'Producción', Prospector: 'Prospectistas', Vendedor: 'Vendedores', Supervisor: 'Supervisores' } as const;
export type TeamGroup = keyof typeof teamGroups;
export type TeamPerson = {
  user_id: string; name: string; full_name: string; email: string | null; is_active: boolean;
  roles: TeamGroup[]; area: ProductionArea | null; operator_name: string | null;
  weekly_salary: number | null; salary_since: string | null; weekly_support: number | null;
  commission_mode: string | null; commission_fixed_amount: number | null; commission_percent: number | null;
};
export type TeamSnapshot = { actor_id: string; can_view_pay: boolean; can_manage: boolean; people: TeamPerson[] };
export async function loadTeamDirectory(): Promise<TeamSnapshot> {
  const identity = getSyncIdentity();
  if (!identity.userId) throw Object.assign(new Error('Inicia sesión para consultar Equipo.'), { code: '42501' });
  const { data, error } = await supabase.rpc('team_directory_snapshot');
  assertSyncIdentity(identity);
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  if (!data || data.actor_id !== identity.userId || typeof data.can_view_pay !== 'boolean' || typeof data.can_manage !== 'boolean' || !Array.isArray(data.people)
    || data.people.some((p: TeamPerson) => !p.user_id || !Array.isArray(p.roles) || typeof p.name !== 'string')
    || new Set(data.people.map((p: TeamPerson) => p.user_id)).size !== data.people.length) {
    throw new Error('No se recibió el directorio completo de Equipo. Reintenta la consulta.');
  }
  return data as TeamSnapshot;
}
