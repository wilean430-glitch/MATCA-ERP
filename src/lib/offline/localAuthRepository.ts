import { AppRole } from '@/config/roles';
import { offlineDb } from '@/lib/offline/db';

export type CachedAuthProfile<TProfile> = {
  user_id: string;
  profile: TProfile;
  roles: AppRole[];
  updated_at: string;
};

export async function saveCachedAuthProfile<TProfile extends Record<string, unknown>>(
  userId: string,
  profile: TProfile,
  roles: AppRole[],
) {
  const record = {
    user_id: userId,
    profile,
    roles,
    updated_at: new Date().toISOString(),
  };

  await offlineDb.authProfiles.put(record);
  return record;
}

export async function getCachedAuthProfile<TProfile>(userId: string): Promise<CachedAuthProfile<TProfile> | null> {
  const record = await offlineDb.authProfiles.get(userId);

  if (!record) return null;

  return {
    user_id: record.user_id,
    profile: record.profile as TProfile,
    roles: record.roles as AppRole[],
    updated_at: record.updated_at,
  };
}
