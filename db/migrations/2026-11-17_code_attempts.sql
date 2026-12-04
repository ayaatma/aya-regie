-- migration-sequence: 67
-- Migration 2026-11-17: une limite d'essais sur les codes d'accès (plan sécurité, point 10).
--
-- WHY. Four functions take a code as their only credential and answer the anonymous key:
-- get_volunteer_schedule, get_organiser_planning, answer_step, report_fiche_error (and photo_scope,
-- through get_volunteer_schedule, for the function person-photo). Nothing stopped a script from
-- trying codes one after the other. An 8-character code over 31 letters is about 850 billion
-- possibilities, so guessing one is already out of reach; this is the belt to those braces, and the
-- way a guessing script shows up at all. See .claude/memory/project_security_plan.md.
--
-- WHAT CHANGES.
--   private.code_attempt: one row per code that matched nobody, with the caller it came from.
--     Rows older than a day are dropped as new ones arrive.
--   private.code_caller(): who is calling, from the request headers PostgREST hands over
--     (cf-connecting-ip, else the first x-forwarded-for, else « inconnu »).
--   private.code_gate(): refuses, with a sentence a person can read, a caller that has had
--     30 unknown codes in the last 15 minutes. A right code is refused too while the gate is shut:
--     otherwise a script would simply keep going until one works.
--   private.code_failed(): records one unknown code.
--   ONLY UNKNOWN CODES COUNT. A right code, an empty code, a refused answer (question not sent,
--     ceiling of answers reached) are not attempts at guessing anything.
--   get_volunteer_schedule and photo_scope become VOLATILE: PostgREST runs a stable function in a
--     read-only transaction, where recording a failure is impossible.
--   get_organiser_planning moves to private.organiser_planning, untouched; the public name becomes
--     a wrapper that gates and counts. Same arguments, same answer.
--
-- THROUGH person-photo, the caller is the edge function itself, so every unknown code sent through
-- it shares one counter. A real page only ever sends the code it has just opened, so the only
-- failures there are somebody trying codes.
--
-- APPLY AFTER 66. No plan format change. No front or function deploy needed: the same names answer
-- the same way, plus a refusal message once a caller is over the limit.

-- ---------------------------------------------------------------------------
-- 1. The counter
-- ---------------------------------------------------------------------------

create table private.code_attempt (
  id      bigserial primary key,
  caller  text not null,
  at      timestamptz not null default now()
);
create index code_attempt_caller_idx on private.code_attempt (caller, at);
create index code_attempt_at_idx on private.code_attempt (at);
revoke all on table private.code_attempt from public, anon, authenticated;
revoke all on sequence private.code_attempt_id_seq from public, anon, authenticated;

create or replace function private.code_caller()
returns text
language sql
stable
set search_path = public
as $fn$
  select coalesce(
    nullif(btrim(h->>'cf-connecting-ip'), ''),
    nullif(btrim(split_part(coalesce(h->>'x-forwarded-for', ''), ',', 1)), ''),
    'inconnu')
  from (select coalesce(nullif(current_setting('request.headers', true), ''), '{}')::json as h) r;
$fn$;

-- 30 in 15 minutes: a person mistyping their code does it twice, not thirty times. A whole room on
-- one connection (the venue's wifi, a phone network sharing addresses) still has room to spare.
create or replace function private.code_gate()
returns void
language plpgsql
security definer
set search_path = public
as $fn$
begin
  if (select count(*) from private.code_attempt
      where caller = private.code_caller() and at > now() - interval '15 minutes') >= 30 then
    raise exception 'Trop de codes essayés depuis cette connexion. Réessaie dans un quart d''heure, ou demande ton lien à la régie.';
  end if;
end;
$fn$;

create or replace function private.code_failed()
returns void
language plpgsql
security definer
set search_path = public
as $fn$
begin
  delete from private.code_attempt where at < now() - interval '1 day';
  insert into private.code_attempt (caller) values (private.code_caller());
end;
$fn$;

revoke all on function private.code_caller() from public, anon, authenticated;
revoke all on function private.code_gate() from public, anon, authenticated;
revoke all on function private.code_failed() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. The doors, gated
-- ---------------------------------------------------------------------------

create or replace function public.get_volunteer_schedule(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
volatile
as $fn$
declare
  v_found jsonb;
  v_orga  organiser%rowtype;
begin
  if btrim(coalesce(p_code, '')) = '' then
    return null;
  end if;
  perform private.code_gate();
  v_found := private.volunteer_schedule(p_code);
  if v_found is not null then
    return v_found || jsonb_build_object('statut', 'benevole');
  end if;
  select * into v_orga from organiser me
  where me.access_code <> '' and me.access_code = upper(trim(p_code));
  if not found then
    perform private.code_failed();
    return null;
  end if;
  return private.staff_schedule(v_orga.id);
end;
$fn$;

revoke all on function public.get_volunteer_schedule(text) from public;
grant execute on function public.get_volunteer_schedule(text) to anon, authenticated;

-- Volatile because the function it calls now writes; gated and counted by it.
alter function public.photo_scope(text) volatile;

alter function public.get_organiser_planning(text) rename to organiser_planning;
alter function public.organiser_planning(text) set schema private;
revoke all on function private.organiser_planning(text) from public, anon, authenticated;

create or replace function public.get_organiser_planning(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
volatile
as $fn$
declare
  v_found jsonb;
begin
  if btrim(coalesce(p_code, '')) = '' then
    return null;
  end if;
  perform private.code_gate();
  v_found := private.organiser_planning(p_code);
  if v_found is null then
    perform private.code_failed();
  end if;
  return v_found;
end;
$fn$;

revoke all on function public.get_organiser_planning(text) from public;
grant execute on function public.get_organiser_planning(text) to anon, authenticated;

create or replace function public.answer_step(p_code text, p_step text, p_answer text, p_comment text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_event uuid;
  v_key   text;
  v_id    uuid;
  v_kind  text := 'benevole';
  v_reply text;
  v_mail  bigint;
  v_at    timestamptz;
begin
  -- An empty code is the state of a benevole nobody issued one to: it opens nothing.
  if p_answer is null or p_answer not in ('oui', 'non', 'souci') or btrim(coalesce(p_code, '')) = '' then
    return null;
  end if;
  perform private.code_gate();

  select me.event_id, me.key, me.id into v_event, v_key, v_id
  from volunteer me
  where me.access_code <> '' and me.access_code = upper(trim(p_code));
  -- A Staff or a Responsable answers too, since 2026-10-26, with their one code.
  if v_event is null then
    select me.event_id, me.key, me.id into v_event, v_key, v_id
    from organiser me
    where me.access_code <> '' and me.access_code = upper(trim(p_code));
    v_kind := 'orga';
  end if;
  if v_event is null then
    perform private.code_failed();
    return null;
  end if;

  select st.s->'mail'->>'reply' into v_reply
  from event e
  cross join lateral jsonb_array_elements(e.application_steps) as st(s)
  where e.id = v_event and st.s->>'key' = p_step
  limit 1;
  if v_reply is null or v_reply not in ('confirmer', 'oui-non') then
    return null;
  end if;
  -- A confirmation is a yes or a « souci », never a no; a souci always says something.
  if v_reply = 'confirmer' and p_answer = 'non' then
    return null;
  end if;
  if p_answer = 'souci' and btrim(coalesce(p_comment, '')) = '' then
    return null;
  end if;

  select ml.id into v_mail
  from mail_log ml
  where ml.event_id = v_event and ml.person_kind = v_kind and ml.person_key = v_key
    and ml.step_key = p_step and ml.outcome = 'envoye'
  order by ml.id desc
  limit 1;
  if v_mail is null then
    return null;
  end if;

  if (select count(*) from step_reply r
      where r.event_id = v_event and r.person_kind = v_kind and r.volunteer_key = v_key and r.step_key = p_step) >= 50 then
    return null;
  end if;

  insert into step_reply (event_id, person_kind, volunteer_key, step_key, answer, mail_id, source, answered_by, planning, comment)
  values (v_event, v_kind, v_key, p_step, p_answer, v_mail, 'lien', null,
          case when v_kind = 'benevole' then private.planning_fingerprint(v_id)
               else private.organiser_planning_fingerprint(v_id) end,
          left(btrim(coalesce(p_comment, '')), 1000))
  returning answered_at into v_at;

  return jsonb_build_object('key', p_step, 'answer', p_answer, 'answeredAt', v_at);
end;
$fn$;

revoke all on function public.answer_step(text, text, text, text) from public, anon, authenticated;
grant execute on function public.answer_step(text, text, text, text) to anon, authenticated;

create or replace function public.report_fiche_error(p_code text, p_comment text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_event   uuid;
  v_kind    text;
  v_key     text;
  v_comment text := left(btrim(coalesce(p_comment, '')), 1000);
  v_open    int;
begin
  if btrim(coalesce(p_code, '')) = '' or v_comment = '' then
    return null;
  end if;
  perform private.code_gate();
  select v.event_id, 'benevole', v.key into v_event, v_kind, v_key
  from volunteer v where v.access_code = upper(btrim(p_code));
  if v_event is null then
    select o.event_id, 'orga', o.key into v_event, v_kind, v_key
    from organiser o where o.access_code <> '' and o.access_code = upper(btrim(p_code));
  end if;
  if v_event is null then
    perform private.code_failed();
    return null;
  end if;
  select count(*) into v_open from person_remark
  where event_id = v_event and person_kind = v_kind and person_key = v_key and resolved_at is null;
  if v_open >= 10 then
    raise exception 'Tu as déjà 10 signalements en attente : la régie revient vers toi.';
  end if;
  insert into person_remark (event_id, person_kind, person_key, comment) values (v_event, v_kind, v_key, v_comment);
  return jsonb_build_object('at', as_iso(now()));
end;
$fn$;

revoke all on function public.report_fiche_error(text, text) from public;
grant execute on function public.report_fiche_error(text, text) to anon, authenticated;
