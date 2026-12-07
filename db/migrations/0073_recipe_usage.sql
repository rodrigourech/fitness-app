-- 0073_recipe_usage.sql
-- Schema, 7 December 2026 (order «Rezepte: Original und angepasste Ansicht», claude/auftrag-rezept-portionen.md): the
-- recipe stays as saved; three optional fields remember the adapted view per recipe:
--   usage           breakfast, light (light main), main, snack or dessert
--   usage_kcal      own kcal target per portion instead of a use
--   usage_portions  preferred number of portions in the recipe view
-- The kcal ranges per use live in user_setting nutrition_targets (usageRanges), no schema needed.
-- Refresh the Data API schema cache afterwards, then push the app. Idempotent.

begin;

alter table public.recipe add column if not exists usage text;
alter table public.recipe add column if not exists usage_kcal smallint;
alter table public.recipe add column if not exists usage_portions smallint;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'recipe_usage_check') then
    alter table public.recipe add constraint recipe_usage_check check (usage is null or usage in ('breakfast', 'light', 'main', 'snack', 'dessert'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'recipe_usage_kcal_check') then
    alter table public.recipe add constraint recipe_usage_kcal_check check (usage_kcal is null or usage_kcal between 50 and 2500);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'recipe_usage_portions_check') then
    alter table public.recipe add constraint recipe_usage_portions_check check (usage_portions is null or usage_portions between 1 and 20);
  end if;
end $$;

commit;

select count(*) as recipes, count(usage) as with_usage from public.recipe where deleted_at is null;
