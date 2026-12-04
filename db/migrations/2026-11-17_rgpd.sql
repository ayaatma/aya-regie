-- migration-sequence: 70
-- Migration 2026-11-17: RGPD, effacer vraiment une personne, et une durée de conservation (plan sécurité, point 16).
--
-- WHY. Retiring somebody from the planning removed them from the current plan only: every past
-- version in plan_version, the journal, the mails sent, their answers, their remarks and their
-- game numbers kept them. And nothing ever forgot an event. The régisseur, 2026-11-17:
--   « Mets tout à 2 ans, et nom/historique des plannings à 5 ans » (room to invite last year's
--   people back), and for the old versions « laisse la case avec "Suppr." et sélectionner la case
--   devrait expliquer que la personne a été effacée et ses données avec ».
--
-- WHAT CHANGES.
--   erase_person(event, kind, key): called by the browser once the plan WITHOUT the person is saved
--     (it refuses while they are still in it, so an undone erasure erases nothing). Every past
--     version keeps the person's key, so their cases stay drawn, under the name « Suppr. » and
--     nothing else (`erasedAt` says when). Their full name and their short name are replaced by
--     « Suppr. » wherever else the history and the journal wrote them (other people's typed binôme
--     names included). Their mails, answers, game numbers, tickets and remarks are deleted. The
--     photo is a file: the browser deletes it with the same click.
--   event.personal_purged_at: when the 2-year rule ran on this event.
--   private.apply_retention(), daily through pg_cron when the project has it:
--     2 years after the end of an event: contacts, health, diets, form answers, notes, codes, mails,
--       answers and journal are gone, from the tables and from every past version. Names and
--       plannings stay.
--     5 years after: the event itself, its whole history with it.
--   The photos (Storage files) are deleted from Réglages, where the card says when.
--
-- APPLY AFTER 69. No plan format change: a tombstone is an ordinary bénévole or orga.

alter table event add column if not exists personal_purged_at timestamptz;

-- The text inside a JSON string, as it is written in a jsonb's text: for replacing a name in place.
create or replace function private.json_text(p text)
returns text
language sql
immutable
as $fn$
  select substr(to_jsonb(p)::text, 2, length(to_jsonb(p)::text) - 2);
$fn$;

revoke all on function private.json_text(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 1. Effacer une personne
-- ---------------------------------------------------------------------------

create or replace function public.erase_person(p_event_id uuid, p_kind text, p_key text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_arr      text;
  v_person   jsonb;
  v_names    text[] := '{}';
  v_name     text;
  v_versions int;
  v_mails    int;
begin
  if p_kind not in ('benevole', 'orga') or btrim(coalesce(p_key, '')) = '' then
    raise exception 'erase_person: personne inconnue';
  end if;
  if not coalesce(p_event_id in (select private.writable_events()), false) then
    raise exception 'erase_person: accès refusé à cet événement';
  end if;
  if (p_kind = 'benevole' and exists (select 1 from volunteer where event_id = p_event_id and key = p_key))
     or (p_kind = 'orga' and exists (select 1 from organiser where event_id = p_event_id and key = p_key)) then
    raise exception 'Cette personne est encore dans le planning enregistré: l''effacement attend que son retrait soit enregistré.';
  end if;
  v_arr := case p_kind when 'benevole' then 'volunteers' else 'organisers' end;

  -- The names to look for, from the latest version that still holds the person whole.
  select x into v_person
  from plan_version pv cross join lateral jsonb_array_elements(pv.body->v_arr) as t(x)
  where pv.event_id = p_event_id and x->>'key' = p_key and coalesce(x->>'firstName', '') <> 'Suppr.'
  order by pv.version desc
  limit 1;
  if v_person is not null then
    v_name := btrim(coalesce(v_person->>'firstName', '') || ' ' || coalesce(v_person->>'lastName', ''));
    if length(v_name) >= 5 and position(' ' in v_name) > 0 then v_names := v_names || v_name; end if;
    -- « Camille D. »: unique in its plan by construction (display.ts), so safe to replace.
    v_name := btrim(coalesce(v_person->>'displayName', ''));
    if length(v_name) >= 5 and position(' ' in v_name) > 0 and not v_name = any(v_names) then v_names := v_names || v_name; end if;
  end if;

  -- The person in every past version: the key stays (their cases stay drawn), the rest goes.
  update plan_version pv
  set body = jsonb_set(pv.body, array[v_arr], (
    select jsonb_agg(case when x->>'key' = p_key then
             case when p_kind = 'benevole' then
               jsonb_build_object('key', p_key, 'firstName', 'Suppr.', 'lastName', '', 'nickname', '',
                                  'status', x->'status', 'requestedHours', x->'requestedHours',
                                  'montage', x->'montage' #- '{note}', 'demontage', x->'demontage' #- '{note}',
                                  'erasedAt', as_iso(now()))
             else
               jsonb_build_object('key', p_key, 'firstName', 'Suppr.', 'lastName', '', 'role', x->'role',
                                  'montageFrom', x->'montageFrom', 'demontageUntil', x->'demontageUntil',
                                  'montagePoleKeys', x->'montagePoleKeys', 'demontagePoleKeys', x->'demontagePoleKeys',
                                  'erasedAt', as_iso(now()))
             end
           else x end order by ord)
    from jsonb_array_elements(pv.body->v_arr) with ordinality as t(x, ord)))
  where pv.event_id = p_event_id
    and exists (select 1 from jsonb_array_elements(pv.body->v_arr) as t(x) where x->>'key' = p_key);
  get diagnostics v_versions = row_count;

  foreach v_name in array v_names loop
    update plan_version
    set body = replace(body::text, private.json_text(v_name), 'Suppr.')::jsonb
    where event_id = p_event_id and strpos(body::text, private.json_text(v_name)) > 0;
    update app_log
    set message = replace(message, v_name, 'Suppr.'),
        detail  = case when detail is null then null
                       else replace(detail::text, private.json_text(v_name), 'Suppr.')::jsonb end
    where event_id = p_event_id
      and (strpos(message, v_name) > 0 or strpos(coalesce(detail::text, ''), private.json_text(v_name)) > 0);
  end loop;

  delete from mail_log where event_id = p_event_id and person_kind = p_kind and person_key = p_key;
  get diagnostics v_mails = row_count;
  delete from step_reply where event_id = p_event_id and person_kind = p_kind and volunteer_key = p_key;
  delete from game_code where event_id = p_event_id and person_kind = p_kind and person_key = p_key;
  delete from person_entitlement where event_id = p_event_id and person_kind = p_kind and person_key = p_key;
  delete from person_remark where event_id = p_event_id and person_kind = p_kind and person_key = p_key;

  insert into app_log (event_id, at, level, kind, message, session)
  values (p_event_id, now(), 'info', 'edition', 'Une personne a été effacée avec ses données (RGPD).', 'serveur');

  return jsonb_build_object('versions', v_versions, 'mails', v_mails);
end;
$fn$;

revoke all on function public.erase_person(uuid, text, text) from public, anon;
grant execute on function public.erase_person(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. La conservation
-- ---------------------------------------------------------------------------

-- What a past version keeps of a person after 2 years: their name and their place, nothing else.
create or replace function private.forget_person_details(p jsonb)
returns jsonb
language sql
immutable
as $fn$
  select p - 'email' - 'phone' - 'accessCode' - 'diet' - 'allergies' - 'availabilityNote' - 'skillsNote'
           - 'emergencyContact' - 'healthNote' - 'minor' - 'equipmentNote' - 'formAnswers' - 'formNotes'
           - 'extraAnswers' - 'clothingAnswer' - 'buddyRawNames' - 'refusedBuddyRawNames' - 'sponsorRawName'
           - 'regieNote' - 'note' - 'asVolunteer';
$fn$;

revoke all on function private.forget_person_details(jsonb) from public, anon, authenticated;

create or replace function private.apply_retention()
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  e        record;
  v_purged int := 0;
  v_gone   int := 0;
begin
  for e in
    select id, starts_at + make_interval(secs => (length_hours * 3600)::float8) as ends, personal_purged_at
    from event
  loop
    if e.ends < now() - interval '5 years' then
      delete from event where id = e.id;
      v_gone := v_gone + 1;
      continue;
    end if;
    if e.ends >= now() - interval '2 years' or e.personal_purged_at is not null then
      continue;
    end if;

    update volunteer set email = '', phone = '', diet = '', allergies = '', availability_note = '',
      skills_note = '', emergency_contact = '', health_note = '', minor = null, equipment_note = '',
      form_answers = '{}'::jsonb, form_notes = '{}'::jsonb, extra_answers = '{}'::jsonb, clothing_answer = '',
      buddy_raw_names = '{}', refused_buddy_raw_names = '{}', sponsor_raw_name = '', regie_note = '',
      -- Unique and never typeable (lower case, a hyphen): the code opens nothing any more.
      access_code = 'efface-' || id::text
    where event_id = e.id;
    update organiser set email = '', phone = '', diet = '', allergies = '', note = '', emergency_contact = '',
      health_note = '', extra_answers = '{}'::jsonb, clothing_answer = '', as_volunteer = null, access_code = ''
    where event_id = e.id;
    update artist set contact_phone = '', notes = '' where event_id = e.id;
    update artist_member set diet = '', allergies = '', payment = '', email = ''
    where artist_id in (select id from artist where event_id = e.id);
    update artist_car_trip set from_address = '', to_address = ''
    where artist_id in (select id from artist where event_id = e.id);
    update extra_person set phone = '', email = '' where event_id = e.id;

    update plan_version pv set body = jsonb_set(jsonb_set(pv.body,
        '{volunteers}', coalesce((select jsonb_agg(private.forget_person_details(x) order by ord)
                                  from jsonb_array_elements(pv.body->'volunteers') with ordinality as t(x, ord)), '[]'::jsonb)),
        '{organisers}', coalesce((select jsonb_agg(private.forget_person_details(x) order by ord)
                                  from jsonb_array_elements(pv.body->'organisers') with ordinality as t(x, ord)), '[]'::jsonb))
      || case when pv.body ? 'artists' then jsonb_build_object('artists', private.without_contacts(pv.body->'artists')) else '{}'::jsonb end
      || case when pv.body ? 'ticketing' then jsonb_build_object('ticketing', private.without_contacts(pv.body->'ticketing')) else '{}'::jsonb end
    where pv.event_id = e.id;

    delete from mail_log where event_id = e.id;
    delete from step_reply where event_id = e.id;
    delete from game_code where event_id = e.id;
    delete from person_entitlement where event_id = e.id;
    delete from person_remark where event_id = e.id;
    delete from app_log where event_id = e.id;

    update event set personal_purged_at = now() where id = e.id;
    v_purged := v_purged + 1;
  end loop;
  return jsonb_build_object('purged', v_purged, 'deleted', v_gone);
end;
$fn$;

revoke all on function private.apply_retention() from public, anon, authenticated;

-- Every night at 03:17 UTC, when the project has pg_cron (Supabase does, free plan included). A
-- project without it keeps the function, to be run by hand: select private.apply_retention();
do $do$
begin
  begin
    create extension if not exists pg_cron with schema pg_catalog;
  exception when others then
    raise notice 'pg_cron indisponible (%): la conservation se lance à la main.', sqlerrm;
    return;
  end;
  perform cron.schedule('aya-conservation-rgpd', '17 3 * * *', 'select private.apply_retention()');
end;
$do$;
