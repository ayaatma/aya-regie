-- migration-sequence: 48
-- Migration 2026-10-26: un code par personne, quel que soit son statut.
--
-- WHY. The régisseur, 2026-10-26: a Responsable's code should exist without a button, and a
-- person should keep ONE code whatever their status, what it opens following the status they hold
-- now. A Responsable reads the whole planning, a Staff their own page with the montage and the
-- démontage, a bénévole theirs.
--
-- WHAT CHANGES.
--   1. Every orga without a code gets one: the bénévole code they had before becoming Staff or
--      Responsable when there is one and nobody else holds it (it is the one they were mailed),
--      else a new one of 14 characters from the tool's alphabet.
--   2. get_volunteer_schedule becomes the door of every code: its old body is
--      private.volunteer_schedule, a Staff gets private.staff_schedule (new, with
--      private.organiser_whatsapp_links), a Responsable gets { statut: 'responsable' }.
--   3. get_organiser_planning answers a Responsable only.
--   Functions copied whole from db/schema.sql.
--
-- APPLY AFTER 47. Ships with its deploy: the page built before this one does not read `statut`.
-- No plan format change.
--
-- Idempotent.

-- ---------------------------------------------------------------------------
-- 1. A code for every orga
-- ---------------------------------------------------------------------------

do $do$
declare
  o        record;
  v_code   text;
  v_byte   int;
  alphabet constant text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
begin
  for o in select id, as_volunteer from organiser where access_code = '' order by event_id, sort_order loop
    v_code := upper(btrim(coalesce(o.as_volunteer->>'accessCode', '')));
    if v_code = '' or exists (select 1 from volunteer where access_code = v_code)
                   or exists (select 1 from organiser where access_code = v_code) then
      loop
        v_code := '';
        while length(v_code) < 14 loop
          -- Rejection below 248 = 8 x 31, so every letter is as likely as the next.
          v_byte := get_byte(uuid_send(gen_random_uuid()), 0);
          if v_byte < 248 then
            v_code := v_code || substr(alphabet, 1 + v_byte % 31, 1);
          end if;
        end loop;
        exit when not exists (select 1 from volunteer where access_code = v_code)
              and not exists (select 1 from organiser where access_code = v_code);
      end loop;
    end if;
    update organiser set access_code = v_code where id = o.id;
  end loop;
end
$do$;

-- ---------------------------------------------------------------------------
-- 2. The door of every code
-- ---------------------------------------------------------------------------

create or replace function private.volunteer_schedule(p_code text)
returns jsonb
language sql
security definer
set search_path = public
stable
as $fn$
  select jsonb_build_object(
    'benevole', jsonb_build_object(
      'prenom', me.first_name,
      'nom',    me.last_name,
      'heures_demandees', me.requested_hours
    ),
    'creneaux', coalesce((
      select jsonb_agg(to_jsonb(c) order by c.debut)
      from (
        select ev.starts_at + make_interval(secs => (s.start_hours * 3600)::float8) as debut,
               ev.starts_at + make_interval(secs => (s.end_hours   * 3600)::float8) as fin,
               coalesce(parent.name || ' / ', '') || p.name as pole,
               -- One entry per PERSON, not per role: a responsable holding two windows on this
               -- pole is still one name and one number to the volunteer reading their schedule.
               coalesce((
                 select jsonb_agg(distinct jsonb_build_object(
                   'nom', btrim(l.first_name || ' ' || l.last_name),
                   'telephone', l.phone,
                   'email', l.email))
                 from leader_role r
                 join organiser l on l.id = r.organiser_id
                 where r.pole_id = p.id or r.pole_id = parent.id
               ), '[]'::jsonb) as responsables,
               -- The short label and nothing else. Read from the column rather than assembled
               -- here: whether one letter of a surname is enough is a question about the whole
               -- roster, and this query looks at one person at a time. See volunteer.display_name.
               coalesce((
                 select jsonb_agg(o.display_name order by o.display_name)
                 from assignment a2
                 join volunteer o on o.id = a2.volunteer_id
                 where a2.shift_id = s.id and o.id <> me.id
               ), '[]'::jsonb) as avec
        from assignment a
        join shift s  on s.id = a.shift_id
        join pole  p  on p.id = s.pole_id
        join event ev on ev.id = p.event_id
        left join pole parent on parent.id = p.parent_id
        where a.volunteer_id = me.id
      ) c
    ), '[]'::jsonb),
    -- The two phases, in the same call: a bénévole who comes to the montage needs their whole
    -- event on one page, not one page per phase. Derived boxes are not here, only decisions,
    -- because the default placement is computed from the phase's settings by whoever draws it.
    'phases', coalesce((
      select jsonb_agg(jsonb_build_object(
               'phase',  ph.phase_key,
               'debut',  ph.starts_at + make_interval(secs => (pa.start_hours * 3600)::float8),
               'fin',    ph.starts_at + make_interval(secs => (pa.end_hours   * 3600)::float8),
               'pole',   coalesce(pp.name, ''),
               'evenement', coalesce(pe.label, ''))
             order by ph.starts_at + make_interval(secs => (pa.start_hours * 3600)::float8))
      from phase_assignment pa
      join phase ph on ph.id = pa.phase_id and ph.enabled
      left join phase_pole  pp on pp.id = pa.phase_pole_id
      left join phase_event pe on pe.id = pa.phase_event_id
      where pa.volunteer_id = me.id
    ), '[]'::jsonb),
    -- The repères of the timelines, since 2026-10-23: every one of the exploit, and those of a
    -- phase this person is placed on. Informative, as on the grid; an instant has no end.
    'reperes', coalesce((
      select jsonb_agg(jsonb_build_object(
               'label',  m.x->>'label',
               'moment', m.x->>'moment',
               'debut',  base.starts_at + make_interval(secs => ((m.x->>'start')::numeric * 3600)::float8),
               'fin',    case when jsonb_typeof(m.x->'end') = 'number'
                              then base.starts_at + make_interval(secs => ((m.x->>'end')::numeric * 3600)::float8) end)
             order by base.starts_at + make_interval(secs => ((m.x->>'start')::numeric * 3600)::float8))
      from event e
      cross join lateral jsonb_array_elements(e.markers) as m(x)
      cross join lateral (
        select case when m.x->>'moment' = 'exploit' then e.starts_at
                    else (select ph.starts_at from phase ph
                          where ph.event_id = e.id and ph.phase_key = m.x->>'moment' and ph.enabled)
               end as starts_at
      ) base
      where e.id = me.event_id
        and base.starts_at is not null
        and jsonb_typeof(m.x->'start') = 'number'
        and (m.x->>'moment' = 'exploit' or exists (
              select 1 from phase_assignment pa join phase ph on ph.id = pa.phase_id
              where pa.volunteer_id = me.id and ph.phase_key = m.x->>'moment'))
    ), '[]'::jsonb),
    -- The questions of the follow-up this person was sent, since 2026-10-22: one per step asking
    -- for a reply whose mail the server accepted, with the answer already given if any. An answer
    -- older than the last mail of a step carrying {planning} answered an older planning and is not
    -- returned: the question is asked again. Same rule as tools/src/followup.ts.
    'questions', coalesce((
      select jsonb_agg(jsonb_build_object(
               'key',        st.s->>'key',
               'label',      coalesce(st.s->>'label', ''),
               'question',   coalesce(st.s->'mail'->>'question', ''),
               'reply',      st.s->'mail'->>'reply',
               'sentAt',     m.sent_at,
               'answer',     r.answer,
               'answeredAt', r.answered_at,
               'comment',    r.comment)
             order by st.ord)
      from event e
      cross join lateral jsonb_array_elements(e.application_steps) with ordinality as st(s, ord)
      join lateral (
        select ml.sent_at
        from mail_log ml
        where ml.event_id = e.id and ml.person_kind = 'benevole' and ml.person_key = me.key
          and ml.step_key = st.s->>'key' and ml.outcome = 'envoye'
        order by ml.id desc
        limit 1
      ) m on true
      left join lateral (
        -- Since 2026-10-22 an answer carrying the planning it confirmed holds while that is still
        -- the planning; a « souci » always shows; an older answer is read by its date, as before.
        select sr.answer, sr.answered_at, sr.comment
        from step_reply sr
        where sr.event_id = e.id and sr.volunteer_key = me.key and sr.step_key = st.s->>'key'
          and (sr.answer = 'souci'
               or position('{planning}' in coalesce(st.s->'mail'->>'subject', '') || coalesce(st.s->'mail'->>'body', '')) = 0
               or (sr.planning <> '' and sr.planning = private.planning_fingerprint(me.id))
               or (sr.planning = '' and sr.answered_at >= m.sent_at))
        order by sr.id desc
        limit 1
      ) r on true
      where e.id = me.event_id
        and coalesce(st.s->'mail'->>'reply', 'aucune') in ('confirmer', 'oui-non')
    ), '[]'::jsonb),
    -- The game numbers given to this person, since 2026-10-25: the latest of each step whose
    -- mail the server accepted, in the event's order, for one who lost the mail. A number whose
    -- mail never left was never announced, so it is not shown either.
    'jeux', coalesce((
      select jsonb_agg(jsonb_build_object(
               'label',  coalesce(st.s->>'label', ''),
               'numero', g.numero,
               'email',  g.email,
               'lien',   g.link)
             order by st.ord)
      from event e
      cross join lateral jsonb_array_elements(e.application_steps) with ordinality as st(s, ord)
      join lateral (
        select gc.numero, gc.email, gc.link
        from game_code gc
        where gc.event_id = e.id and gc.person_kind = 'benevole' and gc.person_key = me.key
          and gc.step_key = st.s->>'key'
          and exists (select 1 from mail_log ml
                      where ml.event_id = e.id and ml.person_kind = 'benevole' and ml.person_key = me.key
                        and ml.step_key = gc.step_key and ml.recipient = gc.email and ml.outcome = 'envoye'
                        and ml.reason in ('etape', 'relance'))
        order by gc.id desc
        limit 1
      ) g on true
      where e.id = me.event_id
    ), '[]'::jsonb),
    -- The WhatsApp discussions this person is invited to, since 2026-10-26.
    'whatsapp', private.whatsapp_links(me.id)
  )
  from volunteer me
  where me.access_code = upper(trim(p_code));
$fn$;

revoke all on function private.volunteer_schedule(text) from public, anon, authenticated;

-- The WhatsApp discussions of one Staff, since 2026-10-26: `private.whatsapp_links` read on the
-- orga's own places (organiser_shift, phase_assignment.organiser_id). Somebody who said no as a
-- bénévole (as_volunteer.whatsapp false) is not invited here either, as in `acceptsWhatsapp`.
create or replace function private.organiser_whatsapp_links(p_organiser uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $fn$
  with recursive mine as (
    select distinct s.pole_id
    from organiser_shift os
    join shift s on s.id = os.shift_id
    where os.organiser_id = p_organiser
  ),
  up as (
    select m.pole_id as origin, p.id, p.parent_id, btrim(coalesce(p.whatsapp_link, '')) as link, 0 as depth
    from mine m
    join pole p on p.id = m.pole_id
    union all
    select up.origin, p.id, p.parent_id, btrim(coalesce(p.whatsapp_link, '')), up.depth + 1
    from up
    join pole p on p.id = up.parent_id
    where up.link = '' and up.depth < 32
  ),
  exploit as (
    select distinct on (up.origin)
           1 as grp, o.sort_order as s1, o.key as s2,
           coalesce(parent.name || ' / ', '') || via.name as label, up.link
    from up
    join pole o   on o.id = up.origin
    join pole via on via.id = up.id
    left join pole parent on parent.id = via.parent_id
    where up.link <> ''
    order by up.origin, up.depth
  ),
  phases as (
    select distinct
           case when ph.phase_key = 'montage' then 2 else 3 end as grp, pp.sort_order as s1, pp.key as s2,
           case when ph.label = '' then pp.name else ph.label || ', ' || pp.name end as label,
           btrim(pp.whatsapp_link) as link
    from phase_assignment pa
    join phase ph      on ph.id = pa.phase_id and ph.enabled
    join phase_pole pp on pp.id = pa.phase_pole_id
    where pa.organiser_id = p_organiser and btrim(coalesce(pp.whatsapp_link, '')) <> ''
  ),
  firsts as (
    select distinct on (link) grp, s1, s2, label, link
    from (select * from exploit union all select * from phases) every_link
    order by link, grp, s1, s2
  )
  select jsonb_build_object(
    'general', case when o.as_volunteer->>'whatsapp' = 'false' then '' else e.whatsapp_link end,
    'poles', case when o.as_volunteer->>'whatsapp' = 'false' then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object('label', f.label, 'link', f.link) order by f.grp, f.s1, f.s2 collate "C")
      from firsts f), '[]'::jsonb) end)
  from organiser o
  join event e on e.id = o.event_id
  where o.id = p_organiser;
$fn$;

revoke all on function private.organiser_whatsapp_links(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- What a Staff sees, since 2026-10-26: their own page, the shape of a bénévole's.
--
-- ONE CODE PER PERSON, WHATEVER THEIR STATUS. A Staff's code no longer opens the whole planning:
-- only a Responsable's does (get_organiser_planning). A Staff reads their places on the exploit
-- (organiser_shift), their boxes on the montage and the démontage, when they arrive for the one
-- and leave the other (`presence`, null when not there or the phase is off), the repères, the game
-- numbers sent to them and their WhatsApp discussions. No question: `answer_step` answers for a
-- bénévole only, so asking one here would ask something nobody can answer.
-- ---------------------------------------------------------------------------

create or replace function private.staff_schedule(p_organiser uuid)
returns jsonb
language sql
security definer
set search_path = public
stable
as $fn$
  select jsonb_build_object(
    'statut', 'staff',
    'benevole', jsonb_build_object(
      'prenom', me.first_name,
      'nom',    me.last_name,
      'heures_demandees', 0
    ),
    'creneaux', coalesce((
      select jsonb_agg(to_jsonb(c) order by c.debut)
      from (
        select ev.starts_at + make_interval(secs => (s.start_hours * 3600)::float8) as debut,
               ev.starts_at + make_interval(secs => (s.end_hours   * 3600)::float8) as fin,
               coalesce(parent.name || ' / ', '') || p.name as pole,
               coalesce((
                 select jsonb_agg(distinct jsonb_build_object(
                   'nom', btrim(l.first_name || ' ' || l.last_name),
                   'telephone', l.phone,
                   'email', l.email))
                 from leader_role r
                 join organiser l on l.id = r.organiser_id
                 where (r.pole_id = p.id or r.pole_id = parent.id) and l.id <> me.id
               ), '[]'::jsonb) as responsables,
               coalesce((
                 select jsonb_agg(o.display_name order by o.display_name)
                 from assignment a2
                 join volunteer o on o.id = a2.volunteer_id
                 where a2.shift_id = s.id
               ), '[]'::jsonb) as avec
        from (select distinct os.shift_id from organiser_shift os where os.organiser_id = me.id) mine
        join shift s  on s.id = mine.shift_id
        join pole  p  on p.id = s.pole_id
        join event ev on ev.id = p.event_id
        left join pole parent on parent.id = p.parent_id
      ) c
    ), '[]'::jsonb),
    'phases', coalesce((
      select jsonb_agg(jsonb_build_object(
               'phase',  ph.phase_key,
               'debut',  ph.starts_at + make_interval(secs => (pa.start_hours * 3600)::float8),
               'fin',    ph.starts_at + make_interval(secs => (pa.end_hours   * 3600)::float8),
               'pole',   coalesce(pp.name, ''),
               'evenement', coalesce(pe.label, ''))
             order by ph.starts_at + make_interval(secs => (pa.start_hours * 3600)::float8))
      from phase_assignment pa
      join phase ph on ph.id = pa.phase_id and ph.enabled
      left join phase_pole  pp on pp.id = pa.phase_pole_id
      left join phase_event pe on pe.id = pa.phase_event_id
      where pa.organiser_id = me.id
    ), '[]'::jsonb),
    -- The arrival and the departure the régisseur holds for this person, in real time.
    'presence', jsonb_build_object(
      'montage', (
        select ph.starts_at + make_interval(secs => (me.montage_from * 3600)::float8)
        from phase ph
        where ph.event_id = me.event_id and ph.phase_key = 'montage' and ph.enabled and me.montage_from is not null
      ),
      'demontage', (
        select ph.starts_at + make_interval(secs => (me.demontage_until * 3600)::float8)
        from phase ph
        where ph.event_id = me.event_id and ph.phase_key = 'demontage' and ph.enabled and me.demontage_until is not null
      )
    ),
    'reperes', coalesce((
      select jsonb_agg(jsonb_build_object(
               'label',  m.x->>'label',
               'moment', m.x->>'moment',
               'debut',  base.starts_at + make_interval(secs => ((m.x->>'start')::numeric * 3600)::float8),
               'fin',    case when jsonb_typeof(m.x->'end') = 'number'
                              then base.starts_at + make_interval(secs => ((m.x->>'end')::numeric * 3600)::float8) end)
             order by base.starts_at + make_interval(secs => ((m.x->>'start')::numeric * 3600)::float8))
      from event e
      cross join lateral jsonb_array_elements(e.markers) as m(x)
      cross join lateral (
        select case when m.x->>'moment' = 'exploit' then e.starts_at
                    else (select ph.starts_at from phase ph
                          where ph.event_id = e.id and ph.phase_key = m.x->>'moment' and ph.enabled)
               end as starts_at
      ) base
      where e.id = me.event_id
        and base.starts_at is not null
        and jsonb_typeof(m.x->'start') = 'number'
        and (m.x->>'moment' = 'exploit'
             or (m.x->>'moment' = 'montage' and me.montage_from is not null)
             or (m.x->>'moment' = 'demontage' and me.demontage_until is not null)
             or exists (
              select 1 from phase_assignment pa join phase ph on ph.id = pa.phase_id
              where pa.organiser_id = me.id and ph.phase_key = m.x->>'moment'))
    ), '[]'::jsonb),
    'questions', '[]'::jsonb,
    'jeux', coalesce((
      select jsonb_agg(jsonb_build_object(
               'label',  coalesce(st.s->>'label', ''),
               'numero', g.numero,
               'email',  g.email,
               'lien',   g.link)
             order by st.ord)
      from event e
      cross join lateral jsonb_array_elements(e.application_steps) with ordinality as st(s, ord)
      join lateral (
        select gc.numero, gc.email, gc.link
        from game_code gc
        where gc.event_id = e.id and gc.person_kind = 'orga' and gc.person_key = me.key
          and gc.step_key = st.s->>'key'
          and exists (select 1 from mail_log ml
                      where ml.event_id = e.id and ml.person_kind = 'orga' and ml.person_key = me.key
                        and ml.step_key = gc.step_key and ml.recipient = gc.email and ml.outcome = 'envoye'
                        and ml.reason in ('etape', 'relance'))
        order by gc.id desc
        limit 1
      ) g on true
      where e.id = me.event_id
    ), '[]'::jsonb),
    'whatsapp', private.organiser_whatsapp_links(me.id)
  )
  from organiser me
  where me.id = p_organiser;
$fn$;

revoke all on function private.staff_schedule(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- THE DOOR OF EVERY CODE, since 2026-10-26: one code per person, whatever their status, and what
-- it opens follows the status the person holds NOW. A bénévole gets their page (`statut`
-- 'benevole'), a Staff theirs ('staff'), a Responsable only the word 'responsable', for the
-- browser to go and ask get_organiser_planning, which checks the code again. A code is carried
-- across every change of status (tools/src/convert.ts), so a Responsable turned Staff opens their
-- Staff page with it, and the whole planning again the day they are Responsable once more.
--
-- The bénévoles' table is asked first; a code is unique in each table, and the tool never gives
-- one already held in the other.
-- ---------------------------------------------------------------------------

create or replace function public.get_volunteer_schedule(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $fn$
declare
  v_found jsonb;
  v_orga  organiser%rowtype;
begin
  if btrim(coalesce(p_code, '')) = '' then
    return null;
  end if;
  v_found := private.volunteer_schedule(p_code);
  if v_found is not null then
    return v_found || jsonb_build_object('statut', 'benevole');
  end if;
  select * into v_orga from organiser me
  where me.access_code <> '' and me.access_code = upper(trim(p_code));
  if not found then
    return null;
  end if;
  if v_orga.role = 'responsable' then
    return jsonb_build_object('statut', 'responsable');
  end if;
  return private.staff_schedule(v_orga.id);
end;
$fn$;

revoke all on function public.get_volunteer_schedule(text) from public;
grant execute on function public.get_volunteer_schedule(text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. The whole planning, for a Responsable only
-- ---------------------------------------------------------------------------

create or replace function public.get_organiser_planning(p_code text)
returns jsonb
language sql
security definer
set search_path = public
stable
as $fn$
  select jsonb_build_object(
    'responsable', jsonb_build_object(
      'key',    me.key,
      'prenom', me.first_name,
      'nom',    me.last_name,
      -- The poles this person runs, root keys included, so the grid can preselect the filter.
      -- Empty is the NORMAL answer now: most orgas are not responsables of anything.
      'poleKeys', coalesce((
        select jsonb_agg(distinct p.key)
        from leader_role r join pole p on p.id = r.pole_id
        where r.organiser_id = me.id
      ), '[]'::jsonb)
    ),
    'eventId', me.event_id,
    -- The same envelope the régisseur loads, reused whole rather than rebuilt. One source for
    -- the plan's shape means a field added to the plan reaches this view for free, and cannot
    -- be forgotten here.
    --
    -- EXCEPT THE FIELD DATA, since 2026-09-15: an emergency contact and a health note are for the
    -- regie and the responsables. An orga holding no pole reads every person without them.
    --
    -- NOR THE « REFUS DE BINÔME », since 2026-10-25, for anybody: who would rather not work
    -- beside whom is for the regie alone. The pairs go, and the names as typed with them, on a
    -- bénévole and on the bénévole fiche a Staff keeps. Taken off what the case above returns.
    'plan',    (select jsonb_set(jsonb_set(b.p - 'buddyRefusals',
                  '{volunteers}', coalesce((
                    select jsonb_agg(v - 'refusedBuddyRawNames' order by ord)
                    from jsonb_array_elements(b.p->'volunteers') with ordinality as t(v, ord)
                  ), '[]'::jsonb)),
                  '{organisers}', coalesce((
                    select jsonb_agg(o #- '{asVolunteer,refusedBuddyRawNames}' order by ord)
                    from jsonb_array_elements(b.p->'organisers') with ordinality as t(o, ord)
                  ), '[]'::jsonb))
                from (select case when exists (select 1 from leader_role r where r.organiser_id = me.id)
                 then loaded.envelope->'plan'
                 else jsonb_set(jsonb_set(loaded.envelope->'plan',
                   '{volunteers}', coalesce((
                     select jsonb_agg(v - 'emergencyContact' - 'healthNote' order by ord)
                     from jsonb_array_elements(loaded.envelope#>'{plan,volunteers}') with ordinality as t(v, ord)
                   ), '[]'::jsonb)),
                   '{organisers}', coalesce((
                     select jsonb_agg(o - 'emergencyContact' - 'healthNote' order by ord)
                     from jsonb_array_elements(loaded.envelope#>'{plan,organisers}') with ordinality as t(o, ord)
                   ), '[]'::jsonb))
               end as p) b),
    'version', loaded.envelope->'version'
  )
  from organiser me
  cross join lateral (select load_plan(me.event_id) as envelope) loaded
  -- A Responsable only, since 2026-10-26: a Staff's code opens their own page (get_volunteer_schedule).
  where me.access_code <> '' and me.access_code = upper(trim(p_code)) and me.role = 'responsable';
$fn$;

revoke all on function public.get_organiser_planning(text) from public;
grant execute on function public.get_organiser_planning(text) to anon, authenticated;
