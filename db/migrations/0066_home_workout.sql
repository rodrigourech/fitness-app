-- 0066_home_workout.sql
-- Data only, 29 November 2026 (Änderungsauftrag Fitness-Coaching 27. November 2026, V1 ohne Springseil, von Rodrigo
-- freigegeben): «Calisthenics Bonus» is archived (restorable, history stays) and replaced by «Home Workout», once a week
-- at home with push-up handles, about 15 minutes, no fixed day.
--   1. Deficit Push-Up      3 × 8–15  90 s  (alternative Push-Up stays on the exercise)
--   2. Close-Grip Push-Up   2 × 8–15  60 s
--   3. Plank                2 × 60 s  60 s  (goal 60 s; 30 s minimum stays in the exercise note)
-- Existing exercises from 0055 with their notes and videos; no warm-up set, no top set. Jump rope (V2) follows later.
-- Run here instead of through the connector tools: this session still had the tool list of version 1.4.0. Idempotent.

begin;

create temporary table hw on commit drop as
select o.user_id,
       md5('home-workout-2026-11-29-template')::uuid as t_id,
       (select id from public.template where name = 'Calisthenics Bonus' and deleted_at is null) as bonus_id
  from private.app_owner o;

do $$
begin
  if (select count(*) from hw) <> 1 then raise exception 'Expected exactly one app owner'; end if;
  if (select count(*) from public.exercise where deleted_at is null and id in
        ('c7cab428-ee5a-a035-23fa-b3dea4db8e1c', '1e45e5f7-bd78-d44f-fc17-6100ad0abb6c', '3de7e120-0c6e-383e-5cf0-d994b6d6d8b1')) <> 3 then
    raise exception 'Deficit Push-Up, Close-Grip Push-Up or Plank missing';
  end if;
end
$$;

-- Calisthenics Bonus to the archive
update public.template t
   set archived_at = now(), updated_at = greatest(now(), t.updated_at + interval '1 ms')
  from hw
 where t.id = hw.bonus_id and t.archived_at is null;

-- Home Workout
insert into public.template (id, user_id, name, note, created_at, updated_at, deleted_at)
select hw.t_id, hw.user_id, 'Home Workout',
       'Zu Hause, etwa 15 Minuten. Vorher 1 Minute Arm- und Schulterkreisen. 1 bis 2 Wiederholungen in Reserve. Nicht am Tag direkt vor oder nach Full Body A oder B.',
       now(), now(), null
  from hw
on conflict (id) do nothing;

insert into public.template_exercise (id, user_id, template_id, exercise_id, position, rest_s, comment, created_at, updated_at, deleted_at)
select md5('home-workout-2026-11-29-te:' || v.position)::uuid, hw.user_id, hw.t_id, v.exercise_id, v.position, v.rest_s, null, now(), now(), null
  from hw, (values
    (1, 'c7cab428-ee5a-a035-23fa-b3dea4db8e1c'::uuid, 90),   -- Deficit Push-Up
    (2, '1e45e5f7-bd78-d44f-fc17-6100ad0abb6c'::uuid, 60),   -- Close-Grip Push-Up
    (3, '3de7e120-0c6e-383e-5cf0-d994b6d6d8b1'::uuid, 60)    -- Plank
  ) v(position, exercise_id, rest_s)
on conflict (id) do nothing;

insert into public.template_set (id, user_id, template_exercise_id, position, set_type, target_reps_min, target_reps_max,
  target_weight, target_duration_s, target_distance_km, created_at, updated_at, deleted_at)
select md5('home-workout-2026-11-29-ts:' || v.slot || ':' || s)::uuid, hw.user_id, md5('home-workout-2026-11-29-te:' || v.slot)::uuid,
       s, 'working', v.reps_min, v.reps_max, null, v.duration_s, null, now(), now(), null
  from hw, (values (1, 3, 8, 15, null::int), (2, 2, 8, 15, null), (3, 2, null, null, 60)) v(slot, sets, reps_min, reps_max, duration_s),
       generate_series(1, v.sets) s
on conflict (id) do nothing;

do $$
begin
  if (select string_agg(te.position || ':' || e.name || ':' ||
            (select count(*) from public.template_set s where s.template_exercise_id = te.id and s.deleted_at is null), ',' order by te.position)
        from public.template_exercise te join public.exercise e on e.id = te.exercise_id
       where te.template_id = md5('home-workout-2026-11-29-template')::uuid and te.deleted_at is null)
     <> '1:Deficit Push-Up:3,2:Close-Grip Push-Up:2,3:Plank:2'
     or exists (select 1 from public.template where name = 'Calisthenics Bonus' and deleted_at is null and archived_at is null) then
    raise exception 'Home Workout not as planned';
  end if;
end
$$;

commit;

-- Check
select t.name, t.archived_at is not null as archived,
       (select string_agg(te.position || ' ' || e.name || ' ' || (select count(*) || 'x' || coalesce(min(s.target_reps_min) || '-' || max(s.target_reps_max), max(s.target_duration_s) || 's')
          from public.template_set s where s.template_exercise_id = te.id and s.deleted_at is null) || ' ' || te.rest_s || 's', ', ' order by te.position)
          from public.template_exercise te join public.exercise e on e.id = te.exercise_id where te.template_id = t.id and te.deleted_at is null) as plan
  from public.template t where t.name in ('Calisthenics Bonus', 'Home Workout') and t.deleted_at is null;
