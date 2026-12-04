-- migration-sequence: 78
-- Migration 2026-11-19: le Budget (prévisionnel, pièces, staff, merch, trésorerie, soir J, bilan).
--
-- WHY. The régisseur, 2026-11-18 to 2026-11-19: replace the association's budget spreadsheets
-- (prévisionnel, one purchase journal per pôle, artists, technical salaries, merch) by a Budget
-- group in the tool, for before, during and after the event, reserved to the régisseurs. Built
-- after three rounds on a standalone demo; see .claude/memory/feature_budget.md.
--
-- ONE ROW PER THING, NOT ONE DOCUMENT. Two people keep the budget at the same time. A row per
-- line, piece, person, article or caisse means each save touches what was edited and nothing
-- else: one person's edit of a line never overwrites the other's new invoice. `data` is jsonb
-- because the shape is young and moves with every round of feedback; the app reads it through
-- one typed module (app/src/budget/model.ts) and tolerates missing fields.
--
-- READ AND WRITTEN BY THE RÉGIE ONLY (writable_events: roles admin and regie, MFA honoured).
-- A Responsable, a bénévole, a code: nothing. Salaries and reimbursements are in here.
--
-- THE PROOFS (justificatifs) go to a private bucket `budget`, `<event id>/<piece id>/<file>`,
-- 10 MB, PDF and images, read through signed URLs, under the same rule.
--
-- PEOPLE ALREADY IMPORTED: nothing changes. No min_plan_format change: the plan carries none of it.
--
-- APPLY AFTER 77, THEN DEPLOY THE FRONT. Idempotent.

create table if not exists budget_item (
  event_id   uuid not null references event(id) on delete cascade,
  -- 'settings', 'line', 'piece', 'scenario', 'tarif', 'staff', 'staff_pole', 'profile',
  -- 'fonction', 'artist', 'merch', 'caisse'. Free text on purpose: a new kind needs no migration.
  kind       text not null,
  item_id    text not null,
  data       jsonb not null default '{}'::jsonb,
  sort_order int not null default 0,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  primary key (event_id, kind, item_id),
  constraint budget_item_kind_size check (length(kind) <= 40 and length(item_id) <= 80),
  -- A row is a line or a person, never a file: 64 KB is far above any of them.
  constraint budget_item_data_size check (pg_column_size(data) <= 65536)
);

create index if not exists budget_item_event on budget_item (event_id, kind);

alter table budget_item enable row level security;

drop policy if exists budget_item_regie_select on budget_item;
drop policy if exists budget_item_regie_insert on budget_item;
drop policy if exists budget_item_regie_update on budget_item;
drop policy if exists budget_item_regie_delete on budget_item;
create policy budget_item_regie_select on budget_item for select to authenticated
  using (event_id in (select private.writable_events()));
create policy budget_item_regie_insert on budget_item for insert to authenticated
  with check (event_id in (select private.writable_events()));
create policy budget_item_regie_update on budget_item for update to authenticated
  using (event_id in (select private.writable_events()))
  with check (event_id in (select private.writable_events()));
create policy budget_item_regie_delete on budget_item for delete to authenticated
  using (event_id in (select private.writable_events()));

grant select, insert, update, delete on budget_item to authenticated;

-- Who touched a row last, and when: stamped here so a browser cannot lie about it.
create or replace function private.budget_item_stamp()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end;
$fn$;

revoke all on function private.budget_item_stamp() from public, anon, authenticated;

drop trigger if exists budget_item_stamp on budget_item;
create trigger budget_item_stamp before insert or update on budget_item
  for each row execute function private.budget_item_stamp();

-- ---------------------------------------------------------------------------
-- The proofs
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('budget', 'budget', false, 10485760,
        array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists budget_regie_select on storage.objects;
drop policy if exists budget_regie_insert on storage.objects;
drop policy if exists budget_regie_update on storage.objects;
drop policy if exists budget_regie_delete on storage.objects;
create policy budget_regie_select on storage.objects for select to authenticated
  using (bucket_id = 'budget' and (storage.foldername(name))[1] in (select e::text from private.writable_events() e));
create policy budget_regie_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'budget' and (storage.foldername(name))[1] in (select e::text from private.writable_events() e));
create policy budget_regie_update on storage.objects for update to authenticated
  using (bucket_id = 'budget' and (storage.foldername(name))[1] in (select e::text from private.writable_events() e))
  with check (bucket_id = 'budget' and (storage.foldername(name))[1] in (select e::text from private.writable_events() e));
create policy budget_regie_delete on storage.objects for delete to authenticated
  using (bucket_id = 'budget' and (storage.foldername(name))[1] in (select e::text from private.writable_events() e));
