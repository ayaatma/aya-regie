-- migration-sequence: 82
-- Migration 2026-11-22: la compta de l'association, étape 2 (justificatifs).
--
-- WHY. The developer, 2026-11-22 (answer 3): a bank line classified to a project of the
-- association (its running costs, another activity) needs its proof too, and the trésorerie must
-- be able to open the proofs of the events it keeps the books of.
--
-- 1. A private bucket `compta`, `<association>/<bank line>/<file>`: the association's members read,
--    its trésoriers write. Same limits as the bucket `budget`.
-- 2. The bucket `budget` (`<event>/<piece>/<file>`): a trésorier reads and writes the proofs of the
--    events attached to the association, as they already write those events' budget rows
--    (migration 81). Permissive policies add up: the régie keeps its own.
--
-- The prévu lines of the projects (`compta_item` kind 'plan_line') and the budget's totals
-- (`budget_item` kind 'summary') need nothing here: both tables take any kind.
--
-- APPLY AFTER 81, THEN DEPLOY THE FRONT. Idempotent.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('compta', 'compta', false, 10485760,
        array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists compta_member_select on storage.objects;
drop policy if exists compta_tresorier_insert on storage.objects;
drop policy if exists compta_tresorier_update on storage.objects;
drop policy if exists compta_tresorier_delete on storage.objects;
create policy compta_member_select on storage.objects for select to authenticated
  using (bucket_id = 'compta' and (storage.foldername(name))[1] in (select a::text from private.member_associations() a));
create policy compta_tresorier_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'compta' and (storage.foldername(name))[1] in (select a::text from private.treasurer_associations() a));
create policy compta_tresorier_update on storage.objects for update to authenticated
  using (bucket_id = 'compta' and (storage.foldername(name))[1] in (select a::text from private.treasurer_associations() a))
  with check (bucket_id = 'compta' and (storage.foldername(name))[1] in (select a::text from private.treasurer_associations() a));
create policy compta_tresorier_delete on storage.objects for delete to authenticated
  using (bucket_id = 'compta' and (storage.foldername(name))[1] in (select a::text from private.treasurer_associations() a));

drop policy if exists budget_tresorier_select on storage.objects;
drop policy if exists budget_tresorier_insert on storage.objects;
drop policy if exists budget_tresorier_update on storage.objects;
drop policy if exists budget_tresorier_delete on storage.objects;
create policy budget_tresorier_select on storage.objects for select to authenticated
  using (bucket_id = 'budget' and (storage.foldername(name))[1] in (select e::text from private.treasury_events() e));
create policy budget_tresorier_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'budget' and (storage.foldername(name))[1] in (select e::text from private.treasury_events() e));
create policy budget_tresorier_update on storage.objects for update to authenticated
  using (bucket_id = 'budget' and (storage.foldername(name))[1] in (select e::text from private.treasury_events() e))
  with check (bucket_id = 'budget' and (storage.foldername(name))[1] in (select e::text from private.treasury_events() e));
create policy budget_tresorier_delete on storage.objects for delete to authenticated
  using (bucket_id = 'budget' and (storage.foldername(name))[1] in (select e::text from private.treasury_events() e));
