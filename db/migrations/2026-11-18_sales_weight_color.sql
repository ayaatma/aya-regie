-- migration-sequence: 76
-- Migration 2026-11-18: Suivi > Ventes, un tarif qui compte pour plusieurs places, et une couleur
-- de fond par courbe.
--
-- WHY. The régisseur, 2026-11-18, after the first real HelloAsso reading: « un pass vaut des fois
-- 2 places » (Pass Co-quine: 2 people, Double Co-quine: 4), so a name sold carries how many times
-- it counts, 1 by default; and a background colour per chart, to tell them apart at a glance.
--
-- WHAT CHANGES. sale_mapping.weight (1 to 50, default 1), sale_curve.color (a palette key, '' for
-- none). Both tables keep their policies of migration 74.
--
-- PEOPLE ALREADY IMPORTED: nothing about a person changes. No min_plan_format change.
--
-- APPLY AFTER 75, WITH THE FRONT THAT READS THEM: the page selects both columns. Idempotent.

alter table public.sale_mapping add column if not exists weight int not null default 1;
alter table public.sale_curve add column if not exists color text not null default '';

do $weight$
begin
  if not exists (select 1 from pg_constraint where conname = 'sale_mapping_weight_range') then
    alter table public.sale_mapping add constraint sale_mapping_weight_range check (weight between 1 and 50);
  end if;
end;
$weight$;
