-- migration-sequence: 81
-- Migration 2026-11-22: la compta de l'association (étape 1 : comptes bancaires, relevés, rapprochement, projets).
--
-- WHY. The developer, 2026-11-22: the tool should keep the whole association's accounts, with the
-- detail per event. Until now everything hung off one event. An ASSOCIATION now owns the bank
-- accounts, their statements and the projects; each event of the tool may belong to one. In
-- accounting terms the event is an analytic axis (a project) of the association's books. See
-- .claude/memory/feature_association_compta.md.
--
-- WHO. Two roles, held per association, separate from the per-event roles:
--   tresorier  reads and writes the association's compta, and writes the budget of every event
--              attached to the association (a bank line is matched to a piece of that budget);
--   bureau     reads the association's compta.
-- The régie of an event additionally READS the bank lines matched to its own event (event_id on
-- the row), never the rest of the account: a statement carries other projects' salaries.
--
-- ONE ROW PER THING (compta_item), as budget_item: an account, a statement, a bank line, a project.
-- `event_id` is a real column, not a field of `data`, because the policy reads it.
--
-- ROLES ARE ADDED BY RPC (existing accounts only in this step). Nothing is created by this
-- migration: the first trésorier creates the association from the tool (create_association),
-- which attaches the events they administer.
--
-- APPLY, THEN DEPLOY THE FRONT. Idempotent. No min_plan_format change.

-- ---------------------------------------------------------------------------
-- 1. The association, its members, its events
-- ---------------------------------------------------------------------------

create table if not exists association (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(btrim(name)) between 1 and 120),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null
);

create table if not exists association_member (
  association_id uuid not null references association(id) on delete cascade,
  user_id        uuid not null references auth.users(id) on delete cascade,
  role           text not null check (role in ('tresorier', 'bureau')),
  added_at       timestamptz not null default now(),
  added_by       uuid references auth.users(id) on delete set null,
  primary key (association_id, user_id)
);
create index if not exists association_member_user_idx on association_member (user_id);

alter table event add column if not exists association_id uuid references association(id) on delete set null;
create index if not exists event_association_idx on event (association_id) where association_id is not null;

alter table association enable row level security;
alter table association_member enable row level security;

create or replace function private.member_associations()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $fn$
  select m.association_id from public.association_member m where m.user_id = auth.uid() and private.mfa_ok();
$fn$;

create or replace function private.treasurer_associations()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $fn$
  select m.association_id from public.association_member m
  where m.user_id = auth.uid() and m.role = 'tresorier' and private.mfa_ok();
$fn$;

-- The events whose budget a trésorier may write: those of their associations.
create or replace function private.treasury_events()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $fn$
  select e.id from public.event e where e.association_id in (select private.treasurer_associations());
$fn$;

revoke all on function private.member_associations() from public, anon;
revoke all on function private.treasurer_associations() from public, anon;
revoke all on function private.treasury_events() from public, anon;
grant execute on function private.member_associations() to authenticated;
grant execute on function private.treasurer_associations() to authenticated;
grant execute on function private.treasury_events() to authenticated;

drop policy if exists association_member_select on association;
create policy association_member_select on association for select to authenticated
  using (id in (select private.member_associations()));
grant select on association to authenticated;

drop policy if exists association_member_select on association_member;
create policy association_member_select on association_member for select to authenticated
  using (association_id in (select private.member_associations()));
grant select on association_member to authenticated;

-- ---------------------------------------------------------------------------
-- 2. The compta rows
-- ---------------------------------------------------------------------------

create table if not exists compta_item (
  association_id uuid not null references association(id) on delete cascade,
  -- 'account', 'statement', 'bank_line', 'project'. Free text: a new kind needs no migration.
  kind       text not null,
  item_id    text not null,
  -- The event a bank line is matched or classified to, so that event's régie can read it.
  event_id   uuid references event(id) on delete set null,
  data       jsonb not null default '{}'::jsonb,
  sort_order int not null default 0,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  primary key (association_id, kind, item_id),
  constraint compta_item_kind_size check (length(kind) <= 40 and length(item_id) <= 80),
  constraint compta_item_data_size check (pg_column_size(data) <= 65536)
);

create index if not exists compta_item_assoc on compta_item (association_id, kind);
create index if not exists compta_item_event on compta_item (event_id) where event_id is not null;

alter table compta_item enable row level security;

drop policy if exists compta_item_select on compta_item;
drop policy if exists compta_item_insert on compta_item;
drop policy if exists compta_item_update on compta_item;
drop policy if exists compta_item_delete on compta_item;
create policy compta_item_select on compta_item for select to authenticated
  using (association_id in (select private.member_associations())
         or event_id in (select private.writable_events()));
create policy compta_item_insert on compta_item for insert to authenticated
  with check (association_id in (select private.treasurer_associations()));
create policy compta_item_update on compta_item for update to authenticated
  using (association_id in (select private.treasurer_associations()))
  with check (association_id in (select private.treasurer_associations()));
create policy compta_item_delete on compta_item for delete to authenticated
  using (association_id in (select private.treasurer_associations()));

grant select, insert, update, delete on compta_item to authenticated;

-- Same stamp as the budget: who touched a row last, and when, set by the base.
drop trigger if exists compta_item_stamp on compta_item;
create trigger compta_item_stamp before insert or update on compta_item
  for each row execute function private.budget_item_stamp();

-- ---------------------------------------------------------------------------
-- 3. A trésorier writes the budget of the association's events
-- ---------------------------------------------------------------------------
-- Permissive policies add up: the régie keeps its own, the trésorier gets these. Only the
-- budget, never the planning: a trésorier who is not in the event's régie sees no volunteer.

drop policy if exists budget_item_tresorier_select on budget_item;
drop policy if exists budget_item_tresorier_insert on budget_item;
drop policy if exists budget_item_tresorier_update on budget_item;
drop policy if exists budget_item_tresorier_delete on budget_item;
create policy budget_item_tresorier_select on budget_item for select to authenticated
  using (event_id in (select private.treasury_events()));
create policy budget_item_tresorier_insert on budget_item for insert to authenticated
  with check (event_id in (select private.treasury_events()));
create policy budget_item_tresorier_update on budget_item for update to authenticated
  using (event_id in (select private.treasury_events()))
  with check (event_id in (select private.treasury_events()));
create policy budget_item_tresorier_delete on budget_item for delete to authenticated
  using (event_id in (select private.treasury_events()));

-- ---------------------------------------------------------------------------
-- 4. The RPCs
-- ---------------------------------------------------------------------------

-- The associations of the caller, with the caller's role: the event list shows them.
create or replace function public.my_associations()
returns table (id uuid, name text, role text)
language sql
stable
security definer
set search_path = public
as $fn$
  select a.id, a.name, m.role
  from association a
  join association_member m on m.association_id = a.id
  where m.user_id = auth.uid() and private.mfa_ok()
  order by a.name;
$fn$;

-- The events of an association, for any of its members (a bureau member may be in no event).
create or replace function public.association_events(p_association uuid)
returns table (id uuid, name text, starts_at text)
language sql
stable
security definer
set search_path = public
as $fn$
  select e.id, e.name, as_iso(e.starts_at)
  from event e
  where e.association_id = p_association
    and p_association in (select private.member_associations())
  order by e.starts_at desc;
$fn$;

-- The first trésorier creates the association and attaches events they administer.
create or replace function public.create_association(p_name text, p_event_ids uuid[])
returns uuid
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_id uuid;
  v_event uuid;
begin
  if auth.uid() is null or not private.mfa_ok() then
    raise exception 'create_association: connexion requise';
  end if;
  if length(btrim(coalesce(p_name, ''))) = 0 then
    raise exception 'create_association: le nom de l''association est vide';
  end if;
  foreach v_event in array coalesce(p_event_ids, '{}'::uuid[]) loop
    if not coalesce(v_event in (select private.admin_events()), false) then
      raise exception 'create_association: seule l''administration d''un événement peut le rattacher';
    end if;
  end loop;
  insert into association (name, created_by) values (btrim(p_name), auth.uid()) returning id into v_id;
  insert into association_member (association_id, user_id, role, added_by) values (v_id, auth.uid(), 'tresorier', auth.uid());
  update event set association_id = v_id where id = any(coalesce(p_event_ids, '{}'::uuid[])) and association_id is null;
  return v_id;
end;
$fn$;

create or replace function public.rename_association(p_association uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = public
as $fn$
begin
  if not coalesce(p_association in (select private.treasurer_associations()), false) then
    raise exception 'rename_association: réservé à la trésorerie de l''association';
  end if;
  if length(btrim(coalesce(p_name, ''))) = 0 then
    raise exception 'rename_association: le nom est vide';
  end if;
  update association set name = btrim(p_name) where id = p_association;
end;
$fn$;

-- Attach (or detach) an event: trésorier of the association AND administration of the event.
create or replace function public.attach_event(p_association uuid, p_event uuid, p_attach boolean)
returns void
language plpgsql
security definer
set search_path = public
as $fn$
begin
  if not coalesce(p_association in (select private.treasurer_associations()), false) then
    raise exception 'attach_event: réservé à la trésorerie de l''association';
  end if;
  if not coalesce(p_event in (select private.admin_events()), false) then
    raise exception 'attach_event: il faut aussi être dans l''administration de l''événement';
  end if;
  if p_attach then
    update event set association_id = p_association where id = p_event and association_id is null;
    if not found then
      raise exception 'attach_event: cet événement appartient déjà à une association';
    end if;
  else
    update event set association_id = null where id = p_event and association_id = p_association;
  end if;
end;
$fn$;

create or replace function public.list_association_members(p_association uuid)
returns table (user_id uuid, email text, role text, added_at text, is_me boolean, last_sign_in text)
language sql
stable
security definer
set search_path = public
as $fn$
  select m.user_id, u.email::text, m.role, as_iso(m.added_at), m.user_id = auth.uid(), as_iso(u.last_sign_in_at)
  from association_member m
  join auth.users u on u.id = m.user_id
  where m.association_id = p_association
    and p_association in (select private.member_associations())
  order by m.role desc, u.email;
$fn$;

-- An EXISTING account only, in this step: `inconnu` otherwise (the screen says how to proceed).
create or replace function public.add_association_member(p_association uuid, p_email text, p_role text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_user uuid;
  v_role text;
begin
  if not coalesce(p_association in (select private.treasurer_associations()), false) then
    raise exception 'add_association_member: réservé à la trésorerie de l''association';
  end if;
  if p_role not in ('tresorier', 'bureau') then
    raise exception 'add_association_member: rôle inconnu %', p_role;
  end if;
  select u.id into v_user from auth.users u where lower(u.email) = lower(btrim(coalesce(p_email, ''))) limit 1;
  if v_user is null then
    return jsonb_build_object('ok', false, 'reason', 'inconnu');
  end if;
  select m.role into v_role from association_member m where m.association_id = p_association and m.user_id = v_user;
  if v_role is not null then
    return jsonb_build_object('ok', true, 'status', 'deja', 'role', v_role);
  end if;
  insert into association_member (association_id, user_id, role, added_by) values (p_association, v_user, p_role, auth.uid());
  return jsonb_build_object('ok', true, 'status', 'ajoute', 'role', p_role);
end;
$fn$;

create or replace function public.set_association_member_role(p_association uuid, p_user_id uuid, p_role text)
returns void
language plpgsql
security definer
set search_path = public
as $fn$
begin
  if not coalesce(p_association in (select private.treasurer_associations()), false) then
    raise exception 'set_association_member_role: réservé à la trésorerie de l''association';
  end if;
  if p_role not in ('tresorier', 'bureau') then
    raise exception 'set_association_member_role: rôle inconnu %', p_role;
  end if;
  perform 1 from association where id = p_association for update;
  if p_role <> 'tresorier'
     and (select role from association_member where association_id = p_association and user_id = p_user_id) = 'tresorier'
     and (select count(*) from association_member where association_id = p_association and role = 'tresorier') <= 1 then
    raise exception 'set_association_member_role: l''association doit garder au moins une personne à la trésorerie';
  end if;
  update association_member set role = p_role where association_id = p_association and user_id = p_user_id;
  if not found then
    raise exception 'set_association_member_role: cette personne n''est pas membre';
  end if;
end;
$fn$;

create or replace function public.remove_association_member(p_association uuid, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $fn$
begin
  if not coalesce(p_association in (select private.treasurer_associations()), false) then
    raise exception 'remove_association_member: réservé à la trésorerie de l''association';
  end if;
  perform 1 from association where id = p_association for update;
  if (select role from association_member where association_id = p_association and user_id = p_user_id) = 'tresorier'
     and (select count(*) from association_member where association_id = p_association and role = 'tresorier') <= 1 then
    raise exception 'remove_association_member: l''association doit garder au moins une personne à la trésorerie';
  end if;
  delete from association_member where association_id = p_association and user_id = p_user_id;
end;
$fn$;

revoke all on function public.my_associations() from public, anon;
revoke all on function public.association_events(uuid) from public, anon;
revoke all on function public.create_association(text, uuid[]) from public, anon;
revoke all on function public.rename_association(uuid, text) from public, anon;
revoke all on function public.attach_event(uuid, uuid, boolean) from public, anon;
revoke all on function public.list_association_members(uuid) from public, anon;
revoke all on function public.add_association_member(uuid, text, text) from public, anon;
revoke all on function public.set_association_member_role(uuid, uuid, text) from public, anon;
revoke all on function public.remove_association_member(uuid, uuid) from public, anon;
grant execute on function public.my_associations() to authenticated;
grant execute on function public.association_events(uuid) to authenticated;
grant execute on function public.create_association(text, uuid[]) to authenticated;
grant execute on function public.rename_association(uuid, text) to authenticated;
grant execute on function public.attach_event(uuid, uuid, boolean) to authenticated;
grant execute on function public.list_association_members(uuid) to authenticated;
grant execute on function public.add_association_member(uuid, text, text) to authenticated;
grant execute on function public.set_association_member_role(uuid, uuid, text) to authenticated;
grant execute on function public.remove_association_member(uuid, uuid) to authenticated;
