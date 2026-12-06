-- 0069_recipe_folder.sql
-- 6 December 2026, «Auftrag Rezeptordner» (claude/auftrag-rezeptordner.md, decision Rodrigo «ok umsetzen sofort»): every
-- recipe sits in exactly one folder (recipe.folder, free text, null = only under «All recipes»). Initial assignment of the
-- 32 recipes, plus the Instagram source of the six recipes saved on 5 and 6 December with the old tool list.
-- Schema change: refresh the Data API schema cache afterwards, then push the app. Idempotent.

begin;

alter table public.recipe add column if not exists folder text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'recipe_folder_check') then
    alter table public.recipe add constraint recipe_folder_check check (folder is null or length(btrim(folder)) between 1 and 40);
  end if;
end $$;

update public.recipe r
   set folder = v.folder,
       updated_at = greatest(now(), r.updated_at + interval '1 ms')
  from (values
    ('5eec2451-98d0-4dcf-9d7c-6f9429cd6b92'::uuid, 'Hackfleisch'),
    ('c5a0f6d2-0002-4f00-8000-000000000007'::uuid, 'Hackfleisch'),
    ('c5a0f6d2-0002-4f00-8000-00000000000b'::uuid, 'Hackfleisch'),
    ('28ddce9b-6e3d-45d1-847a-13f1b973cbe6'::uuid, 'Hackfleisch'),
    ('eb9cff84-5aa0-47f2-8eff-2bbc885ace6d'::uuid, 'Hackfleisch'),
    ('513b325b-bb19-4a22-b5cd-32d781414516'::uuid, 'Hackfleisch'),
    ('02ac86bc-3911-4037-923a-027b2b247f82'::uuid, 'Hackfleisch'),
    ('c5a0f6d2-0002-4f00-8000-000000000001'::uuid, 'Hackfleisch'),
    ('67d1bc3e-fcf7-4fcd-b423-a4a0854345d0'::uuid, 'Hackfleisch'),
    ('c5a0f6d2-0002-4f00-8000-000000000006'::uuid, 'Poulet'),
    ('c5a0f6d2-0002-4f00-8000-00000000000c'::uuid, 'Poulet'),
    ('c5a0f6d2-0002-4f00-8000-000000000002'::uuid, 'Poulet'),
    ('631f7e77-9814-4485-ae09-b359ab4306d9'::uuid, 'Poulet'),
    ('c0d4cf95-15b1-430c-8ac2-9001b77d669f'::uuid, 'Poulet'),
    ('2af85d45-a83b-4e7e-bec9-216f0ea011a2'::uuid, 'Poulet'),
    ('20eb58c8-1de2-45a7-b053-308801ab533c'::uuid, 'Pizza & Blech'),
    ('c05755f1-ebde-43b4-b314-47f000de6349'::uuid, 'Pizza & Blech'),
    ('c5a0f6d2-0002-4f00-8000-000000000008'::uuid, 'Pizza & Blech'),
    ('2cfa02f3-855b-4d71-8676-888178e0b8b1'::uuid, 'Pizza & Blech'),
    ('1b23ef05-9752-4d5e-b8c7-06eae4374379'::uuid, 'Pizza & Blech'),
    ('68f429e7-1121-46e2-b932-3a48df7ae7fd'::uuid, 'Pizza & Blech'),
    ('9de74508-56ba-4f07-ad35-bb5369bee675'::uuid, 'Tiramisu'),
    ('07f8e0e7-5cc2-457d-af6f-f825034d3b6e'::uuid, 'Tiramisu'),
    ('ffc7fc61-54f6-43bd-9a53-638fb8598aa8'::uuid, 'Tiramisu'),
    ('5e1ec773-bf75-4655-a1aa-47bc9fa2a586'::uuid, 'Frühstück'),
    ('c5a0f6d2-0002-4f00-8000-00000000000d'::uuid, 'Frühstück'),
    ('c5a0f6d2-0002-4f00-8000-000000000009'::uuid, 'Frühstück'),
    ('ee6f6108-1509-4b47-93b8-f4684d39b042'::uuid, 'Backen'),
    ('1a6068f9-0ff5-44a1-87f8-fd2fcb0afc4a'::uuid, 'Backen'),
    ('c5fd5e59-b3d9-42e9-b4fe-b3a292022bb2'::uuid, 'Backen'),
    ('a84d5937-7beb-4af3-aee4-ae4baa3618ec'::uuid, 'Snacks'),
    ('c5a0f6d2-0002-4f00-8000-00000000000a'::uuid, 'Snacks')
  ) as v(id, folder)
 where r.id = v.id and r.folder is distinct from v.folder;

update public.recipe r
   set source = 'instagram',
       source_ref = coalesce(r.source_ref, v.ref),
       updated_at = greatest(now(), r.updated_at + interval '1 ms')
  from (values
    ('5e1ec773-bf75-4655-a1aa-47bc9fa2a586'::uuid, '@dianaconforti.fit'),
    ('2cfa02f3-855b-4d71-8676-888178e0b8b1'::uuid, null),
    ('1a6068f9-0ff5-44a1-87f8-fd2fcb0afc4a'::uuid, null),
    ('1b23ef05-9752-4d5e-b8c7-06eae4374379'::uuid, '@aymankrl7'),
    ('67d1bc3e-fcf7-4fcd-b423-a4a0854345d0'::uuid, '@smaller_sam.pcos'),
    ('ffc7fc61-54f6-43bd-9a53-638fb8598aa8'::uuid, '@celine_wsn')
  ) as v(id, ref)
 where r.id = v.id and r.source is null;

do $$
begin
  if (select count(*) from public.recipe where deleted_at is null and folder is not null) < 32 then
    raise exception 'Not all 32 recipes have a folder';
  end if;
end $$;

commit;

-- Check
select folder, count(*) as recipes from public.recipe where deleted_at is null group by folder order by folder;
