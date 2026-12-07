-- 0071_cable_hold_rehab.sql
-- Data only, 7 December 2026 (Rodrigo «anlegen»): new rehab exercise «Isometric Cable Hold (Chest)», the isometric hold of
-- the band exercise at the cable tower, as second rehab exercise of the injury chest right (0070). Not in a template:
-- added by hand in a workout («+ Add exercise»), where it runs as rehab automatically. Start only once the daily value
-- stays at 3 or below for a few days. Timed like the band hold (the app stores no kg together with a time); the load
-- goes into the setup note. Idempotent.

begin;

create temporary table ch on commit drop as
select o.user_id,
       md5('isometric-cable-hold-chest-2026-12-07')::uuid as ex_id,
       md5('injury-chest-right-2026-11-26')::uuid as injury_id
  from private.app_owner o;

do $$
begin
  if (select count(*) from ch) <> 1 then raise exception 'Expected exactly one app owner'; end if;
  if not exists (select 1 from public.injury i join ch on i.id = ch.injury_id where i.deleted_at is null) then raise exception 'Injury chest right missing'; end if;
end $$;

insert into public.exercise (id, user_id, parent_id, name, equipment, muscles_primary, muscles_secondary, tracking_type, is_unilateral, weight_step, default_rest_s,
                             setup_note, focus_cue, created_at, updated_at)
select ch.ex_id, ch.user_id, null, 'Isometric Cable Hold (Chest)', 'cable', array['chest'], array['front_delts'], 'duration', false, null, 45,
       'Reha Brust rechts, erst wenn der Tageswert einige Tage bei 3 oder darunter liegt. Rolle ganz unten, Griff in der rechten Hand, Zug von unten wie beim Band. Leichteste Stufe; Gewicht hier notieren.',
       'Arm gestreckt, Hand auf Kinn- bis Schulterhöhe, Schulter unten, Druck 3 bis 4 von 10. 3 × 45 s, Schmerz pro Satz 0 bis 10.',
       now(), now()
  from ch
on conflict (id) do nothing;

update public.injury i
   set rehab_exercise_ids = i.rehab_exercise_ids || ch.ex_id,
       updated_at = greatest(now(), i.updated_at + interval '1 ms')
  from ch
 where i.id = ch.injury_id and not (ch.ex_id = any (i.rehab_exercise_ids));

commit;

-- Check
select e.name, e.tracking_type, (select cardinality(rehab_exercise_ids) from public.injury where id = md5('injury-chest-right-2026-11-26')::uuid) as rehab_count
  from public.exercise e where e.id = md5('isometric-cable-hold-chest-2026-12-07')::uuid;
