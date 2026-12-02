import { supabase } from '@/lib/supabase/client';

const bucketName = 'user-avatars';

export function getAvatarPublicUrl(path: string | null) {
  if (!path) return null;

  const { data } = supabase.storage.from(bucketName).getPublicUrl(path);
  return data.publicUrl;
}

export async function uploadUserAvatar(userId: string, file: File) {
  const extension = file.name.split('.').pop() || 'jpg';
  const path = `${userId}/avatar-${Date.now()}.${extension}`;

  const { error } = await supabase.storage.from(bucketName).upload(path, file, {
    cacheControl: '3600',
    upsert: true,
  });

  if (error) throw error;

  return path;
}
