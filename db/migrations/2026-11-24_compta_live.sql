-- migration-sequence: 83
-- Migration 2026-11-24: le canal temps réel de la compta de l'association.
--
-- WHY. The developer, 2026-11-24 (answer 12a): two trésoriers on la compta de l'association did
-- not see each other, nor each other's changes. The page now joins a Supabase Realtime channel
-- named `compta:<association id>`: presence (who is here, on which tab) and « the compta
-- changed », after which the others read the rows again under row level security. No row of the
-- compta travels through the channel: a topic and a first name.
--
-- WHAT CHANGES.
--   realtime.messages: two policies, read and write, for `authenticated` on the `compta:` topics,
--   restricted to the members of that association (`private.member_associations()`, the same
--   rule as the compta's rows). The `plan:` policies of migration 44 are untouched.
--
-- Without it the channel is refused and the page works as before (« Actualiser », reload on a
-- refused write). Guarded, so db/schema.sql still runs on a Postgres with no `realtime` schema.
-- Idempotent.

do $live$
begin
  if to_regclass('realtime.messages') is null then
    raise notice 'Pas de realtime.messages ici: canal temps réel non configuré.';
    return;
  end if;

  execute 'drop policy if exists compta_live_member_read on realtime.messages';
  execute $p$
    create policy compta_live_member_read on realtime.messages
      for select to authenticated
      using (
        realtime.topic() like 'compta:%'
        and substr(realtime.topic(), 8) in (select a::text from private.member_associations() a)
      )
  $p$;

  execute 'drop policy if exists compta_live_member_write on realtime.messages';
  execute $p$
    create policy compta_live_member_write on realtime.messages
      for insert to authenticated
      with check (
        realtime.topic() like 'compta:%'
        and substr(realtime.topic(), 8) in (select a::text from private.member_associations() a)
      )
  $p$;
end
$live$;
