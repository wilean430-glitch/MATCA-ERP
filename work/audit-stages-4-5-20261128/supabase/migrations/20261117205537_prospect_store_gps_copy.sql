begin;
-- The normal prospect write already checks ownership. Copy only that prospect's
-- known GPS into its linked PR store; preserve every valid store location.
create function sync_private.copy_linked_prospect_gps() returns trigger
language plpgsql security definer set search_path='' as $$
declare owner_id uuid;
begin
 if auth.uid() is null or new.deleted_at is not null or new.store_id is null
  or new.latitude is null or new.longitude is null or new.latitude not between -90 and 90 or new.longitude not between -180 and 180 then return new;end if;
 select s.owner_operator_id into owner_id from public.stores s where s.id=new.store_id and s.deleted_at is null
  and (s.converted_from_prospect_id=new.id or s.code='PR-'||upper(substr(new.id::text,1,8)));
 if owner_id is null or not sync_private.is_member(owner_id)
  or not sync_private.has_role(array['Administrador','Supervisor','Prospector','Vendedor'])
  or not (auth.uid()=new.prospectist_user_id and sync_private.can_sell(owner_id,new.prospectist_user_id) or sync_private.can_supervise(owner_id))
  or not exists(select 1 from public.user_operator_memberships m where m.user_id=new.prospectist_user_id and m.operator_id=owner_id and m.active) then return new;end if;
 perform pg_advisory_xact_lock(hashtextextended('prospect-gps:'||new.store_id::text,0));
 if exists(select 1 from public.store_locations l where l.store_id=new.store_id and l.deleted_at is null
  and l.latitude between -90 and 90 and l.longitude between -180 and 180) then return new;end if;
 insert into public.store_locations(store_id,latitude,longitude,address,reference,is_primary)
 values(new.store_id,new.latitude,new.longitude,new.address,new.reference,true);
 return new;
end$$;
revoke all on function sync_private.copy_linked_prospect_gps() from public,anon,authenticated;
create trigger copy_linked_prospect_gps after insert or update of store_id,latitude,longitude on public.prospects
 for each row execute function sync_private.copy_linked_prospect_gps();
commit;
