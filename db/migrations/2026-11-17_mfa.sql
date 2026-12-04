-- migration-sequence: 69
-- Migration 2026-11-17: la double authentification, vérifiée par la base (plan sécurité, point 5).
--
-- WHY. The front (app/src/auth/Mfa.tsx) asks every régie account for a TOTP code after the
-- password, and makes an account without one set it up before the tool opens. A screen is a
-- curtain, not a lock: with a stolen password, a script talks to PostgREST directly. So the base
-- itself refuses an aal1 session (password or link only) to any account holding a verified factor.
--
-- WHAT CHANGES.
--   private.mfa_ok(): true when the session's JWT says aal2, or when the account has no verified
--     factor yet (it is then sent to set one up by the front, at its next login: nobody is locked
--     out by this migration).
--   readable_events(), writable_events(), admin_events(), is_regisseur() and create_plan check it.
--     Every policy, the live channel, the photos bucket and the edge functions go through those,
--     so nothing else needs to change.
--
-- APPLY AFTER 68, together with the front deploy that carries Mfa.tsx. Applied before that
-- deploy, nothing breaks either: no account has a factor yet, so mfa_ok() is true for all.
-- REQUIRES TOTP enabled in Supabase (Authentication, Multi-Factor): on by default, free plan included.

create or replace function private.mfa_ok()
returns boolean
language sql
stable
security definer
set search_path = public
as $fn$
  select coalesce(auth.jwt()->>'aal', '') = 'aal2'
      or not exists (select 1 from auth.mfa_factors f
                     where f.user_id = auth.uid() and f.status = 'verified');
$fn$;

revoke all on function private.mfa_ok() from public, anon;

create or replace function private.readable_events()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $fn$
  select m.event_id from public.event_member m where m.user_id = auth.uid() and private.mfa_ok();
$fn$;

create or replace function private.writable_events()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $fn$
  select m.event_id from public.event_member m
  where m.user_id = auth.uid() and m.role in ('admin', 'regie') and private.mfa_ok();
$fn$;

create or replace function private.admin_events()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $fn$
  select m.event_id from public.event_member m
  where m.user_id = auth.uid() and m.role = 'admin' and private.mfa_ok();
$fn$;

create or replace function public.is_regisseur()
returns boolean
language sql
stable
security definer
set search_path = public
as $fn$
  select private.mfa_ok()
     and exists (select 1 from event_member m where m.user_id = auth.uid() and m.role in ('admin', 'regie'));
$fn$;

-- Security definer since 2026-11-17: the event and its first admin are born together.
create or replace function public.create_plan(p_plan jsonb, p_format int default 0)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_id    uuid;
  v_saved timestamptz := now();
  v_min   int;
begin
  if auth.uid() is null or not private.mfa_ok() then
    raise exception 'create_plan: connexion régisseur requise';
  end if;

  select number into v_min from app_setting where name = 'min_plan_format';
  if coalesce(p_format, 0) < coalesce(v_min, 1) then
    raise exception 'create_plan: format de document périmé (% < %), rechargez la page',
      coalesce(p_format, 0), coalesce(v_min, 1);
  end if;

  insert into event (name, starts_at, version, updated_at, last_label, plan_format)
  values (coalesce(p_plan->>'name', 'Sans nom'), (p_plan->>'startISO')::timestamptz, 1, v_saved,
          'Création du planning', p_format)
  returning id into v_id;

  insert into event_member (event_id, user_id, role, added_by) values (v_id, auth.uid(), 'admin', auth.uid());

  perform private.write_plan_body(v_id, p_plan);

  return jsonb_build_object('id', v_id, 'version', 1, 'savedAt', as_iso(v_saved));
end;
$fn$;
