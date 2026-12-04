-- migration-sequence: 59
-- Migration 2026-11-02: l'adresse d'envoi par événement, le message libre, les repas par moment,
-- l'équipe d'un responsable sur sa page, les noms courts du Staff, la couleur d'un artiste.
--
-- WHY. The régisseur's ToDo of 2026-11-02 (see .claude/memory/project_todo_2026_11_02c.md):
--   - mails leave from the event's own address when it has one (Réglages, Adresse d'envoi);
--   - a free message to one person is recorded like the other mails (reason 'libre');
--   - the personal page splits the meals into tickets (exploit), montage and démontage;
--   - a Responsable's page lists who works their poles in their window, with a number to call;
--   - the Staff are named by the grid's short label on the pages, as the bénévoles already are;
--   - an act has a colour on the grids (Artist.colour), and a repère a line (in event.markers).
--
-- WHAT CHANGES.
--   mail_account (new): one SMTP account per event, its password sealed by send-mail (AES-GCM).
--   mail_log.reason accepts 'libre'.
--   person_entitlement.meals_by_moment (jsonb object, '{}').
--   organiser.display_name (text, ''), written by the saving browser like volunteer.display_name.
--   artist.colour (text, '' or #rrggbb).
--   load_plan, write_plan_body, personal_extras, write_entitlements, volunteer_schedule and
--   staff_schedule replaced whole, from db/schema.sql.
--
-- APPLY AFTER 58. min_plan_format GOES TO 45: a tab built before this would write the repère
-- lines and the artists' colours away. Ships with its deploy, AND with send-mail redeployed
-- (npx supabase functions deploy send-mail): the function reads mail_account.
--
-- Idempotent.

-- ---------------------------------------------------------------------------
-- 1. Tables and columns
-- ---------------------------------------------------------------------------

create table if not exists mail_account (
  event_id        uuid primary key references event(id) on delete cascade,
  host            text not null check (length(host) between 1 and 200),
  port            int  not null default 465 check (port between 1 and 65535),
  user_name       text not null check (length(user_name) between 1 and 200),
  from_address    text not null check (length(from_address) between 3 and 200),
  from_name       text not null default '' check (length(from_name) <= 200),
  reply_to        text not null default '' check (length(reply_to) <= 200),
  password_cipher text not null default '',
  password_iv     text not null default '',
  updated_at      timestamptz not null default now(),
  updated_by      uuid
);

alter table mail_account enable row level security;
drop policy if exists mail_account_organiser_all on mail_account;
create policy mail_account_organiser_all on mail_account for all to authenticated using (true) with check (true);

alter table mail_log drop constraint if exists mail_log_reason_check;
alter table mail_log add constraint mail_log_reason_check
  check (reason in ('validation', 'renvoi', 'etape', 'relance', 'test', 'annulation', 'libre'));

alter table person_entitlement add column if not exists meals_by_moment jsonb not null default '{}'::jsonb;
alter table person_entitlement drop constraint if exists person_entitlement_meals_by_moment_check;
alter table person_entitlement add constraint person_entitlement_meals_by_moment_check check (jsonb_typeof(meals_by_moment) = 'object');

alter table organiser add column if not exists display_name text not null default '';

alter table artist add column if not exists colour text not null default '';
alter table artist drop constraint if exists artist_colour_check;
alter table artist add constraint artist_colour_check check (colour = '' or colour ~ '^#[0-9a-fA-F]{6}$');

-- ---------------------------------------------------------------------------
-- 2. The functions, copied whole from db/schema.sql
-- ---------------------------------------------------------------------------

create or replace function public.load_plan(p_event_id uuid)
returns jsonb
language sql
stable
as $fn$
  with recursive paths as (
    select p.id, p.name::text as path
    from pole p
    where p.event_id = p_event_id and p.parent_id is null
    union all
    select c.id, (paths.path || ' / ' || c.name)::text
    from pole c
    join paths on paths.id = c.parent_id
  ),
  slots as (
    select coalesce(jsonb_agg(jsonb_build_object(
             'id',    s.slot_key,
             'label', s.label,
             'start', s.start_hours,
             'end',   s.end_hours) order by s.sort_order, s.slot_key), '[]'::jsonb) as j
    from event_slot s where s.event_id = p_event_id and s.kind = 'refusal'
  ),
  preference_slots as (
    select coalesce(jsonb_agg(jsonb_build_object(
             'id',            s.slot_key,
             'label',         s.label,
             'start',         s.start_hours,
             'end',           s.end_hours,
             'overflowHours', s.overflow_hours) order by s.sort_order, s.slot_key), '[]'::jsonb) as j
    from event_slot s where s.event_id = p_event_id and s.kind = 'preference'
  ),
  poles as (
    select coalesce(jsonb_agg(
             jsonb_build_object(
               'key',               p.key,
               'name',              p.name,
               'parentKey',         parent.key,
               'path',              paths.path,
               'allowAllDebutants', p.allow_all_debutants,
               'minExperienced',    p.min_experienced,
               'locked',            p.locked,
               'leaderSupportOnly', p.leader_support_only,
               'requiredSkills',    to_jsonb(p.required_skills),
               'defaultHeadcount',  p.default_headcount,
               'defaultStaffHeadcount', p.default_staff_headcount)
             -- Optional in the engine's type, so absent rather than null when unset.
             || case when p.colour is null then '{}'::jsonb
                     else jsonb_build_object('colour', p.colour) end
             || case when p.whatsapp_link is null then '{}'::jsonb
                     else jsonb_build_object('whatsappLink', p.whatsapp_link) end
             || case when p.default_shift_hours is null then '{}'::jsonb
                     else jsonb_build_object('defaultShiftHours', p.default_shift_hours) end
             order by p.sort_order, p.key), '[]'::jsonb) as j
    from pole p
    join paths on paths.id = p.id
    left join pole parent on parent.id = p.parent_id
    where p.event_id = p_event_id
  ),
  shifts as (
    select coalesce(jsonb_agg(jsonb_build_object(
             'key',       s.key,
             'poleKey',   p.key,
             'start',     s.start_hours,
             'end',       s.end_hours,
             'headcount', s.headcount,
             'staffHeadcount', s.staff_headcount) order by s.sort_order, s.key), '[]'::jsonb) as j
    from shift s join pole p on p.id = s.pole_id
    where p.event_id = p_event_id
  ),
  artists as (
    select coalesce(jsonb_agg(jsonb_build_object(
             'key',                a.key,
             'name',               a.name,
             'start',              a.start_hours,
             'end',                a.end_hours,
             'size',               a.size,
             'changeoverBefore',   a.changeover_before,
             'changeoverAfter',    a.changeover_after,
             'trainTickets',       a.train_tickets,
             'trainDone',          a.train_done,
             'trainCost',          a.train_cost,
             'planeTickets',       a.plane_tickets,
             'planeDone',          a.plane_done,
             'planeCost',          a.plane_cost,
             'contactPhone',       a.contact_phone,
             'technicalNeeds',     a.technical_needs,
             'patchSize',          a.patch_size,
             'notes',              a.notes,
             'soundcheckNeeded',   a.soundcheck_needed,
             'soundcheckStart',    a.soundcheck_start,
             'soundcheckEnd',      a.soundcheck_end,
             'soundcheckEngineer', a.soundcheck_engineer,
             'colour',             a.colour,
             'extraGuests', coalesce((
               select jsonb_agg(jsonb_build_object(
                        'key',       g.key,
                        'firstName', g.first_name,
                        'lastName',  g.last_name)
                      order by g.sort_order, g.key)
               from artist_guest g where g.artist_id = a.id and g.member_id is null), '[]'::jsonb),
             'members', coalesce((
               select jsonb_agg(jsonb_build_object(
                        'key',          m.key,
                        'firstName',    m.first_name,
                        'lastName',     m.last_name,
                        'role',         m.role,
                        'diet',         m.diet,
                        'allergies',    m.allergies,
                        -- Null travels as null: "follow the event's figure".
                        'drinkTickets', m.drink_tickets,
                        'payment',      m.payment,
                        'guests', coalesce((
                          select jsonb_agg(jsonb_build_object(
                                   'key',       g.key,
                                   'firstName', g.first_name,
                                   'lastName',  g.last_name)
                                 order by g.sort_order, g.key)
                          from artist_guest g where g.member_id = m.id), '[]'::jsonb),
                        'linkedKind',   case when m.organiser_id is not null then 'orga'
                                             when m.volunteer_id is not null then 'benevole'
                                             else null end,
                        'linkedKey',    coalesce(mo.key, mv.key, ''),
                        'email',        m.email,
                        'applicationStatus', m.application_status)
                      order by m.sort_order, m.key)
               from artist_member m
               left join organiser mo on mo.id = m.organiser_id
               left join volunteer mv on mv.id = m.volunteer_id
               where m.artist_id = a.id), '[]'::jsonb),
             'carTrips', coalesce((
               select jsonb_agg(jsonb_build_object(
                        'key',               c.key,
                        'fromAddress',       c.from_address,
                        'fromVenue',         c.from_venue,
                        'toAddress',         c.to_address,
                        'toVenue',           c.to_venue,
                        'fuel',              c.fuel,
                        'consumptionPer100', c.consumption_per_100,
                        'tolls',             c.tolls,
                        -- Null travels as null: not computed, not typed.
                        'distanceKm',        c.distance_km,
                        'cost',              c.cost)
                      order by c.sort_order, c.key)
               from artist_car_trip c where c.artist_id = a.id), '[]'::jsonb))
           order by a.sort_order, a.key), '[]'::jsonb) as j
    from artist a where a.event_id = p_event_id
  ),
  organisers as (
    select coalesce(jsonb_agg(jsonb_build_object(
             'key',        l.key,
             'firstName',  l.first_name,
             'lastName',   l.last_name,
             'email',      l.email,
             'phone',      l.phone,
             'accessCode', l.access_code,
             'diet',       l.diet,
             'allergies',  l.allergies,
             'note',       l.note,
             -- Null travels as null, and means "not on that phase at all".
             'montageFrom',    l.montage_from,
             'demontageUntil', l.demontage_until,
             'skills',         to_jsonb(l.skills),
             'emergencyContact', l.emergency_contact,
             'healthNote',     l.health_note,
             'sideActivityKeys', to_jsonb(l.side_activity_keys),
             'applicationStatus', l.application_status,
             'role',           l.role,
             'asVolunteer',    l.as_volunteer,
             'extraAnswers',   l.extra_answers,
             'montagePoleKeys', coalesce((
                                  select jsonb_agg(pp.key order by opp.sort_order, pp.key)
                                  from organiser_phase_pole opp
                                  join phase_pole pp on pp.id = opp.phase_pole_id
                                  join phase ph      on ph.id = pp.phase_id
                                  where opp.organiser_id = l.id and ph.phase_key = 'montage'
                                ), '[]'::jsonb),
             'demontagePoleKeys', coalesce((
                                  select jsonb_agg(pp.key order by opp.sort_order, pp.key)
                                  from organiser_phase_pole opp
                                  join phase_pole pp on pp.id = opp.phase_pole_id
                                  join phase ph      on ph.id = pp.phase_id
                                  where opp.organiser_id = l.id and ph.phase_key = 'demontage'
                                ), '[]'::jsonb))
             || jsonb_build_object('nickname', l.nickname)
             -- Absent rather than null when unset: the kept bénévole fiche's choices then speak.
             || case when l.exploit_choices is null then '{}'::jsonb
                     else jsonb_build_object('exploitChoices', l.exploit_choices) end
           order by l.sort_order, l.key), '[]'::jsonb) as j
    from organiser l where l.event_id = p_event_id
  ),
  -- Ordered by the role's own sort order, so the same database always produces the same JSON.
  -- That is what makes the round trip checkable at all.
  leader_roles as (
    select coalesce(jsonb_agg(jsonb_build_object(
             'key',          r.key,
             'organiserKey', l.key,
             'poleKey',      p.key,
             'start',        r.start_hours,
             'end',          r.end_hours) order by r.sort_order, r.key), '[]'::jsonb) as j
    from leader_role r
    join organiser l on l.id = r.organiser_id
    join pole      p on p.id = r.pole_id
    where l.event_id = p_event_id
  ),
  volunteers as (
    select coalesce(jsonb_agg(jsonb_build_object(
             'key',            v.key,
             'firstName',      v.first_name,
             'lastName',       v.last_name,
             'nickname',       v.nickname,
             'email',          v.email,
             'phone',          v.phone,
             'accessCode',     v.access_code,
             'diet',            v.diet,
             'allergies',       v.allergies,
             'requestedHours',  v.requested_hours,
             'preferredSlotId', v.preferred_slot_key,
             -- A list since 2026-09-10, ordered by the slot key so the same database always
             -- produces the same JSON: that is what makes the round trip checkable.
             'refusedSlotIds',  coalesce((
                                  select jsonb_agg(vrs.slot_key order by vrs.slot_key)
                                  from volunteer_refused_slot vrs
                                  where vrs.volunteer_id = v.id), '[]'::jsonb),
             'availabilityNote', v.availability_note,
             'avoidedSlotIds',  to_jsonb(v.avoided_slot_keys),
             'unavailable',     v.unavailable,
             'skills',          to_jsonb(v.skills),
             'skillsNote',      v.skills_note,
             'emergencyContact', v.emergency_contact,
             'healthNote',      v.health_note,
             'minor',           v.minor,
             'nicknameMatters', v.nickname_matters,
             'imposedPoleKey',  v.imposed_pole_key,
             'teamKey',         v.team_key,
             'sideActivityKeys', to_jsonb(v.side_activity_keys),
             'equipmentNote',   v.equipment_note,
             -- A list since 2026-09-08, ordered by the pole's own sort order so the same
             -- database always produces the same JSON. That is what makes the round trip
             -- checkable at all.
             'refusedPoleKeys', coalesce((
                                  select jsonb_agg(rp.key order by rp.sort_order, rp.key)
                                  from volunteer_refused_pole vrp
                                  join pole rp on rp.id = vrp.pole_id
                                  where vrp.volunteer_id = v.id), '[]'::jsonb),
             -- In rank order; an unresolved choice has no pole and keeps its answer.
             'choices',         coalesce((
                                  select jsonb_agg(jsonb_build_object(
                                           'poleKey', coalesce(cp.key, ''),
                                           'raw',     vc.raw,
                                           'level',   vc.level,
                                           'anyPole', vc.any_pole) order by vc.rank)
                                  from volunteer_choice vc
                                  left join pole cp on cp.id = vc.pole_id
                                  where vc.volunteer_id = v.id), '[]'::jsonb),
             'artistKeys',      coalesce((
                                  select jsonb_agg(a.key order by a.sort_order, a.key)
                                  from volunteer_artist va
                                  join artist a on a.id = va.artist_id
                                  where va.volunteer_id = v.id), '[]'::jsonb),
             'buddyRawNames',   to_jsonb(v.buddy_raw_names),
             'manualFields',    to_jsonb(v.manual_fields),
             'formAnswers',     v.form_answers,
             'formNotes',       v.form_notes,
             'extraAnswers',    v.extra_answers,
             'needsReview',     v.needs_review,
             'reviewReasons',   to_jsonb(v.review_reasons),
             'enteredByHand',   v.entered_by_hand,
             'status',          v.status,
             'statusSteps',     to_jsonb(v.status_steps),
             'regieNote',       v.regie_note,
             'registeredAt',    v.registered_at,
             'backup',          v.backup,
             'energy',          v.energy,
             -- The two phase answers. The windows are the régisseur's reading of the sentence,
             -- ordered so the same database always produces the same JSON.
             'montage', jsonb_build_object(
                          'present', v.montage_present,
                          'note',    v.montage_note,
                          'windows', coalesce((
                            select jsonb_agg(jsonb_build_object(
                                     'start', w.start_hours, 'end', w.end_hours)
                                   order by w.sort_order, w.start_hours)
                            from volunteer_phase_window w
                            where w.volunteer_id = v.id and w.phase_key = 'montage'
                          ), '[]'::jsonb)),
             'demontage', jsonb_build_object(
                          'present', v.demontage_present,
                          'note',    v.demontage_note,
                          'windows', coalesce((
                            select jsonb_agg(jsonb_build_object(
                                     'start', w.start_hours, 'end', w.end_hours)
                                   order by w.sort_order, w.start_hours)
                            from volunteer_phase_window w
                            where w.volunteer_id = v.id and w.phase_key = 'demontage'
                          ), '[]'::jsonb)))
             || case when v.refused_buddy_raw_names is null then '{}'::jsonb
                     else jsonb_build_object('refusedBuddyRawNames', to_jsonb(v.refused_buddy_raw_names)) end
             || case when v.whatsapp is null then '{}'::jsonb
                     else jsonb_build_object('whatsapp', v.whatsapp) end
             || case when v.own_max_blocks is null then '{}'::jsonb
                     else jsonb_build_object('ownMaxBlocks', v.own_max_blocks) end
             || case when v.sponsor_raw_name = '' then '{}'::jsonb
                     else jsonb_build_object('sponsorRawName', v.sponsor_raw_name) end
           order by v.sort_order, v.key), '[]'::jsonb) as j
    from volunteer v
    where v.event_id = p_event_id
  ),
  buddies as (
    select coalesce(jsonb_agg(jsonb_build_object(
             'fromKey', f.key,
             'toKey',   t.key)
             || case when b.manual then jsonb_build_object('manual', true) else '{}'::jsonb end
             order by b.sort_order, f.key, t.key), '[]'::jsonb) as j
    from buddy_pair b
    join volunteer f on f.id = b.from_volunteer_id
    join volunteer t on t.id = b.to_volunteer_id
    where f.event_id = p_event_id and not b.dismissed
  ),
  dismissed_buddies as (
    select coalesce(jsonb_agg(jsonb_build_object(
             'fromKey', f.key,
             'toKey',   t.key) order by b.sort_order, f.key, t.key), '[]'::jsonb) as j
    from buddy_pair b
    join volunteer f on f.id = b.from_volunteer_id
    join volunteer t on t.id = b.to_volunteer_id
    where f.event_id = p_event_id and b.dismissed
  ),
  assignments as (
    select coalesce(jsonb_agg(jsonb_build_object(
             'volunteerKey', v.key,
             'shiftKey',     s.key,
             'locked',       a.locked,
             'source',       a.source) order by a.sort_order, v.key, s.key), '[]'::jsonb) as j
    from assignment a
    join volunteer v on v.id = a.volunteer_id
    join shift s     on s.id = a.shift_id
    where v.event_id = p_event_id
  ),
  reserve as (
    select coalesce(jsonb_agg(v.key order by v.sort_order, v.key), '[]'::jsonb) as j
    from volunteer v where v.event_id = p_event_id and v.on_reserve
  ),
  organiser_shifts as (
    select coalesce(jsonb_agg(jsonb_build_object(
             'key',          os.key,
             'organiserKey', l.key,
             'shiftKey',     s.key) order by os.sort_order, os.key), '[]'::jsonb) as j
    from organiser_shift os
    join organiser l on l.id = os.organiser_id
    join shift s     on s.id = os.shift_id
    where l.event_id = p_event_id
  ),
  -- The two phases, each built whole and picked out by key below. One row per phase, so this is
  -- read through scalar subqueries rather than joined into the envelope: joining it would
  -- multiply the single event row by two.
  phases as (
    select ph.phase_key,
           jsonb_build_object(
             'id',                ph.phase_key,
             'enabled',           ph.enabled,
             'label',             ph.label,
             'startISO',          as_iso(ph.starts_at),
             'lengthHours',       ph.length_hours,
             'offStartHour',      ph.off_start_hour,
             'offEndHour',        ph.off_end_hour,
             'dayPartSplitHour',  ph.day_part_split_hour,
             'volunteersAllowed', ph.volunteers_allowed,
             'volunteersFrom',    ph.volunteers_from,
             'volunteersUntil',   ph.volunteers_until,
             'poles', coalesce((
               select jsonb_agg(
                        jsonb_build_object('key', pp.key, 'name', pp.name,
                                           'requiredSkills', to_jsonb(pp.required_skills))
                        || case when pp.colour is null then '{}'::jsonb
                                else jsonb_build_object('colour', pp.colour) end
                        || case when pp.whatsapp_link is null then '{}'::jsonb
                                else jsonb_build_object('whatsappLink', pp.whatsapp_link) end
                        order by pp.sort_order, pp.key)
               from phase_pole pp where pp.phase_id = ph.id), '[]'::jsonb),
             'events', coalesce((
               select jsonb_agg(jsonb_build_object(
                        'key',       pe.key,
                        'label',     pe.label,
                        'start',     pe.start_hours,
                        'end',       pe.end_hours,
                        'headcount', pe.headcount,
                        'mirrorOf',  pe.mirror_of)
                      order by pe.sort_order, pe.key)
               from phase_event pe where pe.phase_id = ph.id), '[]'::jsonb),
             'assignments', coalesce((
               select jsonb_agg(jsonb_build_object(
                        'key',        pa.key,
                        'personKind', case when pa.organiser_id is not null
                                           then 'orga' else 'benevole' end,
                        'personKey',  coalesce(po.key, pv.key),
                        'poleKey',    coalesce(ppp.key, ''),
                        'eventKey',   coalesce(pee.key, ''),
                        'start',      pa.start_hours,
                        'end',        pa.end_hours)
                      order by pa.sort_order, pa.key)
               from phase_assignment pa
               left join organiser   po  on po.id  = pa.organiser_id
               left join volunteer   pv  on pv.id  = pa.volunteer_id
               left join phase_pole  ppp on ppp.id = pa.phase_pole_id
               left join phase_event pee on pee.id = pa.phase_event_id
               where pa.phase_id = ph.id), '[]'::jsonb)) as j
    from phase ph where ph.event_id = p_event_id
  ),
  -- The catering: the rules, and the boxes a human ticked against them. Nothing derived, for the
  -- reasons written over the three tables it reads.
  catering as (
    select jsonb_build_object(
      'rules', jsonb_build_object(
        'enabled',           e.catering_enabled,
        'drinkPerHours',     e.drink_per_hours,
        'drinkCountsPhases', e.drink_counts_phases,
        'organiserMeals',    e.organiser_meals,
        'organiserDrinks',   e.organiser_drinks,
        'organiserDrinksFixed', e.organiser_drinks_fixed,
        'organiserDrinksMax', e.organiser_drinks_max,
        'organiserMealsFixed', e.organiser_meals_fixed,
        'artistDrinks',      e.artist_drinks,
        'artistDrinksCumulative', e.artist_drinks_cumulative,
        'services', coalesce((
          select jsonb_agg(jsonb_build_object(
                   'key',      w.key,
                   'label',    w.label,
                   'fromHour', w.from_hour,
                   'toHour',   w.to_hour)
                 order by w.sort_order, w.key)
          from catering_service_window w where w.event_id = e.id), '[]'::jsonb),
        'exploitTiers', coalesce((
          select jsonb_agg(jsonb_build_object(
                   'fromHours', t.from_hours,
                   'meals',     t.meals)
                 order by t.sort_order, t.from_hours)
          from catering_meal_tier t where t.event_id = e.id), '[]'::jsonb)),
      'choices', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'personKind', case when mc.organiser_id is not null then 'orga'
                                    when mc.artist_member_id is not null then 'artiste'
                                    else 'benevole' end,
                 'personKey',  coalesce(mo.key, mv.key, mm.key),
                 'serviceKey', mc.service_key,
                 'takes',      mc.takes)
               order by mc.sort_order, mc.service_key)
        from meal_choice mc
        left join organiser mo on mo.id = mc.organiser_id
        left join volunteer mv on mv.id = mc.volunteer_id
        left join artist_member mm on mm.id = mc.artist_member_id
        left join artist ma on ma.id = mm.artist_id
        where coalesce(mo.event_id, mv.event_id, ma.event_id) = e.id), '[]'::jsonb)) as j
    from event e where e.id = p_event_id
  ),
  -- La billetterie: the configuration and the hand-picked rows. The list itself is derived.
  ticketing as (
    select jsonb_build_object(
      'guestsPerArtist', e.guests_per_artist,
      'reserveOnDoorList', e.reserve_on_door_list,
      'responsablesGetStaffBracelets', e.responsables_get_staff_bracelets,
      'ticketTypes', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'key',   t.key,
                 'label', t.label,
                 'start', t.start_hours,
                 'end',   t.end_hours,
                 'bracelet', t.bracelet)
               order by t.sort_order, t.key)
        from ticket_type t where t.event_id = e.id), '[]'::jsonb),
      'guestTypes', e.guest_types,
      'bracelets', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'key',   b.key,
                 'label', b.label,
                 'defaultFor', coalesce((
                   select jsonb_agg(d.status order by d.sort_order, d.status)
                   from bracelet_default d where d.bracelet_id = b.id), '[]'::jsonb))
               order by b.sort_order, b.key)
        from bracelet_type b where b.event_id = e.id), '[]'::jsonb),
      'extras', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'key',          x.key,
                 'firstName',    x.first_name,
                 'lastName',     x.last_name,
                 'status',       x.status,
                 'phone',        x.phone,
                 'drinkTickets', x.drink_tickets,
                 'mealTickets',  x.meal_tickets,
                 'email',        x.email,
                 'applicationStatus', x.application_status)
               order by x.sort_order, x.key)
        from extra_person x where x.event_id = e.id), '[]'::jsonb),
      'choices', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'personKind',    c.person_kind,
                 'personKey',     c.person_key,
                 'ticketTypeKey', ct.key,
                 'braceletKey',   cb.key,
                 'braceletKeys',  to_jsonb(c.bracelet_keys),
                 'drinkTickets',  c.drink_tickets,
                 'note',          c.note)
               order by c.sort_order, c.person_kind, c.person_key)
        from ticketing_choice c
        left join ticket_type   ct on ct.id = c.ticket_type_id
        left join bracelet_type cb on cb.id = c.bracelet_id
        where c.event_id = e.id), '[]'::jsonb)) as j
    from event e where e.id = p_event_id
  ),
  travel as (
    select jsonb_build_object(
      'fuelPrices', jsonb_build_object(
        'essence',    e.fuel_price_essence,
        'diesel',     e.fuel_price_diesel,
        'electrique', e.fuel_price_electrique,
        'gpl',        e.fuel_price_gpl,
        'autre',      e.fuel_price_autre),
      'tollPerKm', e.toll_per_km) as j
    from event e where e.id = p_event_id
  )
  -- The envelope, not the bare plan: `PlanStore.load` needs the plan and the version it was read
  -- at, and reading them in two calls would leave a window where the version moves under the
  -- working copy. A stale version there is either a save refused for nothing or, worse, a save
  -- accepted over somebody else's, which is the whole thing the lock exists to prevent.
  select jsonb_build_object(
    'version', e.version,
    'savedAt', as_iso(e.updated_at),
    'plan', jsonb_build_object(
      'name',        e.name,
      'startISO',    as_iso(e.starts_at),
      'lengthHours', e.length_hours,
      'sheetUrl',    e.sheet_url,
      'address',     e.address,
      'rules', jsonb_build_object(
        'maxConsecutiveHours',    e.max_consecutive_hours,
        'maxBlocks',              e.max_blocks,
        'minBreakHours',          e.min_break_hours,
        'minHoursPerPerson',      e.min_hours_per_person),
      'slots',       slots.j,
      'preferenceSlots', preference_slots.j,
      'poles',       poles.j,
      'shifts',      shifts.j,
      'artists',     artists.j,
      'organisers',  organisers.j,
      'leaderRoles', leader_roles.j,
      'volunteers',  volunteers.j,
      'buddies',     buddies.j,
      'assignments', assignments.j,
      'reserve',     reserve.j,
      'organiserShifts', organiser_shifts.j,
      -- Absent rather than null when a phase row is somehow missing: the app then falls back to
      -- the defaults it would have built itself, which is the same state.
      'montage',     (select j from phases where phase_key = 'montage'),
      'demontage',   (select j from phases where phase_key = 'demontage'),
      'catering',    catering.j,
      'ticketing',   ticketing.j,
      'travel',      travel.j,
      'constraints', e.constraint_settings,
      'poleChoicesRanked', e.pole_choices_ranked,
      'reserveEnabled', e.reserve_enabled,
      'availabilityMode', e.availability_mode,
      'volume', jsonb_build_object(
        'scope',        e.volume_scope,
        'dayStartHour', e.day_start_hour,
        'options',      to_jsonb(e.volume_options)),
      'formMapping', e.form_mapping,
      'applicationSteps', e.application_steps,
      'mailTemplates', e.mail_templates,
      'whatsappLink', e.whatsapp_link,
      'practical', e.practical,
      'phaseOptions', e.phase_options,
      'skills', e.skills,
      'sideActivities', e.side_activities,
      'equipment', e.equipment,
      'defaultShiftHours', e.default_shift_hours,
      'teamsEnabled', e.teams_enabled,
      'teams', e.teams,
      'markers', e.markers,
      'exploitEvents', e.exploit_events,
      'exploitEventAssignments', e.exploit_event_assignments,
      'ignoredIssues', e.ignored_issues,
      'orgaBuddies', e.orga_buddies,
      'buddyRefusals', e.buddy_refusals,
      'nameDecisions', e.name_decisions,
      'dismissedBuddies', dismissed_buddies.j))
  from event e, slots, preference_slots, poles, shifts, artists, organisers, leader_roles, volunteers, buddies,
       dismissed_buddies, assignments, reserve, organiser_shifts, catering, ticketing, travel
  where e.id = p_event_id;
$fn$;

create or replace function private.write_plan_body(p_event_id uuid, p_plan jsonb)
returns void
language plpgsql
set search_path = public, private
as $fn$
declare
  n_expected int;
  n_written  int;
begin
  -- Out with the old. volunteer cascades to its assignments, buddies, artist links, refused
  -- slots and phase windows; pole cascades to its shifts; organiser and pole both cascade to
  -- leader_role, which is why the organisers are deleted explicitly rather than left to follow
  -- their poles: an orga belongs to the event, not to any one pole. phase cascades to its own
  -- poles, its événements and every placement in it.
  delete from volunteer  where event_id = p_event_id;
  delete from organiser  where event_id = p_event_id;
  delete from pole       where event_id = p_event_id;
  delete from artist     where event_id = p_event_id;
  delete from event_slot where event_id = p_event_id;
  delete from phase      where event_id = p_event_id;
  -- The catering rules are rewritten whole like everything else. meal_choice is not deleted
  -- here: it hangs off volunteer, organiser and artist_member, which were deleted above, and it
  -- went with them.
  delete from catering_service_window where event_id = p_event_id;
  delete from catering_meal_tier      where event_id = p_event_id;
  -- La billetterie, rewritten whole. ticketing_choice goes first: it points at the two types.
  delete from ticketing_choice where event_id = p_event_id;
  delete from ticket_type      where event_id = p_event_id;
  delete from bracelet_type    where event_id = p_event_id;
  delete from extra_person     where event_id = p_event_id;

  update event set
    name                     = p_plan->>'name',
    starts_at                = (p_plan->>'startISO')::timestamptz,
    length_hours             = (p_plan->>'lengthHours')::numeric,
    sheet_url                = coalesce(p_plan->>'sheetUrl', ''),
    address                  = coalesce(p_plan->>'address', ''),
    max_consecutive_hours    = (p_plan#>>'{rules,maxConsecutiveHours}')::numeric,
    max_blocks               = (p_plan#>>'{rules,maxBlocks}')::int,
    min_break_hours          = (p_plan#>>'{rules,minBreakHours}')::numeric,
    min_hours_per_person     = (p_plan#>>'{rules,minHoursPerPerson}')::numeric,
    -- Absent from anything written before PLAN_FORMAT 7, and the defaults are then the state a
    -- plan with no catering opens in: off, with the Loto Tekno figures behind it.
    catering_enabled      = coalesce((p_plan#>>'{catering,rules,enabled}')::boolean, false),
    drink_per_hours       = coalesce((p_plan#>>'{catering,rules,drinkPerHours}')::numeric, 2),
    drink_counts_phases   = coalesce((p_plan#>>'{catering,rules,drinkCountsPhases}')::boolean, false),
    organiser_meals       = coalesce((p_plan#>>'{catering,rules,organiserMeals}')::int, 2),
    organiser_drinks      = coalesce((p_plan#>>'{catering,rules,organiserDrinks}')::int, 2),
    organiser_drinks_fixed = coalesce((p_plan#>>'{catering,rules,organiserDrinksFixed}')::boolean, false),
    organiser_drinks_max  = (p_plan#>>'{catering,rules,organiserDrinksMax}')::int,
    organiser_meals_fixed = coalesce((p_plan#>>'{catering,rules,organiserMealsFixed}')::boolean, false),
    artist_drinks         = coalesce((p_plan#>>'{catering,rules,artistDrinks}')::int, 2),
    artist_drinks_cumulative = coalesce((p_plan#>>'{catering,rules,artistDrinksCumulative}')::boolean, false),
    guests_per_artist     = coalesce((p_plan#>>'{ticketing,guestsPerArtist}')::int, 1),
    reserve_on_door_list  = coalesce((p_plan#>>'{ticketing,reserveOnDoorList}')::boolean, false),
    responsables_get_staff_bracelets = coalesce((p_plan#>>'{ticketing,responsablesGetStaffBracelets}')::boolean, true),
    -- Absent from anything written before PLAN_FORMAT 29: the column keeps what it holds.
    guest_types           = case when jsonb_typeof(p_plan#>'{ticketing,guestTypes}') = 'array'
                                 then p_plan#>'{ticketing,guestTypes}' else guest_types end,
    fuel_price_essence    = coalesce((p_plan#>>'{travel,fuelPrices,essence}')::numeric, 1.75),
    fuel_price_diesel     = coalesce((p_plan#>>'{travel,fuelPrices,diesel}')::numeric, 1.70),
    fuel_price_electrique = coalesce((p_plan#>>'{travel,fuelPrices,electrique}')::numeric, 0.22),
    fuel_price_gpl        = coalesce((p_plan#>>'{travel,fuelPrices,gpl}')::numeric, 0.95),
    fuel_price_autre      = coalesce((p_plan#>>'{travel,fuelPrices,autre}')::numeric, 1.75),
    toll_per_km           = coalesce((p_plan#>>'{travel,tollPerKm}')::numeric, 0.10),
    -- Absent from anything written before PLAN_FORMAT 12, and anything that is not an object is
    -- the defaults too: the column's check would otherwise refuse the whole save for one field.
    constraint_settings   = case when jsonb_typeof(p_plan->'constraints') = 'object'
                                 then p_plan->'constraints' else '{}'::jsonb end,
    -- Absent from anything written before PLAN_FORMAT 13: ranked, per event, 4, 6 or 8, noon.
    pole_choices_ranked   = coalesce((p_plan->>'poleChoicesRanked')::boolean, true),
    -- Absent from anything written before PLAN_FORMAT 33: the Réserve was always there.
    reserve_enabled       = coalesce((p_plan->>'reserveEnabled')::boolean, true),
    availability_mode     = case when p_plan->>'availabilityMode' = 'plages' then 'plages' else 'tranches' end,
    volume_scope          = case when p_plan#>>'{volume,scope}' = 'day' then 'day' else 'event' end,
    day_start_hour        = coalesce((p_plan#>>'{volume,dayStartHour}')::numeric, 12),
    volume_options        = coalesce((select array_agg((o #>> '{}')::numeric order by (o #>> '{}')::numeric)
                                      from jsonb_array_elements(case when jsonb_typeof(p_plan#>'{volume,options}') = 'array'
                                                                     then p_plan#>'{volume,options}' else '[]'::jsonb end) as vo(o)),
                                     '{4,6,8}'),
    form_mapping          = case when jsonb_typeof(p_plan->'formMapping') = 'object'
                                 then p_plan->'formMapping' else '{}'::jsonb end,
    -- Absent from anything written before PLAN_FORMAT 16: the column keeps what it holds.
    application_steps     = case when jsonb_typeof(p_plan->'applicationSteps') = 'array'
                                 then p_plan->'applicationSteps' else application_steps end,
    mail_templates        = case when jsonb_typeof(p_plan->'mailTemplates') = 'object'
                                 then p_plan->'mailTemplates' else '{}'::jsonb end,
    whatsapp_link         = coalesce(btrim(p_plan->>'whatsappLink'), ''),
    practical             = case when jsonb_typeof(p_plan->'practical') = 'object'
                                 then p_plan->'practical' else '{}'::jsonb end,
    phase_options         = case when jsonb_typeof(p_plan->'phaseOptions') = 'object'
                                 then p_plan->'phaseOptions' else '{}'::jsonb end,
    skills                = case when jsonb_typeof(p_plan->'skills') = 'array'
                                 then p_plan->'skills' else '[]'::jsonb end,
    side_activities       = case when jsonb_typeof(p_plan->'sideActivities') = 'array'
                                 then p_plan->'sideActivities' else '[]'::jsonb end,
    equipment             = case when jsonb_typeof(p_plan->'equipment') = 'array'
                                 then p_plan->'equipment' else '[]'::jsonb end,
    default_shift_hours   = case when (p_plan->>'defaultShiftHours')::numeric > 0
                                 then (p_plan->>'defaultShiftHours')::numeric else 2 end,
    teams_enabled         = coalesce((p_plan->>'teamsEnabled')::boolean, false),
    teams                 = case when jsonb_typeof(p_plan->'teams') = 'array'
                                 then p_plan->'teams' else '[]'::jsonb end,
    markers               = case when jsonb_typeof(p_plan->'markers') = 'array'
                                 then p_plan->'markers' else '[]'::jsonb end,
    -- Absent from anything written before PLAN_FORMAT 42: none.
    exploit_events        = case when jsonb_typeof(p_plan->'exploitEvents') = 'array'
                                 then p_plan->'exploitEvents' else '[]'::jsonb end,
    exploit_event_assignments = case when jsonb_typeof(p_plan->'exploitEventAssignments') = 'array'
                                 then p_plan->'exploitEventAssignments' else '[]'::jsonb end,
    -- Absent from anything written before PLAN_FORMAT 43: nothing ignored.
    ignored_issues        = case when jsonb_typeof(p_plan->'ignoredIssues') = 'array'
                                 then p_plan->'ignoredIssues' else '[]'::jsonb end,
    -- Absent from anything written before PLAN_FORMAT 34: none.
    orga_buddies          = case when jsonb_typeof(p_plan->'orgaBuddies') = 'array'
                                 then p_plan->'orgaBuddies' else '[]'::jsonb end,
    buddy_refusals        = case when jsonb_typeof(p_plan->'buddyRefusals') = 'array'
                                 then p_plan->'buddyRefusals' else '[]'::jsonb end,
    -- Absent from anything written before PLAN_FORMAT 39: none.
    name_decisions        = case when jsonb_typeof(p_plan->'nameDecisions') = 'array'
                                 then p_plan->'nameDecisions' else '[]'::jsonb end
  where id = p_event_id;

  insert into ticket_type (event_id, key, label, start_hours, end_hours, bracelet, sort_order)
  select p_event_id, x->>'key', coalesce(x->>'label', ''),
         (x->>'start')::numeric, (x->>'end')::numeric, coalesce(x->>'bracelet', ''), (ord - 1)::int
  from jsonb_array_elements(coalesce(p_plan#>'{ticketing,ticketTypes}', '[]'::jsonb))
       with ordinality as t(x, ord);

  insert into bracelet_type (event_id, key, label, sort_order)
  select p_event_id, x->>'key', coalesce(x->>'label', ''), (ord - 1)::int
  from jsonb_array_elements(coalesce(p_plan#>'{ticketing,bracelets}', '[]'::jsonb))
       with ordinality as t(x, ord);

  insert into bracelet_default (bracelet_id, status, sort_order)
  select b.id, st.status, (ord - 1)::int
  from jsonb_array_elements(coalesce(p_plan#>'{ticketing,bracelets}', '[]'::jsonb)) as t(x)
  join bracelet_type b on b.event_id = p_event_id and b.key = x->>'key'
  cross join lateral jsonb_array_elements_text(coalesce(x->'defaultFor', '[]'::jsonb))
             with ordinality as st(status, ord)
  on conflict do nothing;

  insert into extra_person (event_id, key, first_name, last_name, status, phone,
                            drink_tickets, meal_tickets, email, application_status, sort_order)
  select p_event_id, x->>'key', coalesce(x->>'firstName', ''), coalesce(x->>'lastName', ''),
         coalesce(x->>'status', 'autre'), coalesce(x->>'phone', ''),
         coalesce((x->>'drinkTickets')::int, 0), coalesce((x->>'mealTickets')::int, 0),
         coalesce(x->>'email', ''),
         case when x->>'applicationStatus' in ('candidature', 'valide', 'annule')
              then x->>'applicationStatus' else 'candidature' end,
         (ord - 1)::int
  from jsonb_array_elements(coalesce(p_plan#>'{ticketing,extras}', '[]'::jsonb))
       with ordinality as t(x, ord);

  -- A choice naming a ticket type or a bracelet the plan no longer holds loses that half; a
  -- choice left with nothing at all is not written, which is what "the default" means.
  -- Since 2026-10-22 the bracelets are a list (braceletKeys, null for the defaults); the single
  -- braceletKey of an older tab is still written, as a list of one.
  insert into ticketing_choice (event_id, person_kind, person_key, ticket_type_id, bracelet_id,
                                bracelet_keys, drink_tickets, note, sort_order)
  select p_event_id, x->>'personKind', x->>'personKey', ct.id, null,
         case when jsonb_typeof(x->'braceletKeys') = 'array'
                then array(select jsonb_array_elements_text(x->'braceletKeys'))
              when cb.id is not null then array[cb.key]
              else null end,
         (x->>'drinkTickets')::int, coalesce(x->>'note', ''), (ord - 1)::int
  from jsonb_array_elements(coalesce(p_plan#>'{ticketing,choices}', '[]'::jsonb))
       with ordinality as t(x, ord)
  left join ticket_type   ct on ct.event_id = p_event_id and ct.key = x->>'ticketTypeKey'
  left join bracelet_type cb on cb.event_id = p_event_id and cb.key = x->>'braceletKey'
  where num_nonnulls(ct.id, cb.id, (x->>'drinkTickets')::int) >= 1 or coalesce(x->>'note', '') <> ''
     or jsonb_typeof(x->'braceletKeys') = 'array'
  on conflict do nothing;

  insert into catering_service_window (event_id, key, label, from_hour, to_hour, sort_order)
  select p_event_id, x->>'key', coalesce(x->>'label', ''),
         (x->>'fromHour')::numeric, (x->>'toHour')::numeric, (ord - 1)::int
  from jsonb_array_elements(coalesce(p_plan#>'{catering,rules,services}', '[]'::jsonb))
       with ordinality as t(x, ord);

  insert into catering_meal_tier (event_id, from_hours, meals, sort_order)
  select p_event_id, (x->>'fromHours')::numeric, (x->>'meals')::int, (ord - 1)::int
  from jsonb_array_elements(coalesce(p_plan#>'{catering,rules,exploitTiers}', '[]'::jsonb))
       with ordinality as t(x, ord);

  insert into event_slot (event_id, kind, slot_key, label, start_hours, end_hours, sort_order)
  select p_event_id, 'refusal', x->>'id', x->>'label',
         (x->>'start')::numeric, (x->>'end')::numeric, (ord - 1)::int
  from jsonb_array_elements(coalesce(p_plan->'slots', '[]'::jsonb)) with ordinality as t(x, ord);

  insert into event_slot (event_id, kind, slot_key, label, start_hours, end_hours,
                          overflow_hours, sort_order)
  select p_event_id, 'preference', x->>'id', x->>'label',
         (x->>'start')::numeric, (x->>'end')::numeric,
         coalesce((x->>'overflowHours')::numeric, 0), (ord - 1)::int
  from jsonb_array_elements(coalesce(p_plan->'preferenceSlots', '[]'::jsonb))
       with ordinality as t(x, ord);

  -- Poles land parentless first, then the tree is tied together by key: a plan is free to list a
  -- sub-pole before its parent.
  insert into pole (event_id, key, name, colour, whatsapp_link, sort_order, allow_all_debutants,
                    min_experienced, locked, leader_support_only, default_headcount,
                    default_staff_headcount, default_shift_hours, required_skills)
  select p_event_id, x->>'key', x->>'name', x->>'colour', nullif(btrim(x->>'whatsappLink'), ''), (ord - 1)::int,
         coalesce((x->>'allowAllDebutants')::boolean, false),
         coalesce((x->>'minExperienced')::int, 0),
         coalesce((x->>'locked')::boolean, false),
         coalesce((x->>'leaderSupportOnly')::boolean, false),
         coalesce((x->>'defaultHeadcount')::int, 1),
         coalesce((x->>'defaultStaffHeadcount')::int, 0),
         (x->>'defaultShiftHours')::numeric,
         coalesce((select array_agg(k #>> '{}')
                   from jsonb_array_elements(case when jsonb_typeof(x->'requiredSkills') = 'array'
                                                  then x->'requiredSkills' else '[]'::jsonb end) as rs(k)),
                  '{}'::text[])
  from jsonb_array_elements(coalesce(p_plan->'poles', '[]'::jsonb)) with ordinality as t(x, ord);

  update pole child set parent_id = parent.id
  from jsonb_array_elements(coalesce(p_plan->'poles', '[]'::jsonb)) as t(x)
  join pole parent on parent.event_id = p_event_id and parent.key = x->>'parentKey'
  where child.event_id = p_event_id and child.key = x->>'key';

  -- Every column past the set's hours is absent from a plan written before PLAN_FORMAT 9, and
  -- each default is the state an act nobody has filled in is in.
  insert into artist (event_id, key, name, start_hours, end_hours, sort_order,
                      size, changeover_before, changeover_after,
                      train_tickets, train_done, train_cost, plane_tickets, plane_done, plane_cost,
                      contact_phone, technical_needs, patch_size, notes,
                      soundcheck_needed, soundcheck_start, soundcheck_end, soundcheck_engineer, colour)
  select p_event_id, x->>'key', x->>'name',
         (x->>'start')::numeric, (x->>'end')::numeric, (ord - 1)::int,
         coalesce((x->>'size')::int, 1),
         coalesce((x->>'changeoverBefore')::numeric, 0),
         coalesce((x->>'changeoverAfter')::numeric, 0),
         coalesce((x->>'trainTickets')::int, 0),
         coalesce((x->>'trainDone')::boolean, false),
         coalesce((x->>'trainCost')::numeric, 0),
         coalesce((x->>'planeTickets')::int, 0),
         coalesce((x->>'planeDone')::boolean, false),
         coalesce((x->>'planeCost')::numeric, 0),
         coalesce(x->>'contactPhone', ''),
         coalesce(x->>'technicalNeeds', ''),
         coalesce((x->>'patchSize')::int, 0),
         coalesce(x->>'notes', ''),
         coalesce((x->>'soundcheckNeeded')::boolean, false),
         coalesce((x->>'soundcheckStart')::numeric, (x->>'start')::numeric),
         coalesce((x->>'soundcheckEnd')::numeric, (x->>'end')::numeric),
         coalesce((x->>'soundcheckEngineer')::boolean, false),
         case when coalesce(x->>'colour', '') ~ '^#[0-9a-fA-F]{6}$' then x->>'colour' else '' end
  from jsonb_array_elements(coalesce(p_plan->'artists', '[]'::jsonb)) with ordinality as t(x, ord);

  insert into shift (pole_id, key, start_hours, end_hours, headcount, staff_headcount, sort_order)
  select p.id, x->>'key', (x->>'start')::numeric, (x->>'end')::numeric,
         (x->>'headcount')::int, coalesce((x->>'staffHeadcount')::int, 0), (ord - 1)::int
  from jsonb_array_elements(coalesce(p_plan->'shifts', '[]'::jsonb)) with ordinality as t(x, ord)
  join pole p on p.event_id = p_event_id and p.key = x->>'poleKey';

  insert into organiser (event_id, key, first_name, last_name, email, phone, access_code,
                         diet, allergies, note, montage_from, demontage_until, skills,
                         emergency_contact, health_note, side_activity_keys, application_status,
                         role, as_volunteer, nickname, exploit_choices, extra_answers, display_name, sort_order)
  select p_event_id, x->>'key',
         coalesce(x->>'firstName', ''), coalesce(x->>'lastName', ''),
         coalesce(x->>'email', ''), coalesce(x->>'phone', ''),
         coalesce(x->>'accessCode', ''),
         coalesce(x->>'diet', ''), coalesce(x->>'allergies', ''), coalesce(x->>'note', ''),
         (x->>'montageFrom')::numeric, (x->>'demontageUntil')::numeric,
         coalesce((select array_agg(k #>> '{}')
                   from jsonb_array_elements(case when jsonb_typeof(x->'skills') = 'array'
                                                  then x->'skills' else '[]'::jsonb end) as os(k)),
                  '{}'::text[]),
         coalesce(x->>'emergencyContact', ''), coalesce(x->>'healthNote', ''),
         coalesce((select array_agg(k #>> '{}')
                   from jsonb_array_elements(case when jsonb_typeof(x->'sideActivityKeys') = 'array'
                                                  then x->'sideActivityKeys' else '[]'::jsonb end) as oa(k)),
                  '{}'::text[]),
         case when x->>'applicationStatus' in ('candidature', 'valide', 'annule')
              then x->>'applicationStatus' else 'candidature' end,
         case when x->>'role' = 'staff' then 'staff' else 'responsable' end,
         case when jsonb_typeof(x->'asVolunteer') = 'object' then x->'asVolunteer' end,
         coalesce(x->>'nickname', ''),
         case when jsonb_typeof(x->'exploitChoices') = 'array' then x->'exploitChoices' end,
         case when jsonb_typeof(x->'extraAnswers') = 'object' then x->'extraAnswers' else '{}'::jsonb end,
         coalesce(nullif(x->>'displayName', ''),
                  btrim(coalesce(x->>'firstName', '') ||
                        case when coalesce(x->>'lastName', '') = '' then ''
                             else ' ' || left(x->>'lastName', 1) || '.' end)),
         (ord - 1)::int
  from jsonb_array_elements(coalesce(p_plan->'organisers', '[]'::jsonb)) with ordinality as t(x, ord);

  -- A role naming an orga or a pole that is not in the same document simply does not join, and
  -- the count check at the end of this function turns that silence into a refused save.
  insert into leader_role (organiser_id, pole_id, key, start_hours, end_hours, sort_order)
  select l.id, p.id, x->>'key',
         (x->>'start')::numeric, (x->>'end')::numeric, (ord - 1)::int
  from jsonb_array_elements(coalesce(p_plan->'leaderRoles', '[]'::jsonb)) with ordinality as t(x, ord)
  join organiser l on l.event_id = p_event_id and l.key = x->>'organiserKey'
  join pole      p on p.event_id = p_event_id and p.key = x->>'poleKey';

  insert into volunteer (event_id, key, first_name, last_name, nickname, display_name,
                         email, phone, access_code, diet, allergies,
                         requested_hours, preferred_slot_key, availability_note, avoided_slot_keys, unavailable,
                         skills, skills_note, emergency_contact, health_note, minor, nickname_matters, whatsapp,
                         own_max_blocks, sponsor_raw_name,
                         imposed_pole_key, team_key, side_activity_keys, equipment_note,
                         buddy_raw_names, refused_buddy_raw_names, manual_fields, form_answers, form_notes, extra_answers, needs_review, review_reasons,
                         montage_present, montage_note, demontage_present, demontage_note,
                         on_reserve, entered_by_hand,
                         status, status_steps, regie_note, registered_at, backup, energy,
                         sort_order)
  select p_event_id, x->>'key', x->>'firstName', x->>'lastName',
         coalesce(x->>'nickname', ''),
         -- The short label, computed over the whole roster by the browser that is saving. The
         -- fallback is the form this database produced on its own until 2026-09-09: good enough
         -- to read, and replaced by the real thing on the next save. See volunteer.display_name.
         coalesce(nullif(x->>'displayName', ''),
                  btrim(coalesce(x->>'firstName', '') ||
                        case when coalesce(x->>'lastName', '') = '' then ''
                             else ' ' || left(x->>'lastName', 1) || '.' end)),
         coalesce(x->>'email', ''), coalesce(x->>'phone', ''), x->>'accessCode',
         coalesce(x->>'diet', ''), coalesce(x->>'allergies', ''),
         (x->>'requestedHours')::numeric,
         nullif(x->>'preferredSlotId', ''),
         coalesce(x->>'availabilityNote', ''),
         coalesce((select array_agg(slot #>> '{}')
                   from jsonb_array_elements(case when jsonb_typeof(x->'avoidedSlotIds') = 'array'
                                                  then x->'avoidedSlotIds' else '[]'::jsonb end)
                        as av(slot)),
                  '{}'::text[]),
         case when jsonb_typeof(x->'unavailable') = 'array' then x->'unavailable' else '[]'::jsonb end,
         coalesce((select array_agg(k #>> '{}')
                   from jsonb_array_elements(case when jsonb_typeof(x->'skills') = 'array'
                                                  then x->'skills' else '[]'::jsonb end) as vs(k)),
                  '{}'::text[]),
         coalesce(x->>'skillsNote', ''),
         coalesce(x->>'emergencyContact', ''),
         coalesce(x->>'healthNote', ''),
         (x->>'minor')::boolean,
         (x->>'nicknameMatters')::boolean,
         (x->>'whatsapp')::boolean,
         case when jsonb_typeof(x->'ownMaxBlocks') = 'number'
              then least(50, greatest(1, (x->>'ownMaxBlocks')::numeric::int))::smallint end,
         coalesce(x->>'sponsorRawName', ''),
         nullif(x->>'imposedPoleKey', ''),
         nullif(x->>'teamKey', ''),
         coalesce((select array_agg(k #>> '{}')
                   from jsonb_array_elements(case when jsonb_typeof(x->'sideActivityKeys') = 'array'
                                                  then x->'sideActivityKeys' else '[]'::jsonb end) as sa(k)),
                  '{}'::text[]),
         coalesce(x->>'equipmentNote', ''),
         coalesce((select array_agg(raw #>> '{}')
                   from jsonb_array_elements(coalesce(x->'buddyRawNames', '[]'::jsonb))
                        as bn(raw)),
                  '{}'::text[]),
         -- Null when absent: the form does not ask it. An empty answer is an empty array.
         case when jsonb_typeof(x->'refusedBuddyRawNames') = 'array'
              then coalesce((select array_agg(raw #>> '{}')
                             from jsonb_array_elements(x->'refusedBuddyRawNames') as rn(raw)),
                            '{}'::text[]) end,
         coalesce((select array_agg(field #>> '{}')
                   from jsonb_array_elements(coalesce(x->'manualFields', '[]'::jsonb))
                        as mf(field)),
                  '{}'::text[]),
         case when jsonb_typeof(x->'formAnswers') = 'object' then x->'formAnswers' else '{}'::jsonb end,
         case when jsonb_typeof(x->'formNotes') = 'object' then x->'formNotes' else '{}'::jsonb end,
         case when jsonb_typeof(x->'extraAnswers') = 'object' then x->'extraAnswers' else '{}'::jsonb end,
         coalesce((x->>'needsReview')::boolean, false),
         coalesce((select array_agg(reason #>> '{}')
                   from jsonb_array_elements(coalesce(x->'reviewReasons', '[]'::jsonb))
                        as rr(reason)),
                  '{}'::text[]),
         coalesce((x#>>'{montage,present}')::boolean, false),
         coalesce(x#>>'{montage,note}', ''),
         coalesce((x#>>'{demontage,present}')::boolean, false),
         coalesce(x#>>'{demontage,note}', ''),
         held.k is not null,
         coalesce((x->>'enteredByHand')::boolean, false),
         case when x->>'status' in ('candidature', 'valide', 'annule') then x->>'status' else 'candidature' end,
         coalesce((select array_agg(step #>> '{}')
                   from jsonb_array_elements(case when jsonb_typeof(x->'statusSteps') = 'array'
                                                  then x->'statusSteps' else '[]'::jsonb end)
                        as ss(step)),
                  '{}'::text[]),
         coalesce(x->>'regieNote', ''),
         coalesce(x->>'registeredAt', ''),
         coalesce((x->>'backup')::boolean, false),
         case when x->>'energy' in ('fonce', 'regulier', 'fatigable', 'premiere') then x->>'energy' end,
         (ord - 1)::int
  from jsonb_array_elements(coalesce(p_plan->'volunteers', '[]'::jsonb))
       with ordinality as t(x, ord)
  left join (select entry #>> '{}' as k
             from jsonb_array_elements(coalesce(p_plan->'reserve', '[]'::jsonb))
                  as rv(entry)) held
         on held.k = x->>'key';

  -- These three are sets, not lists: a plan naming the same refusal, artist or buddy pair twice
  -- loses the repeat, which carries no information either way.
  insert into volunteer_refused_slot (volunteer_id, slot_key)
  select v.id, sk.slot_key
  from jsonb_array_elements(coalesce(p_plan->'volunteers', '[]'::jsonb)) as t(x)
  join volunteer v on v.event_id = p_event_id and v.key = x->>'key'
  cross join lateral jsonb_array_elements_text(coalesce(x->'refusedSlotIds', '[]'::jsonb))
             as sk(slot_key)
  on conflict do nothing;

  insert into volunteer_refused_pole (volunteer_id, pole_id)
  select v.id, p.id
  from jsonb_array_elements(coalesce(p_plan->'volunteers', '[]'::jsonb)) as t(x)
  join volunteer v on v.event_id = p_event_id and v.key = x->>'key'
  cross join lateral jsonb_array_elements_text(coalesce(x->'refusedPoleKeys', '[]'::jsonb))
             as rk(pole_key)
  join pole p on p.event_id = p_event_id and p.key = rk.pole_key
  on conflict do nothing;

  -- A list, in order: the rank is the position in the JSON. A choice naming a pole the plan does
  -- not hold keeps its answer and loses the pole, which is how the engine reads it.
  insert into volunteer_choice (volunteer_id, rank, pole_id, raw, level, any_pole)
  select v.id, (ch.ord - 1)::int, p.id, coalesce(ch.c->>'raw', ''),
         coalesce((ch.c->>'level')::skill_level, 'debutant'),
         coalesce((ch.c->>'anyPole')::boolean, false)
  from jsonb_array_elements(coalesce(p_plan->'volunteers', '[]'::jsonb)) as t(x)
  join volunteer v on v.event_id = p_event_id and v.key = x->>'key'
  cross join lateral jsonb_array_elements(coalesce(x->'choices', '[]'::jsonb)) with ordinality as ch(c, ord)
  left join pole p on p.event_id = p_event_id and p.key = ch.c->>'poleKey';

  insert into volunteer_artist (volunteer_id, artist_id)
  select v.id, a.id
  from jsonb_array_elements(coalesce(p_plan->'volunteers', '[]'::jsonb)) as t(x)
  join volunteer v on v.event_id = p_event_id and v.key = x->>'key'
  cross join lateral jsonb_array_elements(coalesce(x->'artistKeys', '[]'::jsonb)) as ak(k)
  join artist a on a.event_id = p_event_id and a.key = k #>> '{}'
  on conflict do nothing;

  -- After the people, because a member may point at one of them. A link naming somebody the
  -- plan does not hold is written as no link, which is exactly how the engine reads it.
  insert into artist_member (artist_id, key, first_name, last_name, role, diet, allergies,
                             drink_tickets, payment, volunteer_id, organiser_id,
                             email, application_status, sort_order)
  select a.id, m->>'key',
         coalesce(m->>'firstName', ''), coalesce(m->>'lastName', ''),
         coalesce(m->>'role', 'musicien'),
         coalesce(m->>'diet', ''), coalesce(m->>'allergies', ''),
         -- A JSON null reads as SQL null here, which is the "follow the setting" it means.
         (m->>'drinkTickets')::int,
         coalesce(m->>'payment', 'cash'),
         lv.id, lo.id,
         coalesce(m->>'email', ''),
         case when m->>'applicationStatus' in ('candidature', 'valide', 'annule')
              then m->>'applicationStatus' else 'candidature' end,
         (ord - 1)::int
  from jsonb_array_elements(coalesce(p_plan->'artists', '[]'::jsonb)) as t(x)
  join artist a on a.event_id = p_event_id and a.key = x->>'key'
  cross join lateral jsonb_array_elements(coalesce(x->'members', '[]'::jsonb))
             with ordinality as e(m, ord)
  left join volunteer lv on lv.event_id = p_event_id and m->>'linkedKind' = 'benevole'
                        and lv.key = m->>'linkedKey'
  left join organiser lo on lo.event_id = p_event_id and m->>'linkedKind' = 'orga'
                        and lo.key = m->>'linkedKey';

  -- The guests: a member's, then the act's own. Written after the members they hang off.
  insert into artist_guest (artist_id, member_id, key, first_name, last_name, sort_order)
  select a.id, m.id, g->>'key', coalesce(g->>'firstName', ''), coalesce(g->>'lastName', ''),
         (ord - 1)::int
  from jsonb_array_elements(coalesce(p_plan->'artists', '[]'::jsonb)) as t(x)
  join artist a on a.event_id = p_event_id and a.key = x->>'key'
  cross join lateral jsonb_array_elements(coalesce(x->'members', '[]'::jsonb)) as e(mx)
  join artist_member m on m.artist_id = a.id and m.key = mx->>'key'
  cross join lateral jsonb_array_elements(coalesce(mx->'guests', '[]'::jsonb))
             with ordinality as gg(g, ord);

  insert into artist_guest (artist_id, member_id, key, first_name, last_name, sort_order)
  select a.id, null, g->>'key', coalesce(g->>'firstName', ''), coalesce(g->>'lastName', ''),
         (ord - 1)::int
  from jsonb_array_elements(coalesce(p_plan->'artists', '[]'::jsonb)) as t(x)
  join artist a on a.event_id = p_event_id and a.key = x->>'key'
  cross join lateral jsonb_array_elements(coalesce(x->'extraGuests', '[]'::jsonb))
             with ordinality as gg(g, ord);

  insert into artist_car_trip (artist_id, key, from_address, from_venue, to_address, to_venue,
                               fuel, consumption_per_100, tolls, distance_km, cost, sort_order)
  select a.id, c->>'key',
         coalesce(c->>'fromAddress', ''), coalesce((c->>'fromVenue')::boolean, false),
         coalesce(c->>'toAddress', ''),   coalesce((c->>'toVenue')::boolean, true),
         coalesce(c->>'fuel', 'essence'),
         coalesce((c->>'consumptionPer100')::numeric, 0),
         coalesce((c->>'tolls')::boolean, true),
         (c->>'distanceKm')::numeric, (c->>'cost')::numeric,
         (ord - 1)::int
  from jsonb_array_elements(coalesce(p_plan->'artists', '[]'::jsonb)) as t(x)
  join artist a on a.event_id = p_event_id and a.key = x->>'key'
  cross join lateral jsonb_array_elements(coalesce(x->'carTrips', '[]'::jsonb))
             with ordinality as e(c, ord);

  insert into buddy_pair (from_volunteer_id, to_volunteer_id, manual, sort_order)
  select f.id, t.id, coalesce((x->>'manual')::boolean, false), (ord - 1)::int
  from jsonb_array_elements(coalesce(p_plan->'buddies', '[]'::jsonb)) with ordinality as e(x, ord)
  join volunteer f on f.event_id = p_event_id and f.key = x->>'fromKey'
  join volunteer t on t.event_id = p_event_id and t.key = x->>'toKey'
  on conflict do nothing;

  -- The removed pairs after the planned ones: a pair both planned and removed is planned.
  insert into buddy_pair (from_volunteer_id, to_volunteer_id, dismissed, sort_order)
  select f.id, t.id, true, (ord - 1)::int
  from jsonb_array_elements(coalesce(p_plan->'dismissedBuddies', '[]'::jsonb)) with ordinality as e(x, ord)
  join volunteer f on f.event_id = p_event_id and f.key = x->>'fromKey'
  join volunteer t on t.event_id = p_event_id and t.key = x->>'toKey'
  on conflict do nothing;

  insert into assignment (volunteer_id, shift_id, locked, source, sort_order)
  select v.id, s.id,
         coalesce((x->>'locked')::boolean, false),
         coalesce((x->>'source')::assignment_source, 'solver'),
         (ord - 1)::int
  from jsonb_array_elements(coalesce(p_plan->'assignments', '[]'::jsonb))
       with ordinality as e(x, ord)
  join volunteer v on v.event_id = p_event_id and v.key = x->>'volunteerKey'
  join pole p      on p.event_id = p_event_id
  join shift s     on s.pole_id = p.id and s.key = x->>'shiftKey';

  -- An orga in a créneau. Both ends resolve by key or the row is not written, and the count
  -- check at the end turns that into a refused save.
  insert into organiser_shift (organiser_id, shift_id, key, sort_order)
  select l.id, s.id, x->>'key', (ord - 1)::int
  from jsonb_array_elements(coalesce(p_plan->'organiserShifts', '[]'::jsonb))
       with ordinality as t(x, ord)
  join organiser l on l.event_id = p_event_id and l.key = x->>'organiserKey'
  join pole p      on p.event_id = p_event_id
  join shift s     on s.pole_id = p.id and s.key = x->>'shiftKey';

  -- ------------------------------------------------------------------------
  -- The two phases, in dependency order: the phase, then its poles and its événements, then
  -- what refers to them.
  -- ------------------------------------------------------------------------

  insert into phase (event_id, phase_key, enabled, label, starts_at, length_hours,
                     off_start_hour, off_end_hour, day_part_split_hour,
                     volunteers_allowed, volunteers_from, volunteers_until)
  select p_event_id, k.phase_key,
         coalesce((j.x->>'enabled')::boolean, false),
         coalesce(j.x->>'label',
                  case when k.phase_key = 'montage' then 'Montage' else 'Démontage' end),
         coalesce((j.x->>'startISO')::timestamptz, (p_plan->>'startISO')::timestamptz),
         coalesce((j.x->>'lengthHours')::numeric, 72),
         coalesce((j.x->>'offStartHour')::numeric, 0),
         coalesce((j.x->>'offEndHour')::numeric, 8),
         coalesce((j.x->>'dayPartSplitHour')::numeric, 13),
         coalesce((j.x->>'volunteersAllowed')::boolean, false),
         coalesce((j.x->>'volunteersFrom')::numeric, 0),
         coalesce((j.x->>'volunteersUntil')::numeric,
                  coalesce((j.x->>'lengthHours')::numeric, 72))
  from (values ('montage'), ('demontage')) as k(phase_key)
  cross join lateral (select coalesce(p_plan->k.phase_key, '{}'::jsonb) as x) j;

  insert into phase_pole (phase_id, key, name, colour, whatsapp_link, sort_order, required_skills)
  select ph.id, x->>'key', coalesce(x->>'name', ''), x->>'colour', nullif(btrim(x->>'whatsappLink'), ''), (ord - 1)::int,
         coalesce((select array_agg(k #>> '{}')
                   from jsonb_array_elements(case when jsonb_typeof(x->'requiredSkills') = 'array'
                                                  then x->'requiredSkills' else '[]'::jsonb end) as rs(k)),
                  '{}'::text[])
  from phase ph
  cross join lateral jsonb_array_elements(
    coalesce(p_plan->ph.phase_key->'poles', '[]'::jsonb)) with ordinality as t(x, ord)
  where ph.event_id = p_event_id;

  insert into phase_event (phase_id, key, label, start_hours, end_hours, headcount, mirror_of, sort_order)
  select ph.id, x->>'key', coalesce(x->>'label', ''),
         (x->>'start')::numeric, (x->>'end')::numeric,
         coalesce((x->>'headcount')::int, 0), nullif(x->>'mirrorOf', ''), (ord - 1)::int
  from phase ph
  cross join lateral jsonb_array_elements(
    coalesce(p_plan->ph.phase_key->'events', '[]'::jsonb)) with ordinality as t(x, ord)
  where ph.event_id = p_event_id;

  -- Where each orga works during each phase. A key naming a pole the phase does not have simply
  -- does not join: the app treats a missing pole as Général, and so does this.
  insert into organiser_phase_pole (organiser_id, phase_pole_id, sort_order)
  select l.id, pp.id, (ord - 1)::int
  from jsonb_array_elements(coalesce(p_plan->'organisers', '[]'::jsonb)) as t(x)
  join organiser l on l.event_id = p_event_id and l.key = x->>'key'
  cross join (values ('montage', 'montagePoleKeys'), ('demontage', 'demontagePoleKeys'))
             as f(phase_key, field)
  cross join lateral jsonb_array_elements_text(coalesce(x->f.field, '[]'::jsonb))
             with ordinality as k(pole_key, ord)
  join phase ph      on ph.event_id = p_event_id and ph.phase_key = f.phase_key
  join phase_pole pp on pp.phase_id = ph.id and pp.key = k.pole_key
  on conflict do nothing;

  -- A placement resolves both ends or it is not written, and the count check below turns that
  -- into a refused save rather than a box quietly disappearing off somebody's montage.
  insert into phase_assignment (phase_id, key, volunteer_id, organiser_id,
                                phase_pole_id, phase_event_id,
                                start_hours, end_hours, sort_order)
  select ph.id, x->>'key', v.id, l.id, pp.id, pe.id,
         (x->>'start')::numeric, (x->>'end')::numeric, (ord - 1)::int
  from phase ph
  cross join lateral jsonb_array_elements(
    coalesce(p_plan->ph.phase_key->'assignments', '[]'::jsonb)) with ordinality as t(x, ord)
  left join volunteer v   on x->>'personKind' = 'benevole'
                         and v.event_id = p_event_id and v.key = x->>'personKey'
  left join organiser l   on x->>'personKind' = 'orga'
                         and l.event_id = p_event_id and l.key = x->>'personKey'
  left join phase_pole pp on pp.phase_id = ph.id and pp.key = nullif(x->>'poleKey', '')
  left join phase_event pe on pe.phase_id = ph.id and pe.key = nullif(x->>'eventKey', '')
  where ph.event_id = p_event_id
    and num_nonnulls(v.id, l.id) = 1
    and num_nonnulls(pp.id, pe.id) = 1;

  insert into volunteer_phase_window (volunteer_id, phase_key, start_hours, end_hours, sort_order)
  select v.id, f.phase_key, (w->>'start')::numeric, (w->>'end')::numeric, (ord - 1)::int
  from jsonb_array_elements(coalesce(p_plan->'volunteers', '[]'::jsonb)) as t(x)
  join volunteer v on v.event_id = p_event_id and v.key = x->>'key'
  cross join (values ('montage'), ('demontage')) as f(phase_key)
  cross join lateral jsonb_array_elements(coalesce(x->f.phase_key->'windows', '[]'::jsonb))
             with ordinality as e(w, ord);

  -- The boxes a human ticked against the tool. A row naming somebody the plan does not contain
  -- does not join and is counted below like every other reference.
  insert into meal_choice (volunteer_id, organiser_id, artist_member_id, service_key, takes,
                           sort_order)
  select mv.id, mo.id, mm.id, x->>'serviceKey', coalesce((x->>'takes')::boolean, false),
         (ord - 1)::int
  from jsonb_array_elements(coalesce(p_plan#>'{catering,choices}', '[]'::jsonb))
       with ordinality as t(x, ord)
  left join volunteer mv on mv.event_id = p_event_id and x->>'personKind' = 'benevole'
                        and mv.key = x->>'personKey'
  left join organiser mo on mo.event_id = p_event_id and x->>'personKind' = 'orga'
                        and mo.key = x->>'personKey'
  left join artist ma on ma.event_id = p_event_id and x->>'personKind' = 'artiste'
  left join artist_member mm on mm.artist_id = ma.id and mm.key = x->>'personKey'
  where num_nonnulls(mv.id, mo.id, mm.id) = 1;

  -- Every insert above resolves its references by key through a join, so a reference to a key
  -- the plan does not contain would drop the row without a word. This tool must never silently
  -- drop a volunteer, so each count is checked instead.
  n_expected := jsonb_array_length(coalesce(p_plan->'shifts', '[]'::jsonb));
  select count(*) into n_written
  from shift s join pole p on p.id = s.pole_id where p.event_id = p_event_id;
  if n_written <> n_expected then
    raise exception 'save_plan: % shifts in, % written: one names an unknown pole',
      n_expected, n_written;
  end if;

  n_expected := jsonb_array_length(coalesce(p_plan->'volunteers', '[]'::jsonb));
  select count(*) into n_written from volunteer where event_id = p_event_id;
  if n_written <> n_expected then
    raise exception 'save_plan: % volunteers in, % written', n_expected, n_written;
  end if;

  n_expected := jsonb_array_length(coalesce(p_plan->'assignments', '[]'::jsonb));
  select count(*) into n_written
  from assignment a join volunteer v on v.id = a.volunteer_id where v.event_id = p_event_id;
  if n_written <> n_expected then
    raise exception
      'save_plan: % assignments in, % written: one names an unknown volunteer or shift',
      n_expected, n_written;
  end if;

  n_expected := jsonb_array_length(coalesce(p_plan->'organisers', '[]'::jsonb));
  select count(*) into n_written from organiser l where l.event_id = p_event_id;
  if n_written <> n_expected then
    raise exception 'save_plan: % orgas in, % written', n_expected, n_written;
  end if;

  n_expected := jsonb_array_length(coalesce(p_plan->'leaderRoles', '[]'::jsonb));
  select count(*) into n_written
  from leader_role r join organiser l on l.id = r.organiser_id where l.event_id = p_event_id;
  if n_written <> n_expected then
    raise exception
      'save_plan: % rôles de responsable in, % written: one names an unknown orga or pole',
      n_expected, n_written;
  end if;

  n_expected := jsonb_array_length(coalesce(p_plan->'organiserShifts', '[]'::jsonb));
  select count(*) into n_written
  from organiser_shift os join organiser l on l.id = os.organiser_id
  where l.event_id = p_event_id;
  if n_written <> n_expected then
    raise exception
      'save_plan: % orgas en créneau in, % written: one names an unknown orga or créneau',
      n_expected, n_written;
  end if;

  n_expected := jsonb_array_length(coalesce(p_plan#>'{catering,choices}', '[]'::jsonb));
  select count(*) into n_written
  from meal_choice mc
  left join volunteer mv on mv.id = mc.volunteer_id
  left join organiser mo on mo.id = mc.organiser_id
  left join artist_member mm on mm.id = mc.artist_member_id
  left join artist ma on ma.id = mm.artist_id
  where coalesce(mv.event_id, mo.event_id, ma.event_id) = p_event_id;
  if n_written <> n_expected then
    raise exception
      'save_plan: % repas coches in, % written: un nomme une personne inconnue',
      n_expected, n_written;
  end if;

  n_expected := (
    select coalesce(sum(jsonb_array_length(coalesce(x->'extraGuests', '[]'::jsonb))), 0)
         + coalesce(sum((select coalesce(sum(jsonb_array_length(coalesce(mx->'guests', '[]'::jsonb))), 0)
                         from jsonb_array_elements(coalesce(x->'members', '[]'::jsonb)) as e(mx))), 0)
    from jsonb_array_elements(coalesce(p_plan->'artists', '[]'::jsonb)) as t(x));
  select count(*) into n_written
  from artist_guest g join artist a on a.id = g.artist_id where a.event_id = p_event_id;
  if n_written <> n_expected then
    raise exception
      'save_plan: % invites in, % written: un nomme un groupe ou un membre inconnu',
      n_expected, n_written;
  end if;

  -- The placements of both phases together, since one number is enough to say that one of them
  -- did not resolve, and the message names both phases anyway.
  n_expected := jsonb_array_length(coalesce(p_plan#>'{montage,assignments}', '[]'::jsonb))
              + jsonb_array_length(coalesce(p_plan#>'{demontage,assignments}', '[]'::jsonb));
  select count(*) into n_written
  from phase_assignment pa join phase ph on ph.id = pa.phase_id
  where ph.event_id = p_event_id;
  if n_written <> n_expected then
    raise exception
      'save_plan: % affectations montage / démontage in, % written: une nomme une personne, un pôle ou un événement inconnu',
      n_expected, n_written;
  end if;
end;
$fn$;

create or replace function private.personal_extras(p_event uuid, p_kind text, p_key text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $fn$
  select jsonb_build_object(
    'photo', private.photo_hash(p_key),
    'artistes', coalesce((
      select jsonb_agg(jsonb_build_object(
               'nom',   a.name,
               'debut', e.starts_at + make_interval(secs => (a.start_hours * 3600)::float8),
               'fin',   e.starts_at + make_interval(secs => (a.end_hours   * 3600)::float8))
             order by a.start_hours, a.sort_order)
      from artist a
      where a.event_id = e.id and a.end_hours > a.start_hours
    ), '[]'::jsonb),
    'pratique', jsonb_build_object(
      'evenement', e.name,
      'debut',     e.starts_at,
      'fin',       e.starts_at + make_interval(secs => (e.length_hours * 3600)::float8),
      'adresse',   e.address,
      'lieu',      coalesce(e.practical->>'venue', ''),
      'texte',     coalesce(e.practical->>'text', ''),
      'faq', coalesce((
        select jsonb_agg(jsonb_build_object('question', q.x->>'question', 'reponse', q.x->>'answer') order by q.ord)
        from jsonb_array_elements(case when jsonb_typeof(e.practical->'faq') = 'array' then e.practical->'faq' else '[]'::jsonb end)
             with ordinality as q(x, ord)
        where btrim(coalesce(q.x->>'question', '')) <> ''
      ), '[]'::jsonb),
      'urgence_nom', coalesce(e.practical->>'emergencyName', ''),
      'urgence_tel', coalesce(e.practical->>'emergencyPhone', '')
    ),
    -- Null until the régie's browser has saved once since migration 50.
    'droits', (
      select jsonb_build_object(
               'boissons', pe.drinks,
               'repas', pe.meals,
               'repas_detail', to_jsonb(pe.meal_labels),
               'repas_moments', case when pe.meals_by_moment = '{}'::jsonb then null
                                     else jsonb_build_object(
                                       'exploit',   coalesce((pe.meals_by_moment->>'exploit')::int, 0),
                                       'montage',   coalesce((pe.meals_by_moment->>'montage')::int, 0),
                                       'demontage', coalesce((pe.meals_by_moment->>'demontage')::int, 0)) end,
               'billet', pe.ticket,
               'bracelets', to_jsonb(pe.bracelets))
      from person_entitlement pe
      where pe.event_id = e.id and pe.person_kind = p_kind and pe.person_key = p_key
    ),
    'remarques', coalesce((
      select jsonb_agg(jsonb_build_object('texte', r.comment, 'le', r.created_at, 'traite', r.resolved_at is not null) order by r.id desc)
      from (select * from person_remark pr
            where pr.event_id = e.id and pr.person_kind = p_kind and pr.person_key = p_key
            order by pr.id desc limit 5) r
    ), '[]'::jsonb)
  )
  from event e
  where e.id = p_event;
$fn$;

create or replace function public.write_entitlements(p_event_id uuid, p_rows jsonb)
returns int
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_count int;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'write_entitlements: un tableau est attendu';
  end if;
  delete from person_entitlement where event_id = p_event_id;
  insert into person_entitlement (event_id, person_kind, person_key, drinks, meals, meal_labels, meals_by_moment, ticket, bracelets)
  select distinct on (x->>'kind', x->>'key')
         p_event_id, x->>'kind', x->>'key',
         greatest(0, coalesce((x->>'drinks')::int, 0)),
         greatest(0, coalesce((x->>'meals')::int, 0)),
         array(select jsonb_array_elements_text(case when jsonb_typeof(x->'mealLabels') = 'array' then x->'mealLabels' else '[]'::jsonb end)),
         case when jsonb_typeof(x->'mealsByMoment') = 'object' then x->'mealsByMoment' else '{}'::jsonb end,
         coalesce(x->>'ticket', ''),
         array(select jsonb_array_elements_text(case when jsonb_typeof(x->'bracelets') = 'array' then x->'bracelets' else '[]'::jsonb end))
  from jsonb_array_elements(p_rows) as r(x)
  where x->>'kind' in ('benevole', 'orga') and coalesce(x->>'key', '') <> '';
  get diagnostics v_count = row_count;
  return v_count;
end;
$fn$;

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
      'surnom', me.nickname,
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
                   'email', l.email,
                   'photo', private.photo_hash(l.key)))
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
               ), '[]'::jsonb) as avec,
               -- Who works the same créneau, since 2026-10-26, with their photo: the bénévoles
               -- by their short label, the Staff by first name and initial. No contact detail.
               coalesce((
                 select jsonb_agg(t.x order by t.x->>'nom')
                 from (
                   select jsonb_build_object('nom', o.display_name, 'photo', private.photo_hash(o.key), 'staff', false) as x
                   from assignment a2
                   join volunteer o on o.id = a2.volunteer_id
                   where a2.shift_id = s.id and o.id <> me.id
                   union all
                   select jsonb_build_object(
                            'nom', coalesce(nullif(st.display_name, ''), btrim(st.first_name || ' ' || coalesce(nullif(left(st.last_name, 1), '') || '.', ''))),
                            'photo', private.photo_hash(st.key), 'staff', true)
                   from (select distinct os2.organiser_id from organiser_shift os2 where os2.shift_id = s.id) mates
                   join organiser st on st.id = mates.organiser_id
                 ) t
               ), '[]'::jsonb) as equipe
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
    -- The exploit's événements this person is on, since 2026-10-29: event.exploit_event_assignments
    -- naming them, with the événement's name from event.exploit_events. Hours of the event.
    'evenements', coalesce((
      select jsonb_agg(jsonb_build_object(
               'label', coalesce(ee.x->>'label', ''),
               'debut', e.starts_at + make_interval(secs => ((pa.x->>'start')::numeric * 3600)::float8),
               'fin',   e.starts_at + make_interval(secs => ((pa.x->>'end')::numeric * 3600)::float8))
             order by (pa.x->>'start')::numeric)
      from event e
      cross join lateral jsonb_array_elements(e.exploit_event_assignments) as pa(x)
      left join lateral (
        select ev.x from jsonb_array_elements(e.exploit_events) as ev(x)
        where ev.x->>'key' = pa.x->>'eventKey' limit 1
      ) ee on true
      where e.id = me.event_id
        and pa.x->>'personKind' = 'benevole'
        and pa.x->>'personKey' = me.key
        and jsonb_typeof(pa.x->'start') = 'number'
        and jsonb_typeof(pa.x->'end') = 'number'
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
    'whatsapp', private.whatsapp_links(me.id),
    -- What this person entered, since 2026-10-26, for the « Info perso » tab. The health note is
    -- left out on purpose: a code is shared more easily than an account.
    'perso', jsonb_build_object(
      'prenom', me.first_name,
      'nom', me.last_name,
      'surnom', me.nickname,
      'email', me.email,
      'telephone', me.phone,
      'regime', me.diet,
      'allergies', me.allergies,
      'contact_urgence', me.emergency_contact,
      'heures_demandees', me.requested_hours,
      'choix', coalesce((
        select jsonb_agg(case when c.any_pole then 'Tous les pôles'
                              when p.id is not null then coalesce(parent.name || ' / ', '') || p.name
                              else c.raw end order by c.rank)
        from volunteer_choice c
        left join pole p on p.id = c.pole_id
        left join pole parent on parent.id = p.parent_id
        where c.volunteer_id = me.id
      ), '[]'::jsonb),
      'disponibilites', me.availability_note,
      'montage', me.montage_present,
      'demontage', me.demontage_present
    )
  ) || private.personal_extras(me.event_id, 'benevole', me.key)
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
      'surnom', me.nickname,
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
                   'email', l.email,
                   'photo', private.photo_hash(l.key)))
                 from leader_role r
                 join organiser l on l.id = r.organiser_id
                 where (r.pole_id = p.id or r.pole_id = parent.id) and l.id <> me.id
               ), '[]'::jsonb) as responsables,
               coalesce((
                 select jsonb_agg(o.display_name order by o.display_name)
                 from assignment a2
                 join volunteer o on o.id = a2.volunteer_id
                 where a2.shift_id = s.id
               ), '[]'::jsonb) as avec,
               -- Who works the same créneau, since 2026-10-26, with their photo: the bénévoles
               -- by their short label, the Staff by first name and initial. No contact detail.
               coalesce((
                 select jsonb_agg(t.x order by t.x->>'nom')
                 from (
                   select jsonb_build_object('nom', o.display_name, 'photo', private.photo_hash(o.key), 'staff', false) as x
                   from assignment a2
                   join volunteer o on o.id = a2.volunteer_id
                   where a2.shift_id = s.id
                   union all
                   select jsonb_build_object(
                            'nom', coalesce(nullif(st.display_name, ''), btrim(st.first_name || ' ' || coalesce(nullif(left(st.last_name, 1), '') || '.', ''))),
                            'photo', private.photo_hash(st.key), 'staff', true)
                   from (select distinct os2.organiser_id from organiser_shift os2 where os2.shift_id = s.id) mates
                   join organiser st on st.id = mates.organiser_id where st.id <> me.id
                 ) t
               ), '[]'::jsonb) as equipe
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
    -- The exploit's événements this person is on, since 2026-10-29: event.exploit_event_assignments
    -- naming them, with the événement's name from event.exploit_events. Hours of the event.
    'evenements', coalesce((
      select jsonb_agg(jsonb_build_object(
               'label', coalesce(ee.x->>'label', ''),
               'debut', e.starts_at + make_interval(secs => ((pa.x->>'start')::numeric * 3600)::float8),
               'fin',   e.starts_at + make_interval(secs => ((pa.x->>'end')::numeric * 3600)::float8))
             order by (pa.x->>'start')::numeric)
      from event e
      cross join lateral jsonb_array_elements(e.exploit_event_assignments) as pa(x)
      left join lateral (
        select ev.x from jsonb_array_elements(e.exploit_events) as ev(x)
        where ev.x->>'key' = pa.x->>'eventKey' limit 1
      ) ee on true
      where e.id = me.event_id
        and pa.x->>'personKind' = 'orga'
        and pa.x->>'personKey' = me.key
        and jsonb_typeof(pa.x->'start') = 'number'
        and jsonb_typeof(pa.x->'end') = 'number'
    ), '[]'::jsonb),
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
    'whatsapp', private.organiser_whatsapp_links(me.id),
    -- The poles a Responsable runs, since 2026-10-26, with their window; null hours are the
    -- whole event.
    'responsabilites', coalesce((
      select jsonb_agg(jsonb_build_object(
               'pole',  coalesce(parent.name || ' / ', '') || p.name,
               'debut', case when r.start_hours is null then null
                             else ev.starts_at + make_interval(secs => (r.start_hours * 3600)::float8) end,
               'fin',   case when r.end_hours is null then null
                             else ev.starts_at + make_interval(secs => (r.end_hours * 3600)::float8) end,
               -- Who works the pole (and its sous-pôles) in that window, since 2026-11-02 (migration
               -- 59): one row per person and créneau, with the number a Responsable calls them on.
               'equipe', coalesce((
                 select jsonb_agg(t.x order by t.x->>'debut', t.x->>'nom')
                 from (
                   select jsonb_build_object(
                            'nom', v.display_name, 'telephone', v.phone, 'photo', private.photo_hash(v.key),
                            'staff', false, 'pole', coalesce(sparent.name || ' / ', '') || sp.name,
                            'debut', ev.starts_at + make_interval(secs => (s.start_hours * 3600)::float8),
                            'fin',   ev.starts_at + make_interval(secs => (s.end_hours   * 3600)::float8)) as x
                   from shift s
                   join pole sp on sp.id = s.pole_id
                   left join pole sparent on sparent.id = sp.parent_id
                   join assignment a on a.shift_id = s.id
                   join volunteer v on v.id = a.volunteer_id
                   where (sp.id = p.id or sp.parent_id = p.id)
                     and (r.start_hours is null or r.end_hours is null
                          or (s.end_hours > r.start_hours and s.start_hours < r.end_hours))
                   union all
                   select jsonb_build_object(
                            'nom', coalesce(nullif(o.display_name, ''), btrim(o.first_name || ' ' || o.last_name)),
                            'telephone', o.phone, 'photo', private.photo_hash(o.key),
                            'staff', true, 'pole', coalesce(sparent.name || ' / ', '') || sp.name,
                            'debut', ev.starts_at + make_interval(secs => (s.start_hours * 3600)::float8),
                            'fin',   ev.starts_at + make_interval(secs => (s.end_hours   * 3600)::float8))
                   from shift s
                   join pole sp on sp.id = s.pole_id
                   left join pole sparent on sparent.id = sp.parent_id
                   join (select distinct os.shift_id, os.organiser_id from organiser_shift os) os on os.shift_id = s.id
                   join organiser o on o.id = os.organiser_id
                   where (sp.id = p.id or sp.parent_id = p.id) and o.id <> me.id
                     and (r.start_hours is null or r.end_hours is null
                          or (s.end_hours > r.start_hours and s.start_hours < r.end_hours))
                 ) t
               ), '[]'::jsonb))
             order by coalesce(r.start_hours, 0), p.sort_order)
      from leader_role r
      join pole p  on p.id = r.pole_id
      join event ev on ev.id = p.event_id
      left join pole parent on parent.id = p.parent_id
      where r.organiser_id = me.id
    ), '[]'::jsonb),
    -- What this person entered, since 2026-10-26. The health note is left out on purpose.
    'perso', jsonb_build_object(
      'prenom', me.first_name,
      'nom', me.last_name,
      'surnom', me.nickname,
      'email', me.email,
      'telephone', me.phone,
      'regime', me.diet,
      'allergies', me.allergies,
      'contact_urgence', me.emergency_contact
    )
  ) || private.personal_extras(me.event_id, 'orga', me.key)
  from organiser me
  where me.id = p_organiser;
$fn$;

-- ---------------------------------------------------------------------------
-- 3. The oldest build allowed to save
-- ---------------------------------------------------------------------------

update app_setting set number = 45 where name = 'min_plan_format' and number < 45;
