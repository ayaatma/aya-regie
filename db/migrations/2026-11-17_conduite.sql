-- migration-sequence: 72
-- Migration 2026-11-17: la conduite, par pôle et par créneau.
--
-- WHY. The régisseur, 2026-11-17: each pole, sub-pole and créneau gets a text « style Word » with
-- pictures, in two tabs, Info Bénévole and Info Responsable; a bénévole reads the first on their
-- page for their poles and créneaux, a Responsable both for what they run.
--
-- WHAT CHANGES.
--   table conduite (outside the plan), its policies (régie reads and writes, nobody else).
--   private.conduite_person, private.conduite_scope, public.get_conduite_index and
--   public.get_conduite (anon, by code, behind the code gate).
--
-- PEOPLE ALREADY IMPORTED: nothing about a person changes. No min_plan_format change: the plan
-- does not carry the conduite.
--
-- APPLY AFTER 71. Idempotent.

-- ---------------------------------------------------------------------------
-- La conduite, 2026-11-17: a text per pole and per créneau, « Info Bénévole » and « Info
-- Responsable », written by the régie and read on the personal pages. See tools/src/conduite.ts.
--
-- OUTSIDE THE PLAN on purpose: a rich text with pictures in it (inline, shrunk by the browser),
-- which every version of the plan's history would otherwise copy. Keyed on the KEYS of the plan
-- (pole.key, shift.key, « montage:<événement> »), which survive a save where the row ids do not.
-- A target that disappears leaves its conduite unread: nobody is on it any more.
-- ---------------------------------------------------------------------------

create table if not exists conduite (
  event_id    uuid not null references event(id) on delete cascade,
  target_kind text not null check (target_kind in ('pole', 'shift', 'event')),
  target_key  text not null check (btrim(target_key) <> ''),
  audience    text not null check (audience in ('benevole', 'responsable')),
  -- A TipTap (ProseMirror) document. Never HTML: the pages draw it through the same editor,
  -- read only, which knows no node it was not given.
  doc         jsonb not null check (jsonb_typeof(doc) = 'object' and doc->>'type' = 'doc'),
  -- The text without formatting, for the régie's listing. Written by the browser.
  plain       text not null default '',
  updated_at  timestamptz not null default now(),
  updated_by  uuid default auth.uid(),
  primary key (event_id, target_kind, target_key, audience),
  -- Pictures included. The browser shrinks every picture well under this.
  constraint conduite_size check (octet_length(doc::text) <= 4000000)
);

alter table conduite enable row level security;

drop policy if exists conduite_member_read on conduite;
drop policy if exists conduite_member_write on conduite;
-- The régie only writes (decided 2026-11-17: régisseurs first, responsables perhaps later).
create policy conduite_member_read on conduite for select to authenticated
  using (event_id in (select private.readable_events()));
create policy conduite_member_write on conduite for all to authenticated
  using (event_id in (select private.writable_events()))
  with check (event_id in (select private.writable_events()));

revoke all on table conduite from anon;

-- Who a code is: the event, bénévole or orga, and the row. Nothing for an unknown code.
create or replace function private.conduite_person(p_code text)
returns table (event_id uuid, kind text, person_id uuid)
language sql
stable
security definer
set search_path = public
as $fn$
  select v.event_id, 'benevole'::text, v.id from volunteer v
  where btrim(coalesce(p_code, '')) <> '' and v.access_code = upper(btrim(p_code))
  union all
  select o.event_id, 'orga'::text, o.id from organiser o
  where btrim(coalesce(p_code, '')) <> '' and o.access_code <> '' and o.access_code = upper(btrim(p_code))
  limit 1;
$fn$;

-- What one person may read: the same rule as `conduiteScope` in tools/src/conduite.ts.
create or replace function private.conduite_scope(p_kind text, p_person uuid)
returns table (target_kind text, target_key text, audience text)
language sql
stable
security definer
set search_path = public
as $fn$
  with mine as (
    select s.key as shift_key, p.key as pole_key, parent.key as parent_key
    from shift s
    join pole p on p.id = s.pole_id
    left join pole parent on parent.id = p.parent_id
    where (p_kind = 'benevole' and s.id in (select a.shift_id from assignment a where a.volunteer_id = p_person))
       or (p_kind = 'orga' and s.id in (select os.shift_id from organiser_shift os where os.organiser_id = p_person))
  ),
  led as (
    select p.id, p.key, lp_parent.key as parent_key
    from leader_role r
    join pole lp on lp.id = r.pole_id
    join pole p on p.id = lp.id or p.parent_id = lp.id
    left join pole lp_parent on lp_parent.id = lp.parent_id
    where p_kind = 'orga' and r.organiser_id = p_person
  ),
  both_parts(audience) as (values ('benevole'), ('responsable'))
  select 'shift', shift_key, 'benevole' from mine
  union select 'pole', pole_key, 'benevole' from mine
  union select 'pole', parent_key, 'benevole' from mine where parent_key is not null
  union select 'pole', l.key, b.audience from led l cross join both_parts b
  union select 'shift', s.key, b.audience from led l join shift s on s.pole_id = l.id cross join both_parts b
  union select 'pole', l.parent_key, 'benevole' from led l where l.parent_key is not null
  union select 'event', ph.phase_key || ':' || pe.key, 'benevole'
        from phase_assignment pa
        join phase_event pe on pe.id = pa.phase_event_id
        join phase ph on ph.id = pa.phase_id
        where (p_kind = 'benevole' and pa.volunteer_id = p_person)
           or (p_kind = 'orga' and pa.organiser_id = p_person);
$fn$;

revoke all on function private.conduite_person(text) from public, anon, authenticated;
revoke all on function private.conduite_scope(text, uuid) from public, anon, authenticated;

-- The personal page's list: every target this code may read that has something written for it,
-- with what the page needs to put the « 📝 » at the right place. No text here: a tap asks
-- `get_conduite` for it, so the page stays light however many pictures the régie pasted.
create or replace function public.get_conduite_index(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
volatile
as $fn$
declare
  me record;
begin
  if btrim(coalesce(p_code, '')) = '' then
    return null;
  end if;
  perform private.code_gate();
  select * into me from private.conduite_person(p_code);
  if not found then
    perform private.code_failed();
    return null;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'type',   c.target_kind,
             'cle',    c.target_key,
             'parts',  c.parts,
             'maj',    c.maj,
             'titre',  case c.target_kind
                         when 'pole' then (select coalesce(pp.name || ' / ', '') || p.name
                                           from pole p left join pole pp on pp.id = p.parent_id
                                           where p.event_id = me.event_id and p.key = c.target_key)
                         when 'shift' then (select coalesce(nullif(s.label, ''), coalesce(pp.name || ' / ', '') || p.name)
                                            from shift s join pole p on p.id = s.pole_id left join pole pp on pp.id = p.parent_id
                                            where p.event_id = me.event_id and s.key = c.target_key)
                         else (select pe.label from phase_event pe join phase ph on ph.id = pe.phase_id
                               where ph.event_id = me.event_id and ph.phase_key || ':' || pe.key = c.target_key)
                       end,
             'pole',   case when c.target_kind = 'shift' then
                         (select coalesce(pp.name || ' / ', '') || p.name
                          from shift s join pole p on p.id = s.pole_id left join pole pp on pp.id = p.parent_id
                          where p.event_id = me.event_id and s.key = c.target_key) end,
             'debut',  case when c.target_kind = 'shift' then
                         (select e.starts_at + make_interval(secs => (s.start_hours * 3600)::float8)
                          from shift s join pole p on p.id = s.pole_id join event e on e.id = p.event_id
                          where p.event_id = me.event_id and s.key = c.target_key) end,
             'fin',    case when c.target_kind = 'shift' then
                         (select e.starts_at + make_interval(secs => (s.end_hours * 3600)::float8)
                          from shift s join pole p on p.id = s.pole_id join event e on e.id = p.event_id
                          where p.event_id = me.event_id and s.key = c.target_key) end,
             'phase',  case when c.target_kind = 'event' then split_part(c.target_key, ':', 1) end)
           order by c.target_kind, c.target_key)
    from (
      select k.target_kind, k.target_key,
             jsonb_agg(k.audience order by k.audience) as parts,
             max(k.updated_at) as maj
      from (
        select distinct sc.target_kind, sc.target_key, sc.audience, cd.updated_at
        from private.conduite_scope(me.kind, me.person_id) sc
        join conduite cd on cd.event_id = me.event_id and cd.target_kind = sc.target_kind
                        and cd.target_key = sc.target_key and cd.audience = sc.audience
      ) k
      group by k.target_kind, k.target_key
    ) c
  ), '[]'::jsonb);
end;
$fn$;

-- One target's text, the parts this code may read only.
create or replace function public.get_conduite(p_code text, p_kind text, p_key text)
returns jsonb
language plpgsql
security definer
set search_path = public
volatile
as $fn$
declare
  me record;
begin
  if btrim(coalesce(p_code, '')) = '' then
    return null;
  end if;
  perform private.code_gate();
  select * into me from private.conduite_person(p_code);
  if not found then
    perform private.code_failed();
    return null;
  end if;
  return coalesce((
    select jsonb_object_agg(cd.audience, cd.doc)
    from conduite cd
    where cd.event_id = me.event_id and cd.target_kind = p_kind and cd.target_key = p_key
      and exists (select 1 from private.conduite_scope(me.kind, me.person_id) sc
                  where sc.target_kind = cd.target_kind and sc.target_key = cd.target_key and sc.audience = cd.audience)
  ), '{}'::jsonb);
end;
$fn$;

revoke all on function public.get_conduite_index(text) from public;
revoke all on function public.get_conduite(text, text, text) from public;
grant execute on function public.get_conduite_index(text) to anon, authenticated;
grant execute on function public.get_conduite(text, text, text) to anon, authenticated;
