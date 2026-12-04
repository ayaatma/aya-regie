-- migration-sequence: 77
-- Migration 2026-11-18: Personnes > Accueil spécifique, les tarifs à justifier et l'accessibilité.
--
-- WHY. The régisseur, 2026-11-18: some places are sold cheaper against a proof (a low quotient
-- familial), and the régie must mark who sent a valid one; people with a handicap (reduced
-- mobility, sight, hearing) must be welcomed and accompanied, written to before the event, and
-- the Responsable of an accessibility pole must see who they are. Both lists come from HelloAsso.
--
-- THE FIRST BUYER PERSONAL DATA THE TOOL KEEPS, AND A HANDICAP IS HEALTH DATA (RGPD art. 9).
-- Decided 2026-11-18:
--   - only the people concerned are kept (a tariff to justify, or an answer to the question the
--     régie picked); adding somebody by hand searches HelloAsso live and keeps nothing else;
--   - every row of an event is deleted `retention_days` (30 by default) after its end, by
--     private.apply_special_retention(), daily through pg_cron, with the mails written to them;
--   - read by the régie of the event, and by code by the Responsables of the poles the régie
--     ticked (get_special_guests), nobody else.
--
-- WHAT CHANGES.
--   special_setting (per event): tariffs to justify, questions read, the questions HelloAsso
--     showed (labels only), the categories of need, the retention, the poles that see the list.
--   special_guest: one HelloAsso item (a ticket) per row, written by the function helloasso's
--     sync and by the régie (states, categories, notes, people added by hand).
--   mail_log.person_kind accepts 'public' (a mail to one of them, person_key = the item id).
--   A trigger deletes the mails of a row deleted.
--   public.get_special_guests(code): anon, behind the code gate.
--
-- PEOPLE ALREADY IMPORTED: nothing about a bénévole or an orga changes. No min_plan_format change:
-- the plan does not carry any of it.
--
-- APPLY AFTER 76, THEN REDEPLOY THE FUNCTIONS helloasso AND send-mail, THEN THE FRONT. Idempotent.

create table if not exists special_setting (
  event_id        uuid primary key references event(id) on delete cascade,
  -- Names of HelloAsso tariffs sold against a proof.
  proof_tariffs   text[] not null default '{}',
  -- Labels of the HelloAsso questions whose answers say a need (any form, any wording).
  questions       text[] not null default '{}',
  -- The labels the last sync met, to offer them. Labels only: never an answer.
  questions_seen  text[] not null default '{}',
  -- [{ key, label }]: what a need is filed under, picked by hand by the régie.
  categories      jsonb not null default '[{"key":"mobilite","label":"Mobilité réduite (PMR)"},{"key":"vue","label":"Handicap visuel"},{"key":"ouie","label":"Handicap auditif"},{"key":"autre","label":"Autre besoin"}]'::jsonb
                  check (jsonb_typeof(categories) = 'array'),
  retention_days  int not null default 30 check (retention_days between 1 and 730),
  -- Keys of the poles whose Responsables (and those of their sub-poles) see the list.
  poles           text[] not null default '{}',
  updated_at      timestamptz not null default now()
);

create table if not exists special_guest (
  event_id         uuid not null references event(id) on delete cascade,
  -- HelloAsso's item id: one ticket, one person.
  item_id          text not null check (btrim(item_id) <> ''),
  first_name       text not null default '',
  last_name        text not null default '',
  email            text not null default '',
  tariff           text not null default '',
  -- In « Tarifs à justifier »: by its tariff, or added by hand (kept whatever the tariff).
  proof            boolean not null default false,
  manual_proof     boolean not null default false,
  proof_state      text not null default 'a_valider' check (proof_state in ('a_valider', 'valide', 'refuse')),
  -- In « Accessibilité »: by an answer, or added by hand.
  access           boolean not null default false,
  manual_access    boolean not null default false,
  -- The answer(s) to the questions picked, as HelloAsso gave them.
  access_answer    text not null default '',
  -- Keys of special_setting.categories, picked by the régie after reading the answer.
  access_categories text[] not null default '{}',
  -- Read and set aside: no need to welcome (an answer « non », « rien »...). Back to read when the
  -- answer changes.
  access_ignored   boolean not null default false,
  note             text not null default '',
  -- Cancelled or refunded on HelloAsso since: kept, shown, never written to.
  cancelled        boolean not null default false,
  synced_at        timestamptz,
  updated_at       timestamptz not null default now(),
  primary key (event_id, item_id),
  constraint special_guest_sizes check (
    length(first_name) <= 200 and length(last_name) <= 200 and length(email) <= 320 and length(tariff) <= 300
    and length(access_answer) <= 4000 and length(note) <= 4000)
);

alter table special_setting enable row level security;
alter table special_guest enable row level security;

do $special$
declare
  t text;
begin
  foreach t in array array['special_setting', 'special_guest'] loop
    execute format('drop policy if exists %I on public.%I', t || '_member_read', t);
    execute format('drop policy if exists %I on public.%I', t || '_member_write', t);
    execute format('create policy %I on public.%I for select to authenticated using (event_id in (select private.readable_events()))', t || '_member_read', t);
    execute format('create policy %I on public.%I for all to authenticated using (event_id in (select private.writable_events())) with check (event_id in (select private.writable_events()))', t || '_member_write', t);
    execute format('revoke all on table public.%I from anon', t);
  end loop;
end;
$special$;

-- A mail to one of them goes through send-mail like every other, recorded under 'public'.
alter table mail_log drop constraint if exists mail_log_person_kind_check;
alter table mail_log add constraint mail_log_person_kind_check
  check (person_kind in ('benevole', 'orga', 'artiste', 'extra', 'public'));

-- A row gone takes its mails with it (the browser may not delete from mail_log).
create or replace function private.special_guest_forget_mails()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
begin
  delete from mail_log where event_id = old.event_id and person_kind = 'public' and person_key = old.item_id;
  return old;
end;
$fn$;

revoke all on function private.special_guest_forget_mails() from public, anon, authenticated;

drop trigger if exists special_guest_forget_mails on special_guest;
create trigger special_guest_forget_mails after delete on special_guest
  for each row execute function private.special_guest_forget_mails();

-- ---------------------------------------------------------------------------
-- Retention: `retention_days` after the end of the event, everything goes.
-- ---------------------------------------------------------------------------

create or replace function private.apply_special_retention()
returns int
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_gone int := 0;
  n int;
  e record;
begin
  for e in
    select ev.id
    from event ev
    left join special_setting s on s.event_id = ev.id
    where ev.starts_at + make_interval(secs => (ev.length_hours * 3600)::float8)
          + make_interval(days => coalesce(s.retention_days, 30)) < now()
  loop
    delete from special_guest where event_id = e.id;
    get diagnostics n = row_count;
    v_gone := v_gone + n;
    -- Mails of rows deleted earlier by hand are gone already; these are any left over.
    delete from mail_log where event_id = e.id and person_kind = 'public';
  end loop;
  return v_gone;
end;
$fn$;

revoke all on function private.apply_special_retention() from public, anon, authenticated;

do $do$
begin
  begin
    create extension if not exists pg_cron with schema pg_catalog;
  exception when others then
    raise notice 'pg_cron indisponible (%): select private.apply_special_retention(); à la main.', sqlerrm;
    return;
  end;
  perform cron.schedule('aya-accueil-specifique', '29 3 * * *', 'select private.apply_special_retention()');
end;
$do$;

-- ---------------------------------------------------------------------------
-- The Responsables of the poles ticked, by their code.
-- ---------------------------------------------------------------------------

-- Whether this orga holds a pole the régie ticked, or a sub-pole of one, or the parent of one.
create or replace function private.special_reader(p_event uuid, p_kind text, p_person uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $fn$
  select p_kind = 'orga' and exists (
    select 1
    from leader_role r
    join pole p on p.id = r.pole_id
    left join pole parent on parent.id = p.parent_id
    join special_setting s on s.event_id = p_event
    where r.organiser_id = p_person
      and p.event_id = p_event
      and (p.key = any (s.poles) or parent.key = any (s.poles)
           or exists (select 1 from pole child where child.parent_id = p.id and child.key = any (s.poles)))
  );
$fn$;

revoke all on function private.special_reader(uuid, text, uuid) from public, anon, authenticated;

-- Null for an unknown code or a person who may not read it; the list otherwise (maybe empty).
create or replace function public.get_special_guests(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
volatile
as $fn$
declare
  me record;
  v_categories jsonb;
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
  if not private.special_reader(me.event_id, me.kind, me.person_id) then
    return null;
  end if;
  select coalesce(s.categories, '[]'::jsonb) into v_categories from special_setting s where s.event_id = me.event_id;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'prenom', g.first_name,
             'nom', g.last_name,
             'email', g.email,
             'tarif', g.tariff,
             'justificatif', case when g.proof then g.proof_state end,
             'besoins', case when g.access and not g.access_ignored then
                          (select coalesce(jsonb_agg(c->>'label' order by ord), '[]'::jsonb)
                           from jsonb_array_elements(v_categories) with ordinality as t(c, ord)
                           where c->>'key' = any (g.access_categories)) end,
             'reponse', case when g.access and not g.access_ignored then g.access_answer end,
             'note', g.note)
           order by lower(g.last_name), lower(g.first_name))
    from special_guest g
    where g.event_id = me.event_id
      and not g.cancelled
      and (g.proof or (g.access and not g.access_ignored))
  ), '[]'::jsonb);
end;
$fn$;

revoke all on function public.get_special_guests(text) from public;
grant execute on function public.get_special_guests(text) to anon, authenticated;
