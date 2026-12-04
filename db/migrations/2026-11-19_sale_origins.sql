-- migration-sequence: 80
-- Migration 2026-11-19: d'où viennent les participants (Suivi > Ventes, sous les courbes).
--
-- WHY. The régisseur, 2026-11-19: a map of where the participants come from, read from a free
-- HelloAsso question where people type their postal code (« 09100 », or « 09 »). Agreed: only the
-- postal answer is kept, never tied to a name.
--
-- WHAT CHANGES.
--   sale_edition.origin_question: the label of the question that holds the postal code, picked by
--     the régie ('' for none). For the current edition the function helloasso reads it at each sync.
--   sale_origin: per edition, ONE ROW PER DISTINCT ANSWER and how many tickets gave it. No ticket id,
--     no date, no tariff, no name: counted inside the function (or the browser, for a past edition's
--     CSV) before anything is written. Replaced whole at each sync or import.
--
-- PEOPLE ALREADY IMPORTED: nothing about a person changes. No min_plan_format change.
--
-- APPLY AFTER 79, THEN REDEPLOY THE FUNCTION helloasso, THEN THE FRONT. Idempotent.

alter table public.sale_edition add column if not exists origin_question text not null default '';

create table if not exists public.sale_origin (
  event_id uuid not null references public.event(id) on delete cascade,
  edition  text not null,
  answer   text not null check (btrim(answer) <> '' and length(answer) <= 60),
  count    int not null check (count > 0),
  primary key (event_id, edition, answer),
  foreign key (event_id, edition) references public.sale_edition(event_id, edition) on delete cascade
);

alter table public.sale_origin enable row level security;

drop policy if exists sale_origin_member_read on public.sale_origin;
drop policy if exists sale_origin_member_write on public.sale_origin;
create policy sale_origin_member_read on public.sale_origin for select to authenticated
  using (event_id in (select private.readable_events()));
create policy sale_origin_member_write on public.sale_origin for all to authenticated
  using (event_id in (select private.writable_events())) with check (event_id in (select private.writable_events()));
revoke all on table public.sale_origin from anon;
