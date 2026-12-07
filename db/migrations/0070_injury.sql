-- 0070_injury.sql
-- 7 December 2026, «Auftrag Verletzungen und Reha» (claude/auftrag-verletzungen.md), released by Rodrigo with the mockup
-- «Ja, so bauen» and the answers to the open questions:
--   - rehab is marked per exercise in the workout (workout_exercise.rehab_injury_id), pain per set (workout_set.pain);
--   - rehab sets do not count for the weekly volume at all; charts shade the injury period instead;
--   - affected exercises start skipped (skip_reason injury), one tap brings them back as rehab;
--   - pain per rehab set is mandatory (quick select 0 to 10, enforced in the app).
-- Deviation from the draft: the affected and rehab exercises are uuid arrays on injury instead of a table injury_exercise,
-- so one injury syncs as one row (like recipe.items). injury_log holds one daily pain value per injury and day.
-- Start data: the current injury chest right since 26 November 2026 with the daily value 4/10 of 7 December 2026.
-- Schema change: refresh the Data API schema cache afterwards, then push the app. Idempotent.

begin;

-- 1. Injury
create table if not exists public.injury (
  id                  uuid primary key,
  user_id             text not null default (auth.user_id()),
  regions             text[] not null check (cardinality(regions) between 1 and 10),
  side                text not null check (side in ('left', 'right', 'both')),
  started_on          date not null,
  resolved_on         date,
  status              text not null default 'active' check (status in ('active', 'resolved')),
  pain_limit          smallint not null default 3 check (pain_limit between 0 and 10),
  note                text,
  exercise_ids        uuid[] not null default '{}',
  watch_exercise_ids  uuid[] not null default '{}',
  rehab_exercise_ids  uuid[] not null default '{}',
  created_at          timestamptz not null,
  updated_at          timestamptz not null,
  deleted_at          timestamptz,
  synced_at           timestamptz not null default now(),
  constraint injury_resolved_check check ((status = 'resolved') = (resolved_on is not null) and (resolved_on is null or resolved_on >= started_on))
);

-- 2. Daily pain value (first hold of the rehab exercise) and the rehab exercises done that day
create table if not exists public.injury_log (
  id                  uuid primary key,
  user_id             text not null default (auth.user_id()),
  injury_id           uuid not null references public.injury (id) deferrable initially deferred,
  logged_on           date not null,
  pain                smallint not null check (pain between 0 and 10),
  rehab_exercise_ids  uuid[] not null default '{}',
  note                text,
  created_at          timestamptz not null,
  updated_at          timestamptz not null,
  deleted_at          timestamptz,
  synced_at           timestamptz not null default now()
);

do $$
declare
  t text;
  mine constant text := 'user_id = (select auth.user_id()) and (select private.is_app_owner())';
  owner_rows constant text := 'user_id in (select user_id from private.app_owner)';
begin
  foreach t in array array['injury', 'injury_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('drop policy if exists %I on public.%I', t || '_insert', t);
    execute format('drop policy if exists %I on public.%I', t || '_update', t);
    execute format('create policy %I on public.%I for select to authenticated using (%s)', t || '_select', t, mine);
    execute format('create policy %I on public.%I for insert to authenticated with check (%s)', t || '_insert', t, mine);
    execute format('create policy %I on public.%I for update to authenticated using (%s) with check (%s)', t || '_update', t, mine, mine);
    execute format('drop trigger if exists %I on public.%I', t || '_sync_guard', t);
    execute format('create trigger %I before insert or update on public.%I for each row execute function public.tg_sync_guard()', t || '_sync_guard', t);
    execute format('create index if not exists %I on public.%I (user_id, synced_at)', t || '_sync_idx', t);
    execute format('grant select, insert, update on public.%I to authenticated', t);
    -- Food connector: read, and write through preview and confirm (like the plan tables in 0065), never delete
    execute format('grant select, insert, update on public.%I to food_connector', t);
    execute format('revoke delete, truncate on public.%I from food_connector', t);
    execute format('drop policy if exists %I on public.%I', t || '_connector_read', t);
    execute format('create policy %I on public.%I for select to food_connector using (%s)', t || '_connector_read', t, owner_rows);
    execute format('drop policy if exists %I on public.%I', t || '_connector_insert', t);
    execute format('create policy %I on public.%I for insert to food_connector with check (%s)', t || '_connector_insert', t, owner_rows);
    execute format('drop policy if exists %I on public.%I', t || '_connector_update', t);
    execute format('create policy %I on public.%I for update to food_connector using (%s) with check (%s)', t || '_connector_update', t, owner_rows, owner_rows);
  end loop;
end $$;

create index if not exists injury_log_day_idx on public.injury_log (injury_id, logged_on);

-- 3. Workout: rehab per exercise, reason of a skip, pain per set
alter table public.workout_exercise add column if not exists rehab_injury_id uuid references public.injury (id) deferrable initially deferred;
alter table public.workout_exercise add column if not exists skip_reason text;
alter table public.workout_set add column if not exists pain smallint;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'workout_exercise_skip_reason_check') then
    alter table public.workout_exercise add constraint workout_exercise_skip_reason_check check (skip_reason is null or skip_reason = 'injury');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'workout_set_pain_check') then
    alter table public.workout_set add constraint workout_set_pain_check check (pain is null or pain between 0 and 10);
  end if;
end $$;

-- 4. Start data: chest right since 26 November 2026 (slight since 28 September), daily value 4/10 on 7 December 2026
create temporary table inj on commit drop as
select o.user_id,
       md5('injury-chest-right-2026-11-26')::uuid as injury_id,
       md5('injury-chest-right-log-2026-12-07')::uuid as log_id
  from private.app_owner o;

do $$
begin
  if (select count(*) from inj) <> 1 then raise exception 'Expected exactly one app owner'; end if;
  if (select count(*) from public.exercise where deleted_at is null and id in (
        '7ca1c0fa-f1c7-576b-a946-f1832f3dcb14', '1f3d184e-fccb-514f-a554-b6a6cbbc7380', 'c2dc1c86-d4e2-409b-a615-6dc9501cefb0',
        '8731b368-0ad6-4048-aa85-bfe090746c2e', '0c25dc20-cf47-5ee1-8f49-7245ded33260', '07a6fcc8-141d-50b2-9a4b-5f19fa3e7fe8',
        '8704c965-c1d0-4d82-ab85-e674d183b028', '73d15737-504b-44dd-82a3-b39e43a60029')) <> 8 then
    raise exception 'Affected or rehab exercise missing';
  end if;
end $$;

insert into public.injury (id, user_id, regions, side, started_on, status, pain_limit, note, exercise_ids, watch_exercise_ids, rehab_exercise_ids, created_at, updated_at)
select inj.injury_id, inj.user_id, array['chest'], 'right', date '2026-11-26', 'active', 3,
       'Ziehen unter dem Schlüsselbein, oberer Teil grosser Brustmuskel, vermutlich Überlastung (nicht abgeklärt). Deutlich bemerkt seit 26. November 2026, leicht seit 28. September 2026.',
       array['7ca1c0fa-f1c7-576b-a946-f1832f3dcb14',  -- Incline Chest Press (Dumbbell)
             '1f3d184e-fccb-514f-a554-b6a6cbbc7380',  -- Chest Press (Machine)
             'c2dc1c86-d4e2-409b-a615-6dc9501cefb0',  -- Chest Press V2 (Machine)
             '8731b368-0ad6-4048-aa85-bfe090746c2e',  -- Pectoral (Machine)
             '0c25dc20-cf47-5ee1-8f49-7245ded33260',  -- Butterfly (Machine)
             '07a6fcc8-141d-50b2-9a4b-5f19fa3e7fe8'   -- Seated Dip (Machine)
            ]::uuid[],
       array['8704c965-c1d0-4d82-ab85-e674d183b028']::uuid[],  -- Overhead Triceps Extension (Dumbbell), with a note only
       array['73d15737-504b-44dd-82a3-b39e43a60029']::uuid[],  -- Isometric Band Hold (Chest), 3 × 45 s daily
       now(), now()
  from inj
on conflict (id) do nothing;

insert into public.injury_log (id, user_id, injury_id, logged_on, pain, rehab_exercise_ids, note, created_at, updated_at)
select inj.log_id, inj.user_id, inj.injury_id, date '2026-12-07', 4, array['73d15737-504b-44dd-82a3-b39e43a60029']::uuid[], null, now(), now()
  from inj
on conflict (id) do nothing;

-- Pain values written into workout notes («Schmerz x/10») before this release become daily values (none expected)
insert into public.injury_log (id, user_id, injury_id, logged_on, pain, rehab_exercise_ids, note, created_at, updated_at)
select md5('injury-chest-right-note-' || w.id)::uuid, w.user_id, inj.injury_id, (w.started_at at time zone 'Europe/Zurich')::date,
       substring(w.note from '(?i)schmerz\s*:?\s*(\d{1,2})\s*/\s*10')::smallint, array['73d15737-504b-44dd-82a3-b39e43a60029']::uuid[],
       'Aus der Trainingsnotiz übernommen', now(), now()
  from public.workout w
  join inj on inj.user_id = w.user_id
 where w.deleted_at is null and w.template_id = '244d315d-0ec6-4ec6-9650-010fc81ddd66'
   and w.note ~* 'schmerz\s*:?\s*\d{1,2}\s*/\s*10'
   and substring(w.note from '(?i)schmerz\s*:?\s*(\d{1,2})\s*/\s*10')::int between 0 and 10
   and not exists (select 1 from public.injury_log l where l.injury_id = inj.injury_id and l.deleted_at is null
                      and l.logged_on = (w.started_at at time zone 'Europe/Zurich')::date)
on conflict (id) do nothing;

do $$
declare
  t text;
begin
  foreach t in array array['injury', 'injury_log'] loop
    if not (has_table_privilege('food_connector', 'public.' || t, 'SELECT') and has_table_privilege('food_connector', 'public.' || t, 'INSERT')
            and has_table_privilege('food_connector', 'public.' || t, 'UPDATE'))
       or has_table_privilege('food_connector', 'public.' || t, 'DELETE') then
      raise exception 'Connector rights on % not as planned', t;
    end if;
  end loop;
  if has_table_privilege('food_connector', 'public.workout_exercise', 'UPDATE') or has_table_privilege('food_connector', 'public.workout_set', 'UPDATE') then
    raise exception 'Workouts must stay read only for the connector';
  end if;
  if (select count(*) from public.injury where status = 'active' and deleted_at is null) < 1 then
    raise exception 'Start injury missing';
  end if;
end $$;

commit;

-- Check
select i.side, i.regions, i.started_on, i.status, i.pain_limit, cardinality(i.exercise_ids) as affected,
       (select string_agg(l.logged_on || ' ' || l.pain, ', ' order by l.logged_on) from public.injury_log l where l.injury_id = i.id) as days
  from public.injury i where i.deleted_at is null;
