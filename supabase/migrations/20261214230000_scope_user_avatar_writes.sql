-- Scope avatar writes without modifying objects, buckets, or public reads.
-- Active Administrador users keep the existing upload-for-another-user flow.
begin;

drop policy if exists "Authenticated users can upload user avatars" on storage.objects;
drop policy if exists user_avatar_insert_scope on storage.objects;

create policy "Authenticated users can upload user avatars"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'user-avatars'
  and (
    name ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/.+$'
    and name !~ '(^|/)\.\.?(/|$)'
    and (
      split_part(name, '/', 1) = (select auth.uid()::text)
      or (select sync_private.has_role(array['Administrador']))
    )
  )
);

-- Also guard against another permissive policy granting broad authenticated writes.
-- Other buckets retain their existing permissions.
create policy user_avatar_insert_scope
on storage.objects as restrictive for insert to authenticated
with check (
  bucket_id <> 'user-avatars'
  or (
    name ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/.+$'
    and name !~ '(^|/)\.\.?(/|$)'
    and (
      split_part(name, '/', 1) = (select auth.uid()::text)
      or (select sync_private.has_role(array['Administrador']))
    )
  )
);

drop policy if exists "Authenticated users can update user avatars" on storage.objects;
drop policy if exists user_avatar_update_scope on storage.objects;

create policy "Authenticated users can update user avatars"
on storage.objects for update to authenticated
using (
  bucket_id = 'user-avatars'
  and (
    name ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/.+$'
    and name !~ '(^|/)\.\.?(/|$)'
    and (
      split_part(name, '/', 1) = (select auth.uid()::text)
      or (select sync_private.has_role(array['Administrador']))
    )
  )
)
with check (
  bucket_id = 'user-avatars'
  and (
    name ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/.+$'
    and name !~ '(^|/)\.\.?(/|$)'
    and (
      split_part(name, '/', 1) = (select auth.uid()::text)
      or (select sync_private.has_role(array['Administrador']))
    )
  )
);

-- Also guard against another permissive policy granting broad authenticated writes.
-- Other buckets retain their existing permissions.
create policy user_avatar_update_scope
on storage.objects as restrictive for update to authenticated
using (
  bucket_id <> 'user-avatars'
  or (
    name ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/.+$'
    and name !~ '(^|/)\.\.?(/|$)'
    and (
      split_part(name, '/', 1) = (select auth.uid()::text)
      or (select sync_private.has_role(array['Administrador']))
    )
  )
)
with check (
  bucket_id <> 'user-avatars'
  or (
    name ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/.+$'
    and name !~ '(^|/)\.\.?(/|$)'
    and (
      split_part(name, '/', 1) = (select auth.uid()::text)
      or (select sync_private.has_role(array['Administrador']))
    )
  )
);

drop policy if exists "Authenticated users can delete user avatars" on storage.objects;
drop policy if exists user_avatar_delete_scope on storage.objects;

create policy "Authenticated users can delete user avatars"
on storage.objects for delete to authenticated
using (
  bucket_id = 'user-avatars'
  and (
    name ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/.+$'
    and name !~ '(^|/)\.\.?(/|$)'
    and (
      split_part(name, '/', 1) = (select auth.uid()::text)
      or (select sync_private.has_role(array['Administrador']))
    )
  )
);

-- Also guard against another permissive policy granting broad authenticated writes.
-- Other buckets retain their existing permissions.
create policy user_avatar_delete_scope
on storage.objects as restrictive for delete to authenticated
using (
  bucket_id <> 'user-avatars'
  or (
    name ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/.+$'
    and name !~ '(^|/)\.\.?(/|$)'
    and (
      split_part(name, '/', 1) = (select auth.uid()::text)
      or (select sync_private.has_role(array['Administrador']))
    )
  )
);

commit;
