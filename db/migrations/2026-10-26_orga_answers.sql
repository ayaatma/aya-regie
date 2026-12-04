-- migration-sequence: 49
-- Migration 2026-10-26: le Staff et les Responsables répondent aux étapes du suivi.
--
-- WHY. The régisseur, 2026-10-26: the Staff and the Responsables also get the validation of their
-- créneaux, the last-minute reminder and the like, and must be able to answer from their link,
-- as a bénévole does.
--
-- WHAT CHANGES.
--   step_reply.person_kind ('benevole' | 'orga', default 'benevole' for every existing row), and
--   its index on (event_id, person_kind, volunteer_key, step_key, id desc).
--   private.organiser_planning_fingerprint (new): an orga's planning, as followup.ts writes it.
--   private.step_questions (new): the questions of one person, of either kind.
--   private.volunteer_schedule and private.staff_schedule read their questions there;
--   staff_schedule returns the orga's own status, so a Responsable gets their page too.
--   get_volunteer_schedule: a Responsable's code returns that page, statut 'responsable'.
--   answer_step: takes an orga's code, and writes person_kind.
--   Functions copied whole from db/schema.sql.
--
-- APPLY AFTER 48. Ships with its deploy: the page reads step_reply.person_kind.
-- No plan format change.
--
-- Idempotent.

alter table step_reply add column if not exists person_kind text not null default 'benevole'
  check (person_kind in ('benevole', 'orga'));
drop index if exists step_reply_person_idx;
create index if not exists step_reply_kind_person_idx on step_reply (event_id, person_kind, volunteer_key, step_key, id desc);

-- The same string for one orga, since 2026-10-26: their places on the exploit (organiser_shift)
-- and their boxes on the phases. `planningFingerprint(plan, 'orga', key)` in tools/src/followup.ts
-- computes it from the plan; the two must agree character for character.
create or replace function private.organiser_planning_fingerprint(p_organiser uuid)
returns text
language sql
stable
security definer
set search_path = public
as $fn$
  select coalesce(string_agg(line, ';' order by line collate "C"), '')
  from (
    select distinct
           floor(extract(epoch from ev.starts_at) + s.start_hours * 3600)::bigint::text || '|' ||
           floor(extract(epoch from ev.starts_at) + s.end_hours   * 3600)::bigint::text || '|s:' || s.key as line
    from organiser_shift os
    join shift s  on s.id = os.shift_id
    join pole  p  on p.id = s.pole_id
    join event ev on ev.id = p.event_id
    where os.organiser_id = p_organiser
    union
    select floor(extract(epoch from ph.starts_at) + pa.start_hours * 3600)::bigint::text || '|' ||
           floor(extract(epoch from ph.starts_at) + pa.end_hours   * 3600)::bigint::text || '|' ||
           ph.phase_key || ':' || case when pp.key is not null then 'p:' || pp.key else 'e:' || pe.key end
    from phase_assignment pa
    join phase ph on ph.id = pa.phase_id and ph.enabled
    left join phase_pole  pp on pp.id = pa.phase_pole_id
    left join phase_event pe on pe.id = pa.phase_event_id
    where pa.organiser_id = p_organiser
  ) lines;
$fn$;

-- The questions of the follow-up one person was sent, since 2026-10-22 (one function since
-- 2026-10-26, for a bénévole and an orga alike): one per step asking for a reply whose mail the
-- server accepted, with the answer already given if any. An answer carrying the planning it
-- confirmed holds while that is still the planning (`p_planning`, the person's fingerprint today);
-- a « souci » always shows; an older answer is read by its date against the last mail. Same rule
-- as tools/src/followup.ts.
create or replace function private.step_questions(p_event uuid, p_kind text, p_key text, p_planning text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $fn$
  select coalesce((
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
      where ml.event_id = e.id and ml.person_kind = p_kind and ml.person_key = p_key
        and ml.step_key = st.s->>'key' and ml.outcome = 'envoye'
      order by ml.id desc
      limit 1
    ) m on true
    left join lateral (
      select sr.answer, sr.answered_at, sr.comment
      from step_reply sr
      where sr.event_id = e.id and sr.person_kind = p_kind and sr.volunteer_key = p_key and sr.step_key = st.s->>'key'
        and (sr.answer = 'souci'
             or position('{planning}' in coalesce(st.s->'mail'->>'subject', '') || coalesce(st.s->'mail'->>'body', '')) = 0
             or (sr.planning <> '' and sr.planning = p_planning)
             or (sr.planning = '' and sr.answered_at >= m.sent_at))
      order by sr.id desc
      limit 1
    ) r on true
    where e.id = p_event
      and coalesce(st.s->'mail'->>'reply', 'aucune') in ('confirmer', 'oui-non')
  ), '[]'::jsonb);
$fn$;

revoke all on function private.organiser_planning_fingerprint(uuid) from public, anon, authenticated;
revoke all on function private.step_questions(uuid, text, text, text) from public, anon, authenticated;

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
    -- The questions of the follow-up this person was sent, since 2026-10-22. See private.step_questions.
    'questions', private.step_questions(me.event_id, 'benevole', me.key, private.planning_fingerprint(me.id)),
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

create or replace function private.staff_schedule(p_organiser uuid)
returns jsonb
language sql
security definer
set search_path = public
stable
as $fn$
  select jsonb_build_object(
    -- 'staff' or 'responsable': a Responsable's page sends them on to the whole planning, and
    -- their questions are shown above it.
    'statut', me.role,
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
    -- The follow-up asks the Staff and the Responsables too, since 2026-10-26.
    'questions', private.step_questions(me.event_id, 'orga', me.key, private.organiser_planning_fingerprint(me.id)),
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
  return private.staff_schedule(v_orga.id);
end;
$fn$;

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
