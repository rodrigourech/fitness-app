-- 0067_recipe_source_checkin.sql
-- 5 December 2026, two Änderungsaufträge of Rodrigo in one release (one neon deploy):
--   1. Recipes (claude/auftrag-rezepte.md): new columns source (instagram, own, web, other) and source_ref (account or
--      link). The eight recipes that carried «(Instagram)» in their name get the source instead; the account is taken
--      from the note when one is written there (@name).
--   2. Weekly check-in (claude/auftrag-weekly-checkin.md, decision 2 December 2026): table body_measurement with waist at
--      the navel and body fat (Beurer, trend only), one row per day; the weight stays in body_weight. RLS, sync guard and
--      sync index like the other tables; the Food connector may read it (body_measurements).
-- The snooze of the check-in is a user_setting (key weekly_checkin), no schema change. Schema change: refresh the Data
-- API schema cache afterwards. Idempotent.

begin;

-- 1. Recipe source
alter table public.recipe add column if not exists source text;
alter table public.recipe add column if not exists source_ref text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'recipe_source_check') then
    alter table public.recipe add constraint recipe_source_check check (source in ('instagram', 'own', 'web', 'other'));
  end if;
end $$;

update public.recipe
   set name = btrim(regexp_replace(name, '\s*\(\s*instagram\s*\)\s*', ' ', 'gi')),
       source = 'instagram',
       source_ref = coalesce(source_ref, substring(notes from '@[A-Za-z0-9._]+')),
       updated_at = greatest(now(), updated_at + interval '1 ms')
 where id in ('20eb58c8-1de2-45a7-b053-308801ab533c', 'c05755f1-ebde-43b4-b314-47f000de6349', '28ddce9b-6e3d-45d1-847a-13f1b973cbe6',
              'c5fd5e59-b3d9-42e9-b4fe-b3a292022bb2', '68f429e7-1121-46e2-b932-3a48df7ae7fd', '9de74508-56ba-4f07-ad35-bb5369bee675',
              'ee6f6108-1509-4b47-93b8-f4684d39b042', '5eec2451-98d0-4dcf-9d7c-6f9429cd6b92')
   and (source is distinct from 'instagram' or name ~* 'instagram');

-- 2. Weekly check-in
create table if not exists public.body_measurement (
  id            uuid primary key,
  user_id       text not null default (auth.user_id()),
  measured_on   date not null,
  waist_cm      numeric(4,1) check (waist_cm between 40 and 200),
  body_fat_pct  numeric(4,1) check (body_fat_pct between 2 and 70),
  note          text,
  created_at    timestamptz not null,
  updated_at    timestamptz not null,
  deleted_at    timestamptz,
  synced_at     timestamptz not null default now()
);

alter table public.body_measurement enable row level security;
drop policy if exists body_measurement_select on public.body_measurement;
drop policy if exists body_measurement_insert on public.body_measurement;
drop policy if exists body_measurement_update on public.body_measurement;
create policy body_measurement_select on public.body_measurement for select to authenticated using (user_id = (select auth.user_id()) and (select private.is_app_owner()));
create policy body_measurement_insert on public.body_measurement for insert to authenticated with check (user_id = (select auth.user_id()) and (select private.is_app_owner()));
create policy body_measurement_update on public.body_measurement for update to authenticated using (user_id = (select auth.user_id()) and (select private.is_app_owner())) with check (user_id = (select auth.user_id()) and (select private.is_app_owner()));
drop trigger if exists body_measurement_sync_guard on public.body_measurement;
create trigger body_measurement_sync_guard before insert or update on public.body_measurement for each row execute function public.tg_sync_guard();
create index if not exists body_measurement_sync_idx on public.body_measurement (user_id, synced_at);
create index if not exists body_measurement_day_idx on public.body_measurement (user_id, measured_on);
grant select, insert, update on public.body_measurement to authenticated;

-- Food connector: read only, like body_weight (0062)
grant select on public.body_measurement to food_connector;
revoke insert, update, delete, truncate on public.body_measurement from food_connector;
drop policy if exists body_measurement_connector_read on public.body_measurement;
create policy body_measurement_connector_read on public.body_measurement for select to food_connector using (deleted_at is null and user_id in (select user_id from private.app_owner));

do $$
begin
  if exists (select 1 from public.recipe where deleted_at is null and name ~* '\(\s*instagram\s*\)') then
    raise exception 'Recipe names still carry (Instagram)';
  end if;
  if has_table_privilege('food_connector', 'public.body_measurement', 'INSERT') or not has_table_privilege('food_connector', 'public.body_measurement', 'SELECT') then
    raise exception 'Connector rights on body_measurement not as planned';
  end if;
end $$;

commit;

-- Check
select name, source, source_ref from public.recipe where source is not null and deleted_at is null order by name;
