-- migration-sequence: 45
-- Migration 2026-10-25: le code de jeu, un numéro donné par un jeu partenaire et envoyé par une
-- étape de suivi.
--
-- WHY. An event may have a game of its own, and every bénévole gets a number to
-- play it. The game hands the number out per address; the send-mail function asks it at the
-- moment a step's mail holding {numero_jeu} or {lien_jeu} leaves (supabase/functions/send-mail/
-- game.ts), so the key stays on the server. Asked on 2026-10-25, separate from the validation so
-- that the responsable bénévoles is not hurried by it.
--
-- WHAT CHANGES.
--   game_code, a table of its own and NOT part of the plan document, for the reason mail_log is
--     not: the number exists in the game once given, and a whole-plan save from a stale tab must
--     not be able to forget it. Append only, the latest row of a person stands. Written by
--     send-mail as the régisseur, read by the fiche.
--   get_volunteer_schedule replaced whole, from db/schema.sql: it returns `jeux`, the numbers
--     given to this bénévole, so one who lost the mail finds theirs on their own page.
--   The steps (event.application_steps, jsonb) gain `mail.includePending` and `mail.gameLink`.
--
-- APPLY AFTER 44. min_plan_format GOES TO 35: a tab built before this would write both step
-- fields away.
--
-- Idempotent.

-- ---------------------------------------------------------------------------
-- 1. The numbers given
-- ---------------------------------------------------------------------------

create table if not exists game_code (
  id          bigint generated always as identity primary key,
  event_id    uuid not null references event(id) on delete cascade,
  person_kind text not null check (person_kind in ('benevole', 'orga', 'artiste', 'extra')),
  person_key  text not null,
  -- The address the game tied the number to: the only one it accepts it with.
  email       text not null,
  numero      text not null,
  -- The personal link the mail carried, '' when the step has no link model.
  link        text not null default '',
  -- The follow-up step that asked for it (event.application_steps key).
  step_key    text not null default '',
  created_at  timestamptz not null default now(),
  created_by  uuid default auth.uid()
);

create index if not exists game_code_person_idx on game_code (event_id, person_kind, person_key, id desc);

alter table game_code enable row level security;

drop policy if exists game_code_organiser_select on game_code;
drop policy if exists game_code_organiser_insert on game_code;

create policy game_code_organiser_select on game_code for select to authenticated using (true);
create policy game_code_organiser_insert on game_code for insert to authenticated with check (true);

-- ---------------------------------------------------------------------------
-- 2. The function, copied whole from db/schema.sql
-- ---------------------------------------------------------------------------

create or replace function public.get_volunteer_schedule(p_code text)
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
    ), '[]'::jsonb)
  )
  from volunteer me
  where me.access_code = upper(trim(p_code));
$fn$;

revoke all on function public.get_volunteer_schedule(text) from public;
grant execute on function public.get_volunteer_schedule(text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. The format a tab must write from now on
-- ---------------------------------------------------------------------------

update app_setting set number = 35 where name = 'min_plan_format';
