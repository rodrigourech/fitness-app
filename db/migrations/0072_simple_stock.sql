-- 0072_simple_stock.sql
-- Data only, 7 December 2026 (decision Rodrigo: «vereinfachen», amounts «nur ausgewählte Kategorien, aktuell nur
-- Fleisch», meal prep portions stay with their date). The stock becomes one list:
--   1. Items that are not meat lose their amount (tracked false, no unit or amounts); their moves stay as history.
--   2. No places and no dates: every live item goes to shelf, best_before is cleared.
--   3. Duplicates among the present-only items (same staple, or same name without staple) are merged: the oldest stays.
-- The meat pattern is the same as src/lib/core/stock.ts. No schema change, no refresh needed. Idempotent.

begin;

create temporary table meat_re on commit drop as
select 'hack|poulet|huhn|hähnchen|hühnchen|chicken|rind|beef|schwein|pork|geschnetzel|steak|speck|bacon|lamm|kalb|truthahn|trute|turkey|wurst|sucuk|salami|schinken|fleisch|meat|chorizo|cervelat|entrecôte|filet mignon'::text as re;

-- 0. Tracked items already at zero leave the list first (the app hid them until its clean-up; without an amount they
--    would show up again as present). Added after the first run on production, which made two such items visible.
update public.inventory_item i
   set deleted_at = now(), updated_at = greatest(now(), i.updated_at + interval '1 ms')
 where i.deleted_at is null and i.tracked and coalesce(i.qty_left, 0) <= 0;

-- 1. Amount only for meat
update public.inventory_item i
   set tracked = false, unit = null, qty_initial = null, qty_left = null,
       updated_at = greatest(now(), i.updated_at + interval '1 ms')
  from meat_re m
 where i.deleted_at is null and i.tracked and i.name !~* m.re;

-- 2. One list, no dates
update public.inventory_item i
   set location = 'shelf', best_before = null,
       updated_at = greatest(now(), i.updated_at + interval '1 ms')
 where i.deleted_at is null and (i.location <> 'shelf' or i.best_before is not null);

-- 3. Merge present-only duplicates, the oldest stays
update public.inventory_item i
   set deleted_at = now(), updated_at = greatest(now(), i.updated_at + interval '1 ms')
  from (select id, row_number() over (partition by user_id, coalesce(food_item_id::text, lower(btrim(name))) order by created_at, id) as n
          from public.inventory_item where deleted_at is null and not tracked) d
 where i.id = d.id and d.n > 1;

commit;

-- Check: what stays with an amount, and how many items are present only
select string_agg(name || ' ' || qty_left || ' ' || unit, ', ' order by name) filter (where tracked) as with_amount,
       count(*) filter (where not tracked) as present_only,
       count(*) filter (where location <> 'shelf' or best_before is not null) as with_place_or_date
  from public.inventory_item where deleted_at is null;
