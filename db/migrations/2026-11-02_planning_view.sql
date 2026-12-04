-- migration-sequence: 57
-- Migration 2026-11-02: la vue du planning, par compte et par planning.
--
-- WHY. The regisseur, 2026-11-02: the planning must come back as it was left, zoom, horizontal
-- and vertical position, the moment framed, the folds, the grid's filters and the « Disponibles »
-- pane's moment and filters, per regisseur, on any machine signed in with the same account.
--
-- WHAT CHANGES.
--   planning_view: one row per (account, event), the view as one jsonb document the front alone
--     reads (app/src/components/planningView.ts). NOT IN THE PLAN DOCUMENT: it is nobody else's,
--     it never enters a save, a version or the collaborative channel.
--   get_planning_view(event) / put_planning_view(event, view): the caller's own row only. Security
--     invoker, so the row level policy below is the enforcement: auth.uid() = user_id.
--
-- APPLY AFTER 56. No min_plan_format change: no plan field moves, and a tab built before this
-- simply never calls the two functions. Ships with its deploy (the front calls them, and falls
-- back to this browser's copy when they are missing).
--
-- Idempotent.

create table if not exists planning_view (
  user_id    uuid not null default auth.uid(),
  event_id   uuid not null references event(id) on delete cascade,
  view       jsonb not null check (jsonb_typeof(view) = 'object'),
  updated_at timestamptz not null default now(),
  primary key (user_id, event_id)
);

alter table planning_view enable row level security;

drop policy if exists planning_view_own_select on planning_view;
drop policy if exists planning_view_own_insert on planning_view;
drop policy if exists planning_view_own_update on planning_view;
create policy planning_view_own_select on planning_view for select to authenticated using (user_id = auth.uid());
create policy planning_view_own_insert on planning_view for insert to authenticated with check (user_id = auth.uid());
create policy planning_view_own_update on planning_view for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create or replace function public.get_planning_view(p_event_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  select pv.view from planning_view pv where pv.user_id = auth.uid() and pv.event_id = p_event_id;
$$;

create or replace function public.put_planning_view(p_event_id uuid, p_view jsonb)
returns void
language sql
security invoker
set search_path = public
as $$
  insert into planning_view (user_id, event_id, view, updated_at)
  values (auth.uid(), p_event_id, p_view, now())
  on conflict (user_id, event_id) do update set view = excluded.view, updated_at = now();
$$;

revoke all on function public.get_planning_view(uuid) from public, anon;
revoke all on function public.put_planning_view(uuid, jsonb) from public, anon;
grant execute on function public.get_planning_view(uuid) to authenticated;
grant execute on function public.put_planning_view(uuid, jsonb) to authenticated;
