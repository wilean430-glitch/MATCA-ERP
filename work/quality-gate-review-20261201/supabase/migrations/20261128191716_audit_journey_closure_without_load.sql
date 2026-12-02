-- LOCAL REVIEW ONLY: not applied to Supabase. Existing manifests, permissions,
-- physical counts and atomic inventory returns keep their original guards.
begin;
alter table public.route_closures alter column seller_load_id drop not null;
-- A partial/NULL JSON comparison must not allow missing evidence through CHECK.
alter table public.route_closures add constraint route_closures_unloaded_journey_evidence
  check (seller_load_id is not null or coalesce((
    journey_id is not null and operator_id is not null and sync_manifest is not null
    and sync_manifest->>'contract' = 'journey-v1'
    and (sync_manifest->>'sellerId')::uuid = seller_id
    and (sync_manifest->>'operatorId')::uuid = operator_id
    -- Match the existing manifest_time contract (JavaScript milliseconds).
    -- The journey seal still compares raw closure/journey timestamps exactly.
    and (sync_manifest->>'startedAt')::timestamptz = date_trunc('milliseconds',started_at)
    and (sync_manifest->>'finishedAt')::timestamptz = date_trunc('milliseconds',closed_at)
    and closed_at is not null
  ),false)) not valid;
commit;
