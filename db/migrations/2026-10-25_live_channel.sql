-- migration-sequence: 44
-- Migration 2026-10-25: le canal temps réel du mode collaboratif, réservé aux régisseurs.
--
-- WHY. Several régisseurs now work on one plan at once. Each tab announces on a Supabase
-- Realtime channel named `plan:<event id>` that it saved a version, and which screen it is on;
-- the others fetch that version through load_plan and merge it into their working copy. The
-- channel is PRIVATE: the repository is public and an event id travels in URLs, so an open
-- channel would show anybody who learns one which régisseurs are on the plan, by name.
--
-- WHAT CHANGES.
--   realtime.messages: two policies, read and write, for `authenticated` on the `plan:` topics.
--   That is the same rule as every planning table (`for all to authenticated using (true)`):
--   being signed in IS being an organiser, the pole leaders and the bénévoles have no account.
--   No plan data goes through the channel, only a version number, a label and a first name.
--
-- Nothing else: no table, no function, no plan format. An older tab simply never joins the
-- channel and keeps merging on a refused save.
--
-- Guarded, so db/schema.sql still runs on a Postgres with no `realtime` schema (the checks).
-- Idempotent.

do $live$
begin
  if to_regclass('realtime.messages') is null then
    raise notice 'Pas de realtime.messages ici: canal temps réel non configuré.';
    return;
  end if;

  execute 'drop policy if exists plan_live_organiser_read on realtime.messages';
  execute $p$
    create policy plan_live_organiser_read on realtime.messages
      for select to authenticated
      using (realtime.topic() like 'plan:%')
  $p$;

  execute 'drop policy if exists plan_live_organiser_write on realtime.messages';
  execute $p$
    create policy plan_live_organiser_write on realtime.messages
      for insert to authenticated
      with check (realtime.topic() like 'plan:%')
  $p$;
end
$live$;
