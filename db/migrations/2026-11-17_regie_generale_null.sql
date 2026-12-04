-- migration-sequence: 75
-- Migration 2026-11-17: un Responsable qui n'est pas Régisseur Général s'enregistre de nouveau.
--
-- WHY. Since migration 70, every save of a plan holding a Responsable without the box « Régisseur
-- Général » was refused: « null value in column regie_generale of relation organiser violates
-- not-null constraint ». write_plan_body read the column as
--   role not in ('staff', 'prestataire') and x->'regieGenerale' = 'true'::jsonb
-- and load_plan writes regieGenerale only when true, so for such a Responsable the comparison is
-- NULL, and true AND NULL is NULL.
--
-- WHAT CHANGES. private.write_plan_body replaced whole, from db/schema.sql: the expression wrapped
-- in coalesce(..., false). Nothing else.
--
-- PEOPLE ALREADY IMPORTED: nothing changes. No min_plan_format change. APPLY AFTER 74. Idempotent.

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
    prestataire_meals     = coalesce((p_plan#>>'{catering,rules,prestataireMeals}')::int, 0),
    prestataire_drinks    = coalesce((p_plan#>>'{catering,rules,prestataireDrinks}')::int, 0),
    benefit_rules         = p_plan#>'{catering,rules,benefits}',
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
    clothing              = case when jsonb_typeof(p_plan->'clothing') = 'object'
                                 then p_plan->'clothing' else '{"enabled":false,"types":[],"choices":[]}'::jsonb end,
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

  insert into bracelet_type (event_id, key, label, sort_order, description)
  select p_event_id, x->>'key', coalesce(x->>'label', ''), (ord - 1)::int, coalesce(x->>'description', '')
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
                            drink_tickets, meal_tickets, email, application_status, sort_order,
                            diet, allergies, meal_service_keys)
  select p_event_id, x->>'key', coalesce(x->>'firstName', ''), coalesce(x->>'lastName', ''),
         coalesce(x->>'status', 'autre'), coalesce(x->>'phone', ''),
         coalesce((x->>'drinkTickets')::int, 0), coalesce((x->>'mealTickets')::int, 0),
         coalesce(x->>'email', ''),
         case when x->>'applicationStatus' in ('candidature', 'valide', 'annule')
              then x->>'applicationStatus' else 'candidature' end,
         (ord - 1)::int,
         coalesce(x->>'diet', ''), coalesce(x->>'allergies', ''),
         case when jsonb_typeof(x->'mealServiceKeys') = 'array'
              then array(select jsonb_array_elements_text(x->'mealServiceKeys')) end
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

  insert into shift (pole_id, key, start_hours, end_hours, headcount, staff_headcount, label, sort_order)
  select p.id, x->>'key', (x->>'start')::numeric, (x->>'end')::numeric,
         (x->>'headcount')::int, coalesce((x->>'staffHeadcount')::int, 0),
         btrim(coalesce(x->>'label', '')), (ord - 1)::int
  from jsonb_array_elements(coalesce(p_plan->'shifts', '[]'::jsonb)) with ordinality as t(x, ord)
  join pole p on p.event_id = p_event_id and p.key = x->>'poleKey';

  insert into organiser (event_id, key, first_name, last_name, email, phone, access_code,
                         diet, allergies, note, montage_from, demontage_until, skills,
                         emergency_contact, health_note, side_activity_keys, application_status,
                         role, as_volunteer, nickname, exploit_choices, extra_answers, clothing_answer, display_name, own_presence, regie_generale, sort_order)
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
         case when x->>'role' in ('staff', 'prestataire') then x->>'role' else 'responsable' end,
         case when jsonb_typeof(x->'asVolunteer') = 'object' then x->'asVolunteer' end,
         coalesce(x->>'nickname', ''),
         case when jsonb_typeof(x->'exploitChoices') = 'array' then x->'exploitChoices' end,
         case when jsonb_typeof(x->'extraAnswers') = 'object' then x->'extraAnswers' else '{}'::jsonb end,
         coalesce(x->>'clothingAnswer', ''),
         coalesce(nullif(x->>'displayName', ''),
                  btrim(coalesce(x->>'firstName', '') ||
                        case when coalesce(x->>'lastName', '') = '' then ''
                             else ' ' || left(x->>'lastName', 1) || '.' end)),
         coalesce((select array_agg(k #>> '{}')
                   from jsonb_array_elements(case when jsonb_typeof(x->'ownPresence') = 'array'
                                                  then x->'ownPresence' else '[]'::jsonb end) as op(k)
                   where k #>> '{}' in ('montage', 'demontage')),
                  '{}'::text[]),
         -- coalesce: an absent key compares to NULL, and a Responsable who is not Régisseur Général
         -- never carries the key (load_plan writes it only when true). Fixed 2026-11-17, migration 75.
         coalesce(coalesce(x->>'role', 'responsable') not in ('staff', 'prestataire') and x->'regieGenerale' = 'true'::jsonb, false),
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
                         buddy_raw_names, refused_buddy_raw_names, manual_fields, form_answers, form_notes, extra_answers, clothing_answer, needs_review, review_reasons,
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
         coalesce(x->>'clothingAnswer', ''),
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
                     volunteers_allowed, volunteers_from, volunteers_until, whole_roles)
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
                  coalesce((j.x->>'lengthHours')::numeric, 72)),
         coalesce((select array_agg(k #>> '{}')
                   from jsonb_array_elements(case when jsonb_typeof(j.x->'wholeRoles') = 'array'
                                                  then j.x->'wholeRoles' else '[]'::jsonb end) as wr(k)
                   where k #>> '{}' in ('staff', 'responsable', 'prestataire')),
                  '{}'::text[])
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
