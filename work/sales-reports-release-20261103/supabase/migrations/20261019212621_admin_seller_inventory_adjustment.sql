begin;
set local lock_timeout='3s';

-- Ordinary visit movements still require both foreign keys. Only an audited
-- administrator adjustment may exist independently of a store and a visit.
alter table public.movements alter column store_id drop not null;
alter table public.movements alter column visit_id drop not null;
do $$ begin
  if not exists(select 1 from pg_constraint where conrelid='public.movements'::regclass
    and conname='movements_visit_or_admin_adjustment') then
    alter table public.movements add constraint movements_visit_or_admin_adjustment check (
      (reason<>'AJUSTE_SALDO_VENDEDOR' and store_id is not null and visit_id is not null)
      or (reason='AJUSTE_SALDO_VENDEDOR' and store_id is null and visit_id is null and seller_id is not null)
    );
  end if;
end $$;

create or replace function sync_private.guard_admin_inventory_adjustment()
returns trigger language plpgsql security invoker set search_path='' set lock_timeout='3s' as $$
declare owner_id uuid;
begin
  if tg_op<>'INSERT' and old.reason='AJUSTE_SALDO_VENDEDOR' then
    raise exception 'El ajuste administrativo es inmutable; registra una correccion nueva.' using errcode='23514';
  end if;
  if tg_op='DELETE' then return old; end if;
  if new.reason is distinct from 'AJUSTE_SALDO_VENDEDOR' then return new; end if;
  if tg_op<>'INSERT' then
    raise exception 'Un movimiento existente no puede convertirse en ajuste.' using errcode='23514';
  end if;
  if auth.uid() is null or sync_private.has_role(array['Administrador']) is not true then
    raise exception 'El ajuste requiere un administrador activo.' using errcode='42501';
  end if;
  if new.seller_id is null or new.store_id is not null or new.visit_id is not null
    or new.quantity is null or new.quantity=0 or new.quantity not between -1000000 and 1000000
    or new.quantity<>trunc(new.quantity) or coalesce(length(trim(new.notes)),0)<10 then
    raise exception 'El ajuste requiere vendedor, piezas enteras y una justificacion; no puede vincularse a una visita.' using errcode='23514';
  end if;
  select p.owner_operator_id into owner_id from public.products p
    where p.id=new.product_id and p.deleted_at is null and p.is_active and p.is_sellable;
  if not found or owner_id is null or sync_private.can_supervise(owner_id) is not true
    or not exists(select 1 from public.user_operator_memberships m
      where m.user_id=new.seller_id and m.operator_id=owner_id and m.active) then
    raise exception 'Producto o vendedor fuera del operador autorizado.' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(new.seller_id::text,471));
  new.created_at:=statement_timestamp();
  new.notes:=jsonb_build_object('contract','seller-adjustment-v1','actorId',auth.uid(),
    'reason',new.notes)::text;
  return new;
end $$;

revoke all on function sync_private.guard_admin_inventory_adjustment() from public;
grant execute on function sync_private.guard_admin_inventory_adjustment() to authenticated;
drop trigger if exists guard_admin_inventory_adjustment on public.movements;
create trigger guard_admin_inventory_adjustment before insert or update or delete on public.movements
for each row execute function sync_private.guard_admin_inventory_adjustment();
commit;
