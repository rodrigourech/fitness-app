-- 0072b_stock_zero_fix.sql
-- Data only, 7 December 2026: correction after 0072. Two items that were at zero (Eier CH, Red Kidney Bohnen) became
-- «present» when they lost their amount. They leave the list. Idempotent.
update public.inventory_item
   set deleted_at = now(), updated_at = greatest(now(), updated_at + interval '1 ms')
 where id in ('9b665f09-eb1c-47c1-add0-ea93cf5ce987', '06606ff9-ea1f-4245-a92e-a913c6814587') and deleted_at is null
   and exists (select 1 from public.inventory_move m where m.item_id = inventory_item.id)
   and (select coalesce(sum(m.delta), 0) from public.inventory_move m where m.item_id = inventory_item.id) <= 0;
select name, deleted_at is not null as removed from public.inventory_item where id in ('9b665f09-eb1c-47c1-add0-ea93cf5ce987', '06606ff9-ea1f-4245-a92e-a913c6814587');
