begin;

alter table public.user_profiles
  add column if not exists email text,
  add column if not exists avatar_path text,
  add column if not exists display_name text;

update public.user_profiles
set display_name = full_name
where display_name is null
   or btrim(display_name) = '';

create or replace function public.set_user_profile_display_name()
returns trigger as $$
begin
  if new.display_name is null or btrim(new.display_name) = '' then
    new.display_name := new.full_name;
  end if;

  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_user_profiles_display_name on public.user_profiles;
create trigger trg_user_profiles_display_name
before insert or update on public.user_profiles
for each row
execute function public.set_user_profile_display_name();

alter table public.user_profiles
alter column display_name set not null;

create index if not exists idx_user_profiles_email
on public.user_profiles(email)
where deleted_at is null;

create index if not exists idx_user_profiles_active
on public.user_profiles(is_active)
where deleted_at is null;

create unique index if not exists idx_user_profiles_email_unique_active
on public.user_profiles(lower(email))
where deleted_at is null
  and email is not null;

insert into storage.buckets (id, name, public)
values ('user-avatars', 'user-avatars', true)
on conflict (id) do update
set public = true;

drop policy if exists "Public read user avatars" on storage.objects;
drop policy if exists "Authenticated users can upload user avatars" on storage.objects;
drop policy if exists "Authenticated users can update user avatars" on storage.objects;
drop policy if exists "Authenticated users can delete user avatars" on storage.objects;

create policy "Public read user avatars"
on storage.objects
for select
using (bucket_id = 'user-avatars');

create policy "Authenticated users can upload user avatars"
on storage.objects
for insert
to authenticated
with check (bucket_id = 'user-avatars');

create policy "Authenticated users can update user avatars"
on storage.objects
for update
to authenticated
using (bucket_id = 'user-avatars')
with check (bucket_id = 'user-avatars');

create policy "Authenticated users can delete user avatars"
on storage.objects
for delete
to authenticated
using (bucket_id = 'user-avatars');

commit;
