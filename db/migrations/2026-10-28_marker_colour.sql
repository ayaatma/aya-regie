-- migration-sequence: 52
-- Migration 2026-10-28: la couleur d'un repere de la timeline.
--
-- WHY. The regisseur, 2026-10-28: a repere is picked on the grid, and its name and the colour of
-- its box are changed there. The colour is `colour` (#rrggbb) on each element of event.markers,
-- which is already a jsonb array written whole by write_plan_body: no column, no function changes.
--
-- WHAT CHANGES. Only the format: a tab built before this would load the reperes without their
-- colour and write them back grey.
--
-- APPLY AFTER 51. min_plan_format GOES TO 40. Ships with its deploy.
--
-- Idempotent.

update app_setting set number = 40 where name = 'min_plan_format' and number < 40;
