-- Loto Tekno volunteer planning: Postgres / Supabase schema.
--
-- Naming is English (code side). Every string a volunteer or a pole leader reads is French and
-- lives in the front end, never here.
--
-- Four rules this schema encodes, that the rest of the app depends on:
--
--   1. Nothing is readable by an anonymous client. Volunteers reach their own data only through
--      get_volunteer_schedule(code), which filters inside Postgres.
--
--   2. No scheduling rule is enforced as a database constraint. The validation engine owns them,
--      because a regisseur must always be able to save a plan that is temporarily wrong and see
--      it flagged in red, rather than be blocked by a constraint violation.
--
--   3. THE TABLES MIRROR THE ENGINE'S `Plan`, KEY FOR KEY. Every entity carries the engine's own
--      `key` (a readable slug such as 'bar--service' or 'nom:marie-dupont') next to its uuid, and
--      that key, not the uuid, is what every reference in a saved plan resolves through. The uuid
--      stays because Supabase and the foreign keys want one.
--
--   4. EVERY COLUMN IS EITHER PART OF THE PLAN OR DERIVED AT READ TIME. save_plan() replaces an
--      event's whole contents from one JSON document, so a column the Plan cannot express would
--      be silently wiped by the next save. That is why `imported_at`, `cancelled_at` and
--      `shift.note` are not here: they looked useful, and the first save would have destroyed
--      them without a word.
--
-- Time. The engine counts decimal hours from the event start, and that is the only truth stored
-- here: `start_hours` / `end_hours` everywhere, `event.starts_at` as the single anchor. Real
-- timestamps are computed at read time, in the two functions that show times to a human. Storing
-- both would mean two truths and a slow drift between them.

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------------
-- Enums, mirroring the Google Form answers
-- ---------------------------------------------------------------------------

create type skill_level as enum ('debutant', 'intermediaire', 'expert');

-- What the volunteer answered to "Qu'est ce que tu preferes ?" is NOT an enum any more, since
-- 2026-09-13. It was half_preference ('afternoon', 'evening', 'any'), which baked the loto and
-- the concerts into the database: another event has neither. It is volunteer.preferred_slot_key
-- now, naming an event_slot of kind 'preference' the way a refusal names one of kind 'refusal'.
-- A PREFERENCE, NEVER A RULE: it is scored by the solver and reported to the regisseur. The hard
-- answer about time is volunteer_refused_slot, which is a different question.

create type assignment_source as enum ('solver', 'manual');

-- The slots the form asks "which one can you not do" about are NOT an enum. They were one, and
-- that baked the form's wording into the database: renaming a question meant a migration. They
-- are rows in event_slot now, and a volunteer's refusal names one by its key.

-- ---------------------------------------------------------------------------
-- Event. One event is one plan.
-- ---------------------------------------------------------------------------

create table event (
  id           uuid primary key default gen_random_uuid(),
  name         text        not null,
  -- The anchor for every hour offset in the plan. 2027-03-20 12:00 Europe/Paris.
  starts_at    timestamptz not null,
  -- How long the event runs. The grid spans this, not the shifts.
  length_hours numeric(6,2) not null default 18 check (length_hours > 0),
  -- When the 2-year retention rule emptied this event of its personal data (migration 70).
  personal_purged_at timestamptz,
  -- The Google Sheet the form exports to, remembered after the first import so the screen can
  -- offer a refresh instead of asking for the link again. On the event and not in a browser:
  -- it is a fact about this event, not about one regisseur's laptop.
  sheet_url    text not null default '',
  -- Where it happens, as the regisseur writes it on the poster. Free text, since 2026-09-13.
  address      text not null default '',

  -- Scheduling rules, stored so the regisseur can loosen them without a deploy. None of them
  -- names a moment of the event: evening_starts_at and afternoon_overflow_until, which did,
  -- became event_slot rows of kind 'preference' on 2026-09-13.
  max_consecutive_hours    numeric(4,2) not null default 4,
  max_blocks               int          not null default 2,
  min_break_hours          numeric(4,2) not null default 2,
  min_hours_per_person     numeric(4,2) not null default 4,

  -- LES REPAS ET LES TICKETS BOISSON, 2026-09-12. Off until the regisseur turns them on, which
  -- is the state every plan written before that date opens in: nothing drawn, nothing counted.
  -- The services of a day and the meal tiers are rows of their own, two tables below; what is
  -- here is the handful of figures that are one per event.
  catering_enabled      boolean not null default false,
  -- One drink ticket per this many hours worked. Zero means the event hands out none.
  drink_per_hours       numeric(4,2) not null default 2 check (drink_per_hours >= 0),
  -- Whether the montage and demontage hours count towards the drink tickets as well.
  drink_counts_phases   boolean not null default false,
  -- What an orga is due on the exploit whatever they worked there. A FLOOR, never a ceiling: an
  -- orga who does work a creneau keeps whatever the tiers give them when that is more.
  organiser_meals       int not null default 2 check (organiser_meals >= 0),
  organiser_drinks      int not null default 2 check (organiser_drinks >= 0),
  -- What a member of an act is handed whatever the hours, since 2026-09-13. A member's own
  -- drink_tickets overrides it for that one person.
  artist_drinks         int not null default 2 check (artist_drinks >= 0),
  -- A member who is also a benevole or an orga: both figures added, or the higher of the two.
  artist_drinks_cumulative boolean not null default false,
  -- La billetterie: how many named guests each member of an act may bring. Since 2026-09-13.
  guests_per_artist     int not null default 1 check (guests_per_artist >= 0),
  -- La billetterie: whether the benevoles in reserve are on the door's list. Since 2026-09-15; off
  -- by default, because somebody in reserve is normally not on site.
  reserve_on_door_list  boolean not null default false,
  -- Whether a Responsable also gets the bracelets given to the Staff. Since 2026-10-23.
  responsables_get_staff_bracelets boolean not null default true,
  -- What a car journey is reimbursed at: a fuel price per litre (kWh) by kind, a toll per km.
  fuel_price_essence    numeric(6,3) not null default 1.75,
  fuel_price_diesel     numeric(6,3) not null default 1.70,
  fuel_price_electrique numeric(6,3) not null default 0.22,
  fuel_price_gpl        numeric(6,3) not null default 0.95,
  fuel_price_autre      numeric(6,3) not null default 1.75,
  toll_per_km           numeric(6,3) not null default 0.10,

  -- REGLAGES AVANCES, 2026-09-13: which rule blocks, which one costs and how much, for this event.
  -- ONE JSONB DOCUMENT AND NOT A COLUMN PER CRITERION, the one place this schema stores a plan
  -- field as a document, for two reasons. It is sparse by design (only the criteria the regisseur
  -- changed, so a default improved later reaches every event that never touched it), and a
  -- column per criterion would store the defaults and freeze them. And no query ever reads inside
  -- it: the engine resolves the whole table at once, so there is nothing an index or a join would
  -- ever want. Shape: { criteria: { <id>: { mode?, weight? } }, longDayHours, veryLongDayHours }.
  constraint_settings   jsonb not null default '{}'::jsonb
    check (jsonb_typeof(constraint_settings) = 'object'),

  -- 2026-09-14, the event stops assuming the Loto Tekno's form.
  -- Whether a volunteer's pole choices are an order of preference (true) or a set of equals.
  pole_choices_ranked   boolean not null default true,
  -- 2026-10-25: whether this event uses the Réserve (volunteer.backup). On for the events made
  -- before (the default), off for a new one (the app writes it). See Plan.reserveEnabled.
  reserve_enabled       boolean not null default true,
  -- The Loto Tekno's own parts in the Budget (cartons, lots, a loto then a soirée), since
  -- 2026-12-04. Off for a new event, on for every event made before. See Plan.lotoMode.
  loto_mode             boolean not null default false,
  -- How « ne peut pas travailler » is held, since 2026-10-22: the form's tranches, refused whole,
  -- or exact stretches per person (volunteer.unavailable). See Plan.availabilityMode.
  availability_mode     text not null default 'tranches' check (availability_mode in ('tranches', 'plages')),
  -- Whether the volume asked is for the whole event or for each day, the clock hour a day hands
  -- over to the next, and the volumes the form offers. See tools/src/days.ts.
  volume_scope          text not null default 'event' check (volume_scope in ('event', 'day')),
  day_start_hour        numeric(4,2) not null default 12 check (day_start_hour >= 0 and day_start_hour < 24),
  volume_options        numeric(6,2)[] not null default '{4,6,8}',
  -- The import correspondence the regisseur settled on: columns and closed answers. A document,
  -- for the reason constraint_settings is one: sparse, and never queried inside.
  form_mapping          jsonb not null default '{}'::jsonb
    check (jsonb_typeof(form_mapping) = 'object'),
  -- The messages and checks ticked per benevole (« Mail de confirmation envoyé »...), in order,
  -- as [{key, label}]. Since 2026-09-15. A document for the reason form_mapping is one.
  -- Le Magasin: the equipment and where each piece is, [{key, name, quantity, lender, lenderKind,
  -- lenderKey, status, holder, note}]. A ledger typed by hand, never queried inside. 2026-09-15.
  equipment             jsonb not null default '[]'::jsonb
    check (jsonb_typeof(equipment) = 'array'),
  -- How long a new creneau lasts for every pole not given its own length by hand. 2026-09-17.
  default_shift_hours   numeric not null default 2 check (default_shift_hours > 0),
  -- Pre-montage, weekends: activities with a list and no grid, [{key, label, when}]. 2026-09-15.
  side_activities       jsonb not null default '[]'::jsonb
    check (jsonb_typeof(side_activities) = 'array'),
  -- « Fonctionnement en equipe » and the teams, [{key, name, poleKey}]. Since 2026-09-15.
  teams_enabled         boolean not null default false,
  teams                 jsonb not null default '[]'::jsonb
    check (jsonb_typeof(teams) = 'array'),
  -- Repères on the timelines, [{key, label, moment, start, end}], informative only. 2026-10-23.
  markers               jsonb not null default '[]'::jsonb
    check (jsonb_typeof(markers) = 'array'),
  -- Événements of the exploit, [{key, label, start, end, headcount}] in the event's hours, and who
  -- is on them, [{key, personKind, personKey, poleKey: '', eventKey, start, end}]. Since 2026-10-29.
  -- DOCUMENTS RATHER THAN TABLES: they name people of two kinds, as the binômes do, and nothing
  -- queries inside them. The front drops a placement naming an événement that is gone.
  exploit_events        jsonb not null default '[]'::jsonb
    check (jsonb_typeof(exploit_events) = 'array'),
  exploit_event_assignments jsonb not null default '[]'::jsonb
    check (jsonb_typeof(exploit_event_assignments) = 'array'),
  -- Signalements the regie set aside (« Ignorer »), [{id, code, at}], since 2026-10-29. The id
  -- is the front's issueId (kind, people, creneaux); nothing queries inside it.
  ignored_issues        jsonb not null default '[]'::jsonb
    check (jsonb_typeof(ignored_issues) = 'array'),
  -- The rules of « Contreparties », a document stored whole. 2026-11-05. Null: not converted yet, the
  -- application turns the figures below into rules when it loads the plan (`convertBenefits`).
  benefit_rules         jsonb check (benefit_rules is null or jsonb_typeof(benefit_rules) = 'array'),
  -- The garments of the event, a document stored whole: {enabled, types, choices}. 2026-11-04.
  clothing              jsonb not null default '{"enabled":false,"types":[],"choices":[]}'::jsonb
    check (jsonb_typeof(clothing) = 'object'),
  -- Binômes naming a Staff or a Responsable, and « refus de binôme », since 2026-10-25, as
  -- [{fromKind, fromKey, toKind, toKey, manual?, dismissed?}] (Plan.orgaBuddies, Plan.buddyRefusals).
  -- DOCUMENTS RATHER THAN A TABLE: they name people of two kinds, which a foreign key cannot, and
  -- nothing queries inside them. The engine drops a pair naming somebody gone (pairs.ts).
  -- buddy_refusals is for the regie only: get_organiser_planning strips it.
  orga_buddies          jsonb not null default '[]'::jsonb
    check (jsonb_typeof(orga_buddies) = 'array'),
  buddy_refusals        jsonb not null default '[]'::jsonb
    check (jsonb_typeof(buddy_refusals) = 'array'),
  -- What the regisseur decided about a name typed in a binome answer, since 2026-10-28:
  -- [{relation, fromKind, fromKey, name, toKind?, toKey?}] (Plan.nameDecisions). A document for
  -- the reason orga_buddies is one. For the regie only, like buddy_refusals.
  name_decisions        jsonb not null default '[]'::jsonb
    check (jsonb_typeof(name_decisions) = 'array'),
  -- The competences this event names, [{key, label}] in order. Since 2026-09-15.
  skills                jsonb not null default '[]'::jsonb
    check (jsonb_typeof(skills) = 'array'),
  application_steps     jsonb not null default
    '[{"key":"confirmation","label":"Mail de confirmation envoyé"},{"key":"reconfirmee","label":"Présence reconfirmée"},{"key":"infos","label":"Infos pratiques envoyées"}]'::jsonb
    check (jsonb_typeof(application_steps) = 'array'),
  -- The validation mails, by kind of person, ONLY those the regisseur rewrote: { <audience>:
  -- {subject, body} }. An absent audience sends the default written in tools/src/registration.ts.
  -- Since 2026-10-22. A document for the reason form_mapping is one.
  mail_templates        jsonb not null default '{}'::jsonb
    check (jsonb_typeof(mail_templates) = 'object'),
  -- The invitation link of the event's general WhatsApp discussion, since 2026-10-26. '': none.
  whatsapp_link         text not null default '',
  -- The « Pratique » tab of the personal page, since 2026-10-26: {venue, text, faq, emergencyName,
  -- emergencyPhone}. A document for the reason form_mapping is one; '{}' is nothing typed.
  practical             jsonb not null default '{}'::jsonb
    check (jsonb_typeof(practical) = 'object'),
  -- What the montage and the demontage share: {eventHours, mirrorEvents, mirrorWords}. Since
  -- 2026-10-22. An empty object is the defaults written in tools/src/phase.ts.
  phase_options         jsonb not null default '{}'::jsonb
    check (jsonb_typeof(phase_options) = 'object'),
  -- An orga handed exactly organiser_drinks, whatever the hours, rather than that as a floor.
  organiser_drinks_fixed boolean not null default false,
  -- A Staff member handed exactly organiser_meals of the exploit, rather than that as a floor.
  organiser_meals_fixed boolean not null default false,
  -- The most drink tickets the hours give a Staff member when not fixed, null for no maximum. 2026-10-26.
  organiser_drinks_max  int check (organiser_drinks_max >= 0),
  -- What a Prestataire is handed on the exploit, exactly, whatever the hours. 2026-11-04.
  prestataire_meals     int not null default 0 check (prestataire_meals >= 0),
  prestataire_drinks    int not null default 0 check (prestataire_drinks >= 0),
  -- The kinds of guest the door knows, [{key, label, drinkTickets, mealTickets}]. 2026-10-22.
  guest_types           jsonb not null default
    '[{"key":"partenaire","label":"Partenaire","drinkTickets":0,"mealTickets":0},{"key":"autre","label":"Autre invitation","drinkTickets":0,"mealTickets":0}]'::jsonb
    check (jsonb_typeof(guest_types) = 'array'),

  -- THE OPTIMISTIC LOCK. Every save states the version it was built on; a save against a stale
  -- version is refused and hands back what the database holds, and the browser replays its
  -- unsaved edits on top of it (collaborative mode, 2026-10-25). The realtime channel at the end
  -- of this file only says that a version was saved; the lock is still what keeps every save.
  version    int not null default 1,
  updated_at timestamptz,
  -- French, shown as it stands in the history screen: the label of the edit that produced the
  -- CURRENT version. It moves into plan_version.label when that version is archived, because
  -- the label describes the body being kept and not the save that displaces it.
  last_label text,
  -- The plan format the current contents were written with. A fact about these rows, not a
  -- requirement about writers: that one is app_setting.min_plan_format.
  plan_format int not null default 1
);

-- The slots the form asks about, and their hours. Configuration, not constants.
--
-- TWO KINDS IN ONE TABLE, since 2026-09-13. 'refusal' rows answer "which one can you not do":
-- a hard rule, and together they tile the event. 'preference' rows answer "qu'est ce que tu
-- preferes": a price, not a rule, each with its own tolerated overflow on either side, and they
-- may overlap. The engine reads them as two lists (Plan.slots and Plan.preferenceSlots), never
-- as one, and a key is unique within its kind only.
create table event_slot (
  id             uuid primary key default gen_random_uuid(),
  event_id       uuid not null references event(id) on delete cascade,
  kind           text not null default 'refusal' check (kind in ('refusal', 'preference')),
  slot_key       text not null,
  label          text not null,
  start_hours    numeric(6,2) not null,
  end_hours      numeric(6,2) not null,
  -- "Debordement accepte", preference rows only: how far past either edge a placement may run
  -- before it counts as going against the answer. Always 0 on a refusal row.
  overflow_hours numeric(6,2) not null default 0 check (overflow_hours >= 0),
  sort_order     int not null default 0,
  unique (event_id, kind, slot_key)
);

create index on event_slot (event_id);

-- ---------------------------------------------------------------------------
-- Poles and sub-poles
-- ---------------------------------------------------------------------------

create table pole (
  id          uuid primary key default gen_random_uuid(),
  event_id    uuid not null references event(id) on delete cascade,
  key         text not null,
  parent_id   uuid references pole(id) on delete cascade,
  name        text not null,
  -- Presentation only, and nothing in the engine reads it. It lives with the plan because the
  -- regisseur chooses it and it has to travel with the plan.
  colour      text,
  -- This pole's WhatsApp invitation link, since 2026-10-26. Null: none, a sub-pole then hands
  -- out its parent's. See private.whatsapp_links.
  whatsapp_link text,
  sort_order  int  not null default 0,
  -- Per-pole relaxation of the global "never an all-debutant shift" rule. Off by default.
  allow_all_debutants  boolean not null default false,
  -- Per-pole requirement, 0 by default. Counts intermediaire and expert.
  min_experienced      int     not null default 0,
  -- "The solver leaves this pole alone." A DIFFERENT THING from a locked assignment: a locked
  -- pole is aimed at the solver only, and leaves the regisseur free to keep adjusting it.
  locked               boolean not null default false,
  -- "Whoever runs this pole stays in support and takes no creneau in it." A fact about the job:
  -- on some poles the two fit into one pair of hands, on others they do not. Reported when
  -- contradicted, never refused; nothing in the engine's rules reads it.
  leader_support_only  boolean not null default false,
  -- The competence keys a person needs here (event.skills), since 2026-09-15. Sub-poles inherit.
  required_skills      text[] not null default '{}',
  -- Starting values for a new shift of this pole, not rules. They are copied into the shift at
  -- creation and never read again, so raising one later cannot silently rewrite the shifts the
  -- regisseur has already tuned by hand.
  -- 0 since 2026-10-24: a pole held by the Staff has no bénévole place by default.
  default_headcount    int     not null default 1 check (default_headcount >= 0),
  -- The Staff places of a new shift of this pole, since 2026-10-24. Copied like the others.
  default_staff_headcount int  not null default 0 check (default_staff_headcount >= 0),
  default_shift_hours  numeric(4,2),
  unique (event_id, key)
);

create index on pole (event_id);
create index on pole (parent_id);

-- AN ORGA: somebody who runs the event rather than signs up for a shift of it. Never a
-- volunteer, never assigned to a créneau by the solver, and subject to none of the volunteers'
-- rules: no hour ceiling, no preference, no score.
--
-- A RESPONSABLE IS AN ORGA HOLDING A leader_role, and that is the whole of the difference.
-- Every responsable is an orga; most orgas are not responsables. Called `leader` until
-- 2026-09-10, when the form these rows are imported from turned out to be the orga form.
create table organiser (
  id          uuid primary key default gen_random_uuid(),
  event_id    uuid not null references event(id) on delete cascade,
  key         text not null,
  first_name  text not null default '',
  last_name   text not null default '',
  -- The grid's short label, written by the saving browser like volunteer.display_name (2026-11-02,
  -- migration 59): « Camille », or « Camille D. » when another person goes by a near name.
  display_name text not null default '',
  email       text not null default '',
  phone       text not null default '',
  -- The credential, and the only one an orga has. Longer than a volunteer's on purpose: this
  -- one opens the whole planning, the contact details of every volunteer included, so it guards
  -- what a régisseur's password guards. Since 2026-10-26 every orga has one from the moment they
  -- exist (migration 48 gave one to those who had none), and keeps it across every change of
  -- status. Empty is still refused by every lookup, and the uniqueness below stays partial.
  access_code text not null default '',
  -- Kept apart because a caterer reads them differently: a diet is a preference to cater for,
  -- an allergy is a thing that must not be in the food.
  diet        text not null default '',
  allergies   text not null default '',
  note        text not null default '',
  -- When they arrive for the montage, and when they leave the démontage, each in hours from
  -- THEIR OWN phase's start. Null means not on that phase at all, which is the answer that
  -- matters: being drawn on a montage is always something somebody said.
  montage_from    numeric(6,2),
  demontage_until numeric(6,2),
  -- The phases where montage_from / demontage_until hold against the rule of their kind
  -- (phase.whole_roles), since 2026-11-10: the exception written on the fiche.
  own_presence    text[] not null default '{}',
  -- The competence keys this orga holds (event.skills), set by hand. Since 2026-09-15.
  skills      text[] not null default '{}',
  -- Field data, since 2026-09-15, as for a benevole.
  emergency_contact text not null default '',
  health_note text not null default '',
  -- The side activities this orga is keen on. Since 2026-09-15.
  side_activity_keys text[] not null default '{}',
  -- Validated by the regisseur or not, as volunteer.status. Since 2026-10-22. Marks, never blocks.
  application_status text not null default 'candidature'
    check (application_status in ('candidature', 'valide', 'annule')),
  -- Staff or Responsable, since 2026-10-23, or Prestataire, since 2026-11-04. A Responsable alone
  -- may hold poles (leader_role).
  role            text not null default 'responsable' check (role in ('responsable', 'staff', 'prestataire')),
  -- What this person answered as a bénévole, kept whole when they became Staff or Responsable,
  -- and put back if they become a bénévole again. Since 2026-10-24. Null: never a bénévole here.
  as_volunteer    jsonb check (as_volunteer is null or jsonb_typeof(as_volunteer) = 'object'),
  -- The name they go by, as volunteer.nickname. Since 2026-10-25. Empty: none.
  nickname        text not null default '',
  -- « Régisseur Général », since 2026-11-17 (migration 68): a Responsable whose code opens the whole
  -- planning, read only, instead of their own poles. Only ever true on a Responsable.
  regie_generale  boolean not null default false,
  -- The exploit poles they would rather work in, [{poleKey, raw, level, anyPole?}] as a
  -- volunteer's choices, since 2026-10-29. Null: the kept bénévole fiche's, else none. A document
  -- for the reason as_volunteer is one: read whole, never queried inside.
  exploit_choices jsonb check (exploit_choices is null or jsonb_typeof(exploit_choices) = 'array'),
  -- Their time preferences, stamina and own answer to the Staff rhythm rules, since 2026-11-19
  -- (migration 79): {preferredSlotId?, refusedSlotIds?, avoidedSlotIds?, energy?, rhythmRules?},
  -- only the keys set by hand (absent: the kept bénévole fiche's, or the event's switch). A
  -- document for the reason exploit_choices is one: read whole, never queried inside.
  staff_preferences jsonb not null default '{}'::jsonb check (jsonb_typeof(staff_preferences) = 'object'),
  -- As volunteer.extra_answers, from the Staff form or, for a Staff who only filled the bénévole
  -- form, from that one. Since 2026-11-02.
  extra_answers   jsonb not null default '{}'::jsonb check (jsonb_typeof(extra_answers) = 'object'),
  -- The form's answer about the clothing size, as written. 2026-11-04.
  clothing_answer text not null default '',
  sort_order  int not null default 0,
  unique (event_id, key)
);

-- Two orgas may not share a code. Any number of them may have none yet.
create unique index organiser_access_code_key on organiser (access_code) where access_code <> '';

create index on organiser (event_id);

-- BEING A RESPONSABLE: one pole an orga runs, and when. Nothing here is checked against
-- anything: two windows may overlap, and a person may hold two of them on the SAME pole, which
-- is how "de 14h à 18h, puis de 22h à 02h" is written down. A responsable is recorded, never
-- scheduled.
create table leader_role (
  id           uuid primary key default gen_random_uuid(),
  organiser_id uuid not null references organiser(id) on delete cascade,
  pole_id     uuid not null references pole(id)   on delete cascade,
  key         text not null,
  start_hours numeric(6,2),
  end_hours   numeric(6,2),
  sort_order  int not null default 0,
  -- Per pole, like `shift`. Deliberately NOT unique per (organiser, pole): a second role on
  -- the same pole is a second window, and refusing it would lose a legitimate answer.
  unique (pole_id, key)
);

create index on leader_role (organiser_id);
create index on leader_role (pole_id);

-- ---------------------------------------------------------------------------
-- Shifts
-- ---------------------------------------------------------------------------

-- A shift has its own duration. Two 2h shifts at different times and one 4h shift are both
-- normal. Only leaf poles carry shifts, but that is a UI rule, not a constraint here.
create table shift (
  id             uuid primary key default gen_random_uuid(),
  pole_id        uuid not null references pole(id) on delete cascade,
  key            text not null,
  start_hours    numeric(6,2) not null,
  end_hours      numeric(6,2) not null,
  -- Per shift, always. The UI draws one box per unit, and a rush hour simply has more boxes than
  -- a quiet one in the same pole. Starts from pole.default_headcount, then diverges freely.
  headcount      int not null check (headcount >= 0),
  -- The Staff places, since 2026-10-24: a post for a Staff or a Responsable, never offered to a
  -- bénévole. Whoever of the Staff stands in the créneau fills these first, then bénévole places.
  staff_headcount int not null default 0 check (staff_headcount >= 0),
  -- The créneau's own name, since 2026-11-13 (migration 65). '' means none.
  label          text not null default '',
  sort_order     int not null default 0,
  duration_hours numeric(6,2) generated always as (end_hours - start_hours) stored,
  unique (pole_id, key),
  check (end_hours > start_hours),
  -- A créneau needing nobody is not one.
  constraint shift_needs_somebody check (headcount + staff_headcount > 0)
);

create index on shift (pole_id);
create index on shift (start_hours);

-- An orga standing in a créneau of the exploit, placed by hand and by hand only.
--
-- NOT AN `assignment`, and deliberately not. An assignment is a volunteer under every rule of
-- this schema and of the solver; an orga is subject to none of them. The one thing the engine
-- knows about these rows is that they take a place: `PlanIndex.headcountOf` subtracts them from
-- what a créneau still needs, so the solver stops offering a seat that is already held.
create table organiser_shift (
  id           uuid primary key default gen_random_uuid(),
  organiser_id uuid not null references organiser(id) on delete cascade,
  shift_id     uuid not null references shift(id)     on delete cascade,
  key          text not null,
  sort_order   int  not null default 0,
  unique (shift_id, key)
);

create index organiser_shift_organiser_idx on organiser_shift (organiser_id);
create index organiser_shift_shift_idx     on organiser_shift (shift_id);

-- ---------------------------------------------------------------------------
-- Line-up. A named artist becomes a forbidden window for the volunteers who named them.
-- Set times move late in real events, which is a normal change event for the solver.
--
-- A FILE ON EVERY ACT, since 2026-09-13. The four columns the validator reads (key, name, the
-- set's two hours) are what the table was; the rest is what the regisseur, the caterer and the
-- person booking the trains know about an act and had nowhere to write. Every hour here counts
-- from the event's start, and the balances may be NEGATIVE: a soundcheck the afternoon before
-- the doors open is drawn on the montage, translated at read time, and stored nowhere else.
-- ---------------------------------------------------------------------------

create table artist (
  id          uuid primary key default gen_random_uuid(),
  event_id    uuid not null references event(id) on delete cascade,
  key         text not null,
  name        text not null,
  start_hours numeric(6,2) not null,
  end_hours   numeric(6,2) not null,
  sort_order  int not null default 0,
  -- How many people travel with the act. A figure of its own: known before any name is.
  size                int     not null default 1 check (size >= 0),
  -- The changement de plateau on each side of the set, in hours. Zero is none.
  changeover_before   numeric(6,2) not null default 0 check (changeover_before >= 0),
  changeover_after    numeric(6,2) not null default 0 check (changeover_after >= 0),
  -- Defraiement: what is to be booked, and whether it is.
  train_tickets       int     not null default 0 check (train_tickets >= 0),
  train_done          boolean not null default false,
  train_cost          numeric(9,2) not null default 0,
  plane_tickets       int     not null default 0 check (plane_tickets >= 0),
  plane_done          boolean not null default false,
  plane_cost          numeric(9,2) not null default 0,
  contact_phone       text    not null default '',
  technical_needs     text    not null default '',
  patch_size          int     not null default 0 check (patch_size >= 0),
  notes               text    not null default '',
  -- The balances. The hours are kept when not needed, so unticking and ticking again loses nothing.
  soundcheck_needed   boolean not null default false,
  soundcheck_start    numeric(6,2) not null default 0,
  soundcheck_end      numeric(6,2) not null default 0,
  soundcheck_engineer boolean not null default false,
  -- The act's band on the grids, '#rrggbb', '' for the plain colour (2026-11-02, migration 59).
  colour              text    not null default '' check (colour = '' or colour ~ '^#[0-9a-fA-F]{6}$'),
  unique (event_id, key)
);

create index on artist (event_id);

-- One car journey the association reimburses. from_venue / to_venue true means "le lieu de
-- l'evenement", read from event.address when shown rather than copied here.
create table artist_car_trip (
  id                  uuid primary key default gen_random_uuid(),
  artist_id           uuid not null references artist(id) on delete cascade,
  key                 text not null,
  from_address        text not null default '',
  from_venue          boolean not null default false,
  to_address          text not null default '',
  to_venue            boolean not null default true,
  fuel                text not null default 'essence'
                      check (fuel in ('essence', 'diesel', 'electrique', 'gpl', 'autre')),
  consumption_per_100 numeric(6,2) not null default 0 check (consumption_per_100 >= 0),
  tolls               boolean not null default true,
  -- Null until computed from the map or typed. Kept apart so a typed cost survives a recompute.
  distance_km         numeric(8,1),
  cost                numeric(9,2),
  sort_order          int not null default 0,
  unique (artist_id, key)
);

create index artist_car_trip_artist_idx on artist_car_trip (artist_id);

-- ---------------------------------------------------------------------------
-- Volunteers
-- ---------------------------------------------------------------------------

create table volunteer (
  id             uuid primary key default gen_random_uuid(),
  event_id       uuid not null references event(id) on delete cascade,
  key            text not null,
  first_name     text not null,
  last_name      text not null,
  -- "Surnom (si tu préfères qu'on t'appelle par celui-ci)", as answered. Empty when it was not.
  nickname       text not null default '',
  -- The label this person is shown under wherever the whole name does not fit: their nickname or
  -- first name, then only as much of the surname as it takes to tell them apart from everybody
  -- else the tool knows, volunteers and pole leaders together.
  --
  -- DERIVED, AND WRITTEN HERE ON PURPOSE. How much of a surname a label needs is a question
  -- about the whole roster, and the two functions at the bottom of this file that read it,
  -- get_volunteer_schedule and get_public_planning, answer one person at a time. Computing it in
  -- SQL would mean a second implementation of `tools/src/display.ts` that has to agree with the
  -- first one forever. The browser computes it and every save rewrites it, so it is a cache of
  -- something recomputed in full each time rather than a fact anybody edits.
  display_name   text not null default '',
  email          text not null default '',
  phone          text not null default '',
  -- Generated by the tool at import, never typed by hand. Unambiguous alphabet, 8 characters.
  access_code    text not null,
  -- What the caterer reads, as answered, since 2026-09-12. The form has asked both since the
  -- first export and the importer threw the columns away until then. Free text on purpose, like
  -- organiser.diet beside it: a closed list would have to be invented here, and the answer that
  -- did not fit it would be the one that mattered.
  diet           text not null default '',
  allergies      text not null default '',
  -- Form answers.
  -- 4, 6 and 8 are what the form offers today, and that list is NOT enforced here. The header of
  -- this file says no planning rule is a database constraint, for the reason that a constraint
  -- turns a questionable answer into a failed autosave the regisseur cannot clear. The day the
  -- form offers another duration, a list would be a locked door rather than a safeguard.
  -- Hours, for the event or per day as event.volume_scope says. Numeric since 2026-09-14: an
  -- event may offer 3,5 h.
  requested_hours numeric(6,2) not null check (requested_hours > 0),
  -- A preference, never a rule: the event_slot of kind 'preference' they would rather work, by
  -- key, or null for "peu importe". Was the half_preference enum until 2026-09-13. Not a foreign
  -- key, for the reason volunteer_refused_slot gives: a removed tranche must not delete answers.
  preferred_slot_key text,
  -- The time constraint in the volunteer's own words, as typed, since 2026-09-10. The form
  -- stopped offering four answers and started asking for a sentence. The slots it rules out
  -- are an interpretation of this and live in volunteer_refused_slot; this is the evidence,
  -- and nothing in the tool ever rewrites it.
  availability_note text not null default '',
  -- The refusable tranches this person would rather avoid without refusing them (« oui, mais je
  -- préfère ne pas »), by slot key. Since 2026-09-15. A cost, never a rule; not a foreign key for
  -- the reason volunteer_refused_slot gives.
  avoided_slot_keys text[] not null default '{}',
  -- Windows of the event this person is not there, [{start, end}] in event hours: an arrival, a
  -- departure, a day off. Since 2026-09-15, on top of the refused tranches. A document: never
  -- queried inside, read and written whole with the plan.
  unavailable     jsonb not null default '[]'::jsonb,
  -- The competence keys this person holds (event.skills), read from skills_note or ticked by hand,
  -- and the form's answer as typed. Since 2026-09-15.
  skills          text[] not null default '{}',
  skills_note     text not null default '',
  -- Field data, since 2026-09-15: who to call, health or specific needs, under 18 at the event (the
  -- birth date is read at import and never stored), whether the nickname matters. The first two
  -- are stripped from what an orga holding no pole reads, see get_organiser_planning.
  emergency_contact text not null default '',
  health_note     text not null default '',
  minor           boolean,
  nickname_matters boolean,
  -- The pole a responsable sent this person to, by key, or null. Since 2026-09-15. Not a foreign
  -- key, for the reason volunteer_refused_slot gives: a removed pole must not delete the decision.
  imposed_pole_key text,
  -- The team (event.teams key) this person belongs to, or null. Since 2026-09-15.
  team_key        text,
  -- The side activities (event.side_activities keys) this person is keen on. Since 2026-09-15.
  side_activity_keys text[] not null default '{}',
  -- « Peux-tu ramener du matos ? », as typed, for the Magasin. Since 2026-09-15.
  equipment_note  text not null default '',
  -- The pole choices live in volunteer_choice since 2026-09-14: a form may ask for any number.
  -- Answers the regisseur corrected by hand, by field name, and the reason the fiche is in
  -- the review queue. Both are bookkeeping about the fiche rather than answers: they are what
  -- stops a re-import undoing a correction, and what lets a human say "I have read this".
  manual_fields   text[] not null default '{}',
  -- The form's own answers behind each correctable field, raw, at the last import, since
  -- 2026-10-23. A hand correction is flagged again only when these change. See mergeWithManual.
  form_answers    jsonb not null default '{}'::jsonb check (jsonb_typeof(form_answers) = 'object'),
  -- « Info du formulaire », since 2026-10-25: what was written where the import had a doubt, by
  -- correctable field, kept after the fiche is validated. See Volunteer.formNotes.
  form_notes      jsonb not null default '{}'::jsonb check (jsonb_typeof(form_notes) = 'object'),
  -- The answers to the form's questions the event shows on the fiches (« questions affichées sur
  -- les fiches », FormMapping.ficheQuestions), by question key, as written. Since 2026-11-02.
  extra_answers   jsonb not null default '{}'::jsonb check (jsonb_typeof(extra_answers) = 'object'),
  -- The form's answer about the clothing size, as written. 2026-11-04.
  clothing_answer text not null default '',
  needs_review    boolean not null default false,
  review_reasons  text[] not null default '{}',
  -- What the volunteer typed for "who would you like to work with", not a resolved reference.
  -- Typos and nicknames are kept on purpose: resolving them is a reviewed step, and the resolved
  -- result lands in buddy_pair.
  buddy_raw_names text[] not null default '{}',
  -- « Refus de binôme » as typed, since 2026-10-25, for the regie only. Null: the form does not ask.
  refused_buddy_raw_names text[],
  -- « As-tu WhatsApp ? », since 2026-10-26. False: no WhatsApp link, ever. Null: not asked.
  whatsapp boolean,
  -- This person's own « trop de blocs de travail » limit, since 2026-10-28: the count the regie
  -- validated as fine for them. Null: the event's limit.
  own_max_blocks smallint check (own_max_blocks is null or own_max_blocks between 1 and 50),
  -- « Qui est ton parrain ou ta marraine ? » as typed, since 2026-10-28. Resolved on display.
  sponsor_raw_name text not null default '',
  -- Held in reserve: no shift at all, on purpose, because the event has more registrations than
  -- it has hours to offer. Zero hours is the point, since it is what makes "we did not need you
  -- in the end" a sentence someone can actually say. Never an error, unlike an unexplained 0h.
  on_reserve      boolean not null default false,
  -- Written by the regisseur rather than read from the form, since 2026-09-15: an orga turned into
  -- a benevole on the Personnes tab. The import screen keeps such a person by default when the
  -- export has no row for them, since they never had one to lose.
  entered_by_hand boolean not null default false,
  -- The regisseur's tracking of the application, since 2026-09-15, never read from a form: where
  -- it stands, the steps ticked (event.application_steps keys) and a note. The waiting list is
  -- NOT a status, it is on_reserve above.
  status          text not null default 'candidature'
    check (status in ('candidature', 'valide', 'annule')),
  status_steps    text[] not null default '{}',
  regie_note      text not null default '',
  -- The form's timestamp of the first answer, as the export writes it. Their place in the queue.
  registered_at   text not null default '',
  -- Two answers of the same date: ready to reinforce beyond their volume (the Reserve on every
  -- screen), and how they describe their stamina.
  backup          boolean not null default false,
  energy          text check (energy in ('fonce', 'regulier', 'fatigable', 'premiere')),
  sort_order      int not null default 0,
  unique (event_id, key),
  unique (event_id, access_code)
);

create index on volunteer (event_id);

-- The two phase answers, added 2026-09-10. Same three-part shape as the free-text answers:
-- whether the person comes, the sentence they wrote, and the windows read out of it. A yes
-- with no window is not a missing answer: it means the whole window the régisseur opened to
-- the bénévoles for that phase.
alter table volunteer add column montage_present   boolean not null default false;
alter table volunteer add column montage_note      text    not null default '';
alter table volunteer add column demontage_present boolean not null default false;
alter table volunteer add column demontage_note    text    not null default '';

-- The volunteer view looks a code up on its own, with no event in hand, so codes are unique
-- across every event this database ever holds.
create unique index volunteer_access_code_idx on volunteer (access_code);

-- The acts' people, here rather than beside `artist` since 2026-11-17: a member may BE a bénévole
-- (volunteer_id), so the table must come after volunteer for db/schema.sql to install on a new
-- base, which the first restore test found out.

-- One person of an act. The key is unique across the event and not only within the act, because
-- a meal_choice points at it alone. drink_tickets null means "follow event.artist_drinks".
create table artist_member (
  id            uuid primary key default gen_random_uuid(),
  artist_id     uuid not null references artist(id) on delete cascade,
  key           text not null,
  first_name    text not null default '',
  last_name     text not null default '',
  role          text not null default 'musicien' check (role in ('musicien', 'technicien')),
  diet          text not null default '',
  allergies     text not null default '',
  drink_tickets int check (drink_tickets is null or drink_tickets >= 0),
  payment       text not null default 'cash' check (payment in ('cash', 'facture', 'declare')),
  -- The benevole or the orga this member ALSO is: at most one of the two, and null for nobody.
  -- SET NULL rather than cascade: losing the person does not lose the member, the link simply
  -- stops resolving and the member is counted on their own again.
  volunteer_id  uuid references volunteer(id) on delete set null,
  organiser_id  uuid references organiser(id) on delete set null,
  -- Where the validation mail goes, and whether the member is validated. Since 2026-10-22.
  email         text not null default '',
  application_status text not null default 'candidature'
    check (application_status in ('candidature', 'valide', 'annule')),
  sort_order    int not null default 0,
  unique (artist_id, key),
  check (num_nonnulls(volunteer_id, organiser_id) <= 1)
);

create index artist_member_artist_idx on artist_member (artist_id);

-- Somebody let in on an act's word, by name: a member's guest (member_id set) or one of the
-- act's own (member_id null). "Ce ne doit pas etre une checkbox, mais un nom et un prenom."
-- The key is unique across the event, like a member's: a ticket or a bracelet points at it.
create table artist_guest (
  id         uuid primary key default gen_random_uuid(),
  artist_id  uuid not null references artist(id) on delete cascade,
  member_id  uuid references artist_member(id) on delete cascade,
  key        text not null,
  first_name text not null default '',
  last_name  text not null default '',
  sort_order int not null default 0,
  unique (artist_id, key)
);

create index artist_guest_artist_idx on artist_guest (artist_id);
create index artist_guest_member_idx on artist_guest (member_id);

-- Slots a volunteer cannot work, one row each, by event_slot.slot_key.
--
-- A TABLE AND NOT A COLUMN, since 2026-09-10, for the same reason volunteer_refused_pole is
-- one: the answer became free text, and a sentence can name two slots. The single
-- refused_slot_key kept exactly one of them, and this is a hard constraint, so a dropped
-- refusal is somebody placed at an hour they told us they could not come.
--
-- Deliberately not a foreign key onto event_slot: a regisseur who renames or removes a slot
-- must not have hundreds of answers deleted under them. A key naming a slot that no longer
-- exists simply stops matching, which is exactly what the engine does with it.
create table volunteer_refused_slot (
  volunteer_id uuid not null references volunteer(id) on delete cascade,
  slot_key     text not null,
  primary key (volunteer_id, slot_key)
);

-- Poles a volunteer ruled out, one row each. Refusing a pole refuses its whole subtree, so only
-- root poles are ever named here.
--
-- A TABLE AND NOT A COLUMN, since 2026-09-08. The form asks this with checkboxes, so somebody
-- can rule out three poles, and the single refused_pole_id kept exactly one of them. That is a
-- hard constraint: a dropped refusal is somebody standing in a pole they wrote down that they
-- would not work.
create table volunteer_refused_pole (
  volunteer_id uuid not null references volunteer(id) on delete cascade,
  pole_id      uuid not null references pole(id)      on delete cascade,
  primary key (volunteer_id, pole_id)
);

-- Artists a volunteer does not want to miss. Modelled as a list even though the form asks for
-- one, because widening it later costs nothing here.
-- A volunteer's pole choices, in the order given (rank 0 first). A LIST SINCE 2026-09-14, where
-- two pairs of columns used to hold exactly two. The raw answer is kept for the reason
-- availability_note is: a form's "Autre" box writes prose into the same column, and the prose is
-- what the regisseur reads back. The pole is set null when a pole is deleted; the answer stays.
create table volunteer_choice (
  volunteer_id uuid not null references volunteer(id) on delete cascade,
  rank         int  not null check (rank >= 0),
  pole_id      uuid references pole(id) on delete set null,
  raw          text not null default '',
  level        skill_level not null default 'debutant',
  -- « Tous les pôles acceptés », since 2026-10-22: every pole honours this choice, pole_id null.
  any_pole     boolean not null default false,
  primary key (volunteer_id, rank)
);

create table volunteer_artist (
  volunteer_id uuid not null references volunteer(id) on delete cascade,
  artist_id    uuid not null references artist(id)    on delete cascade,
  primary key (volunteer_id, artist_id)
);

-- A resolved buddy request: one-way and pairwise, never a transitive group. A chain "A wants B,
-- B wants C" stays two independent rows, or the group becomes unplaceable.
create table buddy_pair (
  from_volunteer_id uuid not null references volunteer(id) on delete cascade,
  to_volunteer_id   uuid not null references volunteer(id) on delete cascade,
  -- Added by hand on a fiche, so a re-import keeps it. Since 2026-09-14.
  manual            boolean not null default false,
  -- A pair from the form the regisseur removed by hand: planned with by nothing, kept so the next
  -- re-import does not bring it back. Loaded as Plan.dismissedBuddies.
  dismissed         boolean not null default false,
  sort_order        int not null default 0,
  primary key (from_volunteer_id, to_volunteer_id)
);

create index on buddy_pair (to_volunteer_id);

-- ---------------------------------------------------------------------------
-- Assignments
-- ---------------------------------------------------------------------------

-- Deliberately free of scheduling constraints. Overlaps, over-long runs and all-debutant shifts
-- are detected by the validation engine and shown in red, never rejected by the database.
--
-- One row is one box on the grid. A shift needing 5 volunteers shows 5 boxes and holds up to 5
-- of these rows, and the lock below is per box, meaning per person: locking Marie into the 22h
-- bar shift says nothing about the four people beside her.
create table assignment (
  id           uuid primary key default gen_random_uuid(),
  volunteer_id uuid not null references volunteer(id) on delete cascade,
  shift_id     uuid not null references shift(id)     on delete cascade,
  -- Locked assignments are hard constraints for every later re-solve. This is what makes
  -- incremental re-optimisation safe: what the regisseur validated by hand never moves.
  locked       boolean not null default false,
  source       assignment_source not null default 'solver',
  sort_order   int not null default 0
);

-- AND NO unique (volunteer_id, shift_id), on purpose. The same person twice on one shift is a
-- tier 1 issue the engine raises as `doublon` and draws in red, not something the database
-- refuses: a régisseur must be able to save a plan that is temporarily wrong. A unique
-- constraint here would turn a red box into a failed autosave with nothing they can do about it.

create index on assignment (shift_id);
create index on assignment (volunteer_id);

-- A solver run's proposals are NOT stored. They are built in the browser from the plan, reviewed
-- as groups, and the accepted ones become assignments in the very next save. A table holding
-- them would hold state nothing writes and nothing reads, which the next reader would trust.
-- ---------------------------------------------------------------------------
-- The montage and the démontage: the two phases around the event.
--
-- Everything above this line models *l'exploit*, the eighteen hours the public is on site.
-- These tables model the days before and after it, and NOT ONE of the exploit's rules applies
-- to them: nothing is solved, nobody's hours are counted, and the régisseur places people by
-- hand. TIME COUNTS FROM phase.starts_at, never from the event's own start.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------

create table phase (
  id        uuid primary key default gen_random_uuid(),
  event_id  uuid not null references event(id) on delete cascade,
  phase_key text not null check (phase_key in ('montage', 'demontage')),
  -- Off until the régisseur configures it. Every plan that predates this migration is here.
  enabled   boolean not null default false,
  label     text not null default '',
  -- THE PHASE'S OWN ORIGIN. Every start_hours below counts from this moment, not from the
  -- event's. See the header.
  starts_at timestamptz not null,
  length_hours numeric(6,2) not null default 72 check (length_hours > 0),
  -- The hours of the clock nobody works, as a band repeated every day: 00h to 08h by default.
  -- A daily pattern rather than a list of windows, because adding a day to the montage must not
  -- mean typing the night in again. The band may wrap past midnight (22 to 8 is legal), and the
  -- two being equal means the phase runs around the clock.
  off_start_hour numeric(4,2) not null default 0  check (off_start_hour >= 0 and off_start_hour < 24),
  off_end_hour   numeric(4,2) not null default 8  check (off_end_hour   >= 0 and off_end_hour   < 24),
  -- Where a day is cut into a morning and an afternoon. Not a rule: it is the box a click makes.
  day_part_split_hour numeric(4,2) not null default 13
    check (day_part_split_hour >= 0 and day_part_split_hour <= 24),
  -- Whether bénévoles are on site at all, and the window the régisseur opened to them. It is
  -- also the placement a bénévole gets when they said they were coming without saying when.
  volunteers_allowed boolean not null default false,
  volunteers_from    numeric(6,2) not null default 0,
  volunteers_until   numeric(6,2) not null default 72,
  -- The orga kinds on site for the whole phase whatever their fiche says, since 2026-11-10,
  -- unless organiser.own_presence names this phase. See private.organiser_phase_edge.
  whole_roles        text[] not null default '{}',
  unique (event_id, phase_key)
);

create index phase_event_idx on phase (event_id);

-- The poles of a phase, and deliberately not `pole` rows: an experience requirement, a default
-- headcount and a lock for the solver are all meaningless here, and having the columns would
-- read as promises the phase does not keep.
create table phase_pole (
  id         uuid primary key default gen_random_uuid(),
  phase_id   uuid not null references phase(id) on delete cascade,
  key        text not null,
  name       text not null,
  colour     text,
  -- The competence keys needed here, since 2026-09-15. Signalled on a box, never refused.
  required_skills text[] not null default '{}',
  -- This pole's WhatsApp invitation link, since 2026-10-26. Null: none.
  whatsapp_link text,
  sort_order int not null default 0,
  unique (phase_id, key)
);

create index phase_pole_phase_idx on phase_pole (phase_id);

-- Something that happens at a precise moment and needs a given number of people: "déchargement
-- du camion, 14h à 16h, six personnes". It has NO POLE on purpose, since the six may come from
-- anywhere, and it is the only thing in a phase that can be short of people.
create table phase_event (
  id          uuid primary key default gen_random_uuid(),
  phase_id    uuid not null references phase(id) on delete cascade,
  key         text not null,
  label       text not null default '',
  start_hours numeric(6,2) not null,
  end_hours   numeric(6,2) not null,
  -- Zero means "as many as turn up" and is never reported short.
  headcount   int not null default 0 check (headcount >= 0),
  -- On a demontage evenement: the key of the montage evenement it was copied from. 2026-10-22.
  mirror_of   text,
  sort_order  int not null default 0,
  unique (phase_id, key),
  check (end_hours > start_hours)
);

create index phase_event_phase_idx on phase_event (phase_id);

-- One person, in one pole or in one événement, over one window: A DECISION THE RÉGISSEUR TOOK.
-- What everybody does by default is derived in the app from their own declared presence and is
-- never stored, because storing a default freezes it: changing an orga's arrival, or opening one
-- more day to the bénévoles, would otherwise leave yesterday's picture on the grid.
create table phase_assignment (
  id             uuid primary key default gen_random_uuid(),
  phase_id       uuid not null references phase(id) on delete cascade,
  key            text not null,
  -- Exactly one of the two, which is what "orga or bénévole" means at this end. Both cascade:
  -- deleting a person takes their placements with them rather than leaving a box with no name.
  volunteer_id   uuid references volunteer(id) on delete cascade,
  organiser_id   uuid references organiser(id) on delete cascade,
  -- Exactly one of the two targets: a pole of this phase, or an événement of it.
  phase_pole_id  uuid references phase_pole(id)  on delete cascade,
  phase_event_id uuid references phase_event(id) on delete cascade,
  start_hours    numeric(6,2) not null,
  end_hours      numeric(6,2) not null,
  sort_order     int not null default 0,
  unique (phase_id, key),
  check (num_nonnulls(volunteer_id, organiser_id) = 1),
  check (num_nonnulls(phase_pole_id, phase_event_id) = 1),
  check (end_hours > start_hours)
);

create index phase_assignment_phase_idx  on phase_assignment (phase_id);
create index phase_assignment_person_idx on phase_assignment (volunteer_id, organiser_id);

-- Where an orga works during a phase when nothing else has been decided for the half-day. The
-- first one is where they are drawn; the others are recorded so the régisseur knows where else
-- this person is useful. No row at all means Général.
create table organiser_phase_pole (
  organiser_id  uuid not null references organiser(id)  on delete cascade,
  phase_pole_id uuid not null references phase_pole(id) on delete cascade,
  sort_order    int not null default 0,
  primary key (organiser_id, phase_pole_id)
);

-- The windows a bénévole gave for a phase, as read from their answer and corrected by hand.
create table volunteer_phase_window (
  id           uuid primary key default gen_random_uuid(),
  volunteer_id uuid not null references volunteer(id) on delete cascade,
  phase_key    text not null check (phase_key in ('montage', 'demontage')),
  start_hours  numeric(6,2) not null,
  end_hours    numeric(6,2) not null,
  sort_order   int not null default 0,
  check (end_hours > start_hours)
);

create index volunteer_phase_window_idx on volunteer_phase_window (volunteer_id);

-- ---------------------------------------------------------------------------
-- Les repas et les tickets boisson
--
-- The caterer asks two questions and only two: how many people eat at each service, and what
-- they cannot eat. These three tables carry the rules that answer the first, and nothing else.
--
-- WHAT IS DELIBERATELY NOT HERE: the services themselves, and who eats at each of them. A
-- service is derived from the event's own days and the windows below, and who eats at one is
-- derived from the hours somebody works, every time it is read. Storing either would freeze it:
-- move a creneau, open one more montage day, change a tier, and yesterday's picture would stay
-- on the caterer's sheet with nothing saying it had stopped following the plan. It is the same
-- doctrine as phase_assignment three tables up, written down there in the same words.
--
-- What IS stored is a regisseur DISAGREEING with that derivation: meal_choice, at the bottom.
-- ---------------------------------------------------------------------------

-- The services of a day, as clock hours. Midi and soir by default.
--
-- A CLOCK RATHER THAN AN OFFSET, alone in this database, and on purpose: a meal is at 12h30
-- every day of the montage, it is not at "hour 37 of the montage". An end at or before the start
-- means the service runs past midnight, which is how a 23h to 01h night service is written down.
create table catering_service_window (
  id         uuid primary key default gen_random_uuid(),
  event_id   uuid not null references event(id) on delete cascade,
  -- Stable id, part of a ticked box's key, so renaming the label never moves a tick.
  key        text not null,
  label      text not null default '',
  from_hour  numeric(4,2) not null check (from_hour >= 0 and from_hour < 24),
  to_hour    numeric(4,2) not null check (to_hour   >= 0 and to_hour  <= 24),
  sort_order int not null default 0,
  unique (event_id, key)
);

create index catering_service_window_event_idx on catering_service_window (event_id);

-- "A partir de from_hours travaillees, meals repas." A step, and the highest one reached wins.
--
-- WHY TIERS AND NOT A FORMULA, in the regisseur's own words of 2026-09-12: "travailler 4h donne
-- droit a 1 repas, travailler 6h ou 8h donne droit a 2 repas". That is a step function with two
-- steps, and the next event will have different steps, or three of them, or one. A formula would
-- fit this year and be wrong the next, with no way for the regisseur to say so.
--
-- THE EXPLOIT ONLY. The montage and the demontage do not work this way: there, somebody on site
-- at the hour of a meal eats, which is a presence and not an entitlement.
create table catering_meal_tier (
  id         uuid primary key default gen_random_uuid(),
  event_id   uuid not null references event(id) on delete cascade,
  from_hours numeric(6,2) not null check (from_hours >= 0),
  meals      int not null check (meals >= 0),
  sort_order int not null default 0
);

create index catering_meal_tier_event_idx on catering_meal_tier (event_id);

-- ONE BOX THE REGISSEUR TICKED OR UNTICKED AGAINST WHAT THE TOOL WORKED OUT, and never the whole
-- grid of checkboxes. A row here means "this one was decided by a human", which is exactly the
-- thing that must survive a re-solve; everything else is recomputed from the plan every time.
--
-- service_key is a text key and not a foreign key, because there is no table to point at: a
-- service is a real date and a window, derived. '2027-03-20|midi' is the shape, and it is built
-- from ids rather than labels so that rewording "Midi" never moves a tick.
create table meal_choice (
  id           uuid primary key default gen_random_uuid(),
  -- Exactly one of the three, which is what "orga, benevole or artiste" means at this end. All
  -- cascade: deleting a person takes their decisions with them.
  volunteer_id     uuid references volunteer(id) on delete cascade,
  organiser_id     uuid references organiser(id) on delete cascade,
  artist_member_id uuid references artist_member(id) on delete cascade,
  service_key  text not null,
  takes        boolean not null,
  sort_order   int not null default 0,
  check (num_nonnulls(volunteer_id, organiser_id, artist_member_id) = 1)
);

create index meal_choice_person_idx on meal_choice (volunteer_id, organiser_id, artist_member_id);

-- ---------------------------------------------------------------------------
-- La billetterie: what the door hands out, since 2026-09-13.
--
-- The list of who gets in is DERIVED, every time, from the people, the acts and the catering
-- (see tools/src/ticketing.ts), and none of it is here. What is here is the configuration
-- (ticket types with the stretch of the event each opens, bracelets with the statuses each goes
-- to by default), the people the door alone knows (prestataires, other invitations), and the
-- few tickets or bracelets the regisseur picked against the default.
-- ---------------------------------------------------------------------------

create table ticket_type (
  id          uuid primary key default gen_random_uuid(),
  event_id    uuid not null references event(id) on delete cascade,
  key         text not null,
  label       text not null default '',
  start_hours numeric(6,2) not null,
  end_hours   numeric(6,2) not null,
  -- The wristband this entry is worth at the door, empty for none. Since 2026-10-22.
  bracelet    text not null default '',
  sort_order  int not null default 0,
  unique (event_id, key)
);

create index ticket_type_event_idx on ticket_type (event_id);

create table bracelet_type (
  id         uuid primary key default gen_random_uuid(),
  event_id   uuid not null references event(id) on delete cascade,
  key        text not null,
  label      text not null default '',
  sort_order int not null default 0,
  -- What the bracelet gives, shown to its holders on their personal page. Since 2026-11-17.
  description text not null default '',
  unique (event_id, key)
);

create index bracelet_type_event_idx on bracelet_type (event_id);

-- Which statuses a bracelet goes to by default. One row per status, so "backstage pour les
-- artistes ET leurs invites" is two rows and not a list in a text column.
create table bracelet_default (
  bracelet_id uuid not null references bracelet_type(id) on delete cascade,
  -- A computed status or a guest type's key: free since 2026-10-22.
  status      text not null,
  sort_order  int not null default 0,
  primary key (bracelet_id, status)
);

-- Somebody the tool knows only through the billetterie. No form, no creneau, no act: what they
-- are handed is typed by hand, since no rule of the event applies to them.
create table extra_person (
  id            uuid primary key default gen_random_uuid(),
  event_id      uuid not null references event(id) on delete cascade,
  key           text not null,
  first_name    text not null default '',
  last_name     text not null default '',
  -- The key of one of event.guest_types since 2026-10-22; 'prestataire' or 'autre' before.
  status        text not null default 'autre',
  phone         text not null default '',
  drink_tickets int not null default 0 check (drink_tickets >= 0),
  meal_tickets  int not null default 0 check (meal_tickets >= 0),
  -- As artist_member. NOT status, which says prestataire or autre. Since 2026-10-22.
  email         text not null default '',
  application_status text not null default 'candidature'
    check (application_status in ('candidature', 'valide', 'annule')),
  sort_order    int not null default 0,
  -- An invité who eats at the catering, since 2026-11-17: diet, allergies, and the services ticked
  -- by hand (MealService keys). Null: they do not eat there.
  diet          text not null default '',
  allergies     text not null default '',
  meal_service_keys text[],
  unique (event_id, key)
);

create index extra_person_event_idx on extra_person (event_id);

-- What the regisseur decided about one person on the billetterie, beyond the defaults: a
-- ticket or a bracelet, a drink figure, a remark for the door. The person is named by kind and
-- key rather than by a foreign key, because five tables can hold them and a row naming somebody
-- the plan no longer holds is simply ignored on read. A row with nothing in it is never
-- written: that is the default, and the default follows Reglages.
create table ticketing_choice (
  id             uuid primary key default gen_random_uuid(),
  event_id       uuid not null references event(id) on delete cascade,
  person_kind    text not null check (person_kind in ('benevole', 'orga', 'artiste', 'invite', 'extra')),
  person_key     text not null,
  ticket_type_id uuid references ticket_type(id) on delete set null,
  -- Read only for a choice written before 2026-10-22, when a person held one bracelet.
  bracelet_id    uuid references bracelet_type(id) on delete set null,
  -- The bracelets chosen by hand, by key, the whole list; null is the defaults. 2026-10-22.
  bracelet_keys  text[],
  drink_tickets  int check (drink_tickets is null or drink_tickets >= 0),
  note           text not null default '',
  sort_order     int not null default 0,
  unique (event_id, person_kind, person_key)
);

create index ticketing_choice_event_idx on ticketing_choice (event_id);

-- ---------------------------------------------------------------------------
-- The past versions of a plan
--
-- THE ONE TABLE THAT IS NOT PART OF THE PLAN, and the deliberate exception to the rule two
-- paragraphs down: every other column here is either part of the Plan or derived at read time,
-- because a full-replace save wipes anything else. plan_version is not part of a plan, it is
-- about plans, and write_plan_body never touches it. That is exactly why it survives the save
-- it exists to protect against.
--
-- A save deletes the event's whole contents and rewrites them. Ctrl+Z covers the mistake noticed
-- in the same breath, in one browser; it covers nothing about yesterday, another tab, or the
-- other organiser. save_plan archives the outgoing body here first, so going back is a restore.
-- ---------------------------------------------------------------------------

create table plan_version (
  id          uuid primary key default gen_random_uuid(),
  event_id    uuid not null references event(id) on delete cascade,
  -- The version this body WAS, not the version that replaced it.
  version     int  not null,
  -- When that version was written, by whoever wrote it.
  saved_at    timestamptz not null,
  -- When it was moved here, which is when the save that replaced it happened.
  archived_at timestamptz not null default now(),
  -- The label of the edit that produced this body, carried through event.last_label, or the name
  -- the regisseur typed when they pinned it.
  label       text,
  -- Named by the regisseur, and therefore exempt from every automatic retention rule. The only
  -- ways out are delete_plan_version, which is a deliberate press, and deleting the plan.
  pinned      boolean not null default false,
  -- The whole plan document, exactly as load_plan builds it, which is exactly what
  -- write_plan_body consumes. That round trip is the proven one, so a restore is a load.
  body        jsonb not null,
  -- The format this body was written with. A restore feeds it back into write_plan_body, which
  -- makes it a writer like any other, so it has to be able to say how old it is.
  format      int not null default 1,
  unique (event_id, version)
);

create index plan_version_event_idx on plan_version (event_id, version desc);

-- ---------------------------------------------------------------------------
-- The journal
--
-- The person running this on the night is not the developer. When something goes wrong they will
-- say so afterwards, in a sentence, from memory, and by then the browser that saw it is closed.
-- What is needed is not a stack trace at the moment of the crash, it is the twenty things that
-- happened before it, in order, readable months later by somebody who was not there.
--
-- WHAT IS NOT IN IT, and this is a rule rather than an oversight: no phone number, no address, no
-- mail address of a volunteer. A line names people the way the interface already does
-- ("deplacement de Marie Perrin"), because that is what makes it readable, and stops there. Every
-- organiser who can read this table can already read the whole planning, so nothing here widens
-- what anybody can see. Contact details would be the exception, and they are excluded.
--
-- This is the second table that is not part of the Plan, and it survives a full-replace save for
-- the same reason plan_version does: write_plan_body never touches it.
-- ---------------------------------------------------------------------------

create table app_log (
  id          bigint generated always as identity primary key,
  -- Nullable: the picker, the login and any failure before a plan is open have no event yet, and
  -- those are exactly the moments worth keeping.
  event_id    uuid references event(id) on delete cascade,
  -- When the browser recorded it. The one to read, and the one to distrust: it is a clock on
  -- somebody else's machine.
  at          timestamptz not null,
  -- When the row reached Postgres. Batched, so it lags by a few seconds, and it is what settles
  -- an argument when a browser's clock is wrong.
  received_at timestamptz not null default now(),
  level       text not null check (level in ('info', 'warn', 'error')),
  -- A coarse family, for filtering: edition, enregistrement, import, solveur, ecran, session.
  kind        text not null,
  -- The sentence, in French, usually the same one the interface said at the time.
  message     text not null,
  -- Anything structured worth keeping: counts, a version number, an error name. Small on purpose;
  -- the browser truncates it before sending.
  detail      jsonb,
  -- Who, as their own browser knows them. See created_by for the version nobody can type.
  actor       text,
  -- Who, as Postgres knows them. The one that cannot be forged, and the reason actor is allowed
  -- to be a convenience.
  created_by  uuid default auth.uid(),
  -- One value per browser tab, so two organisers working at once can be told apart in a listing
  -- that interleaves them.
  session     text not null
);

create index app_log_event_idx on app_log (event_id, id desc);
create index app_log_at_idx on app_log (received_at);

-- ---------------------------------------------------------------------------
-- Two administrative tables. Neither belongs to a plan; both are about the tool itself.
-- ---------------------------------------------------------------------------

-- What has been applied, and IN WHICH ORDER. Alphabetical filenames were never going to hold:
-- two migrations written the same day sort by their subject, which has nothing to do with the
-- order they must run in. The sequence column is the order; the filename is for humans.
create table schema_migration (
  sequence   int primary key,
  filename   text not null unique,
  applied_at timestamptz not null default now(),
  note       text
);

insert into schema_migration (sequence, filename, note)
values (1, 'db/schema.sql', 'Schéma complet, installation neuve');

-- Named numbers the tool reads at runtime. One entry so far.
--
-- min_plan_format is THE GUARD AGAINST A STALE BROWSER TAB, and it is the most important number
-- in this file. A save rewrites the plan whole from the JSON the browser sends, and the browser
-- rebuilds that JSON field by field from what its own build knows (normalise.ts, deliberately).
-- So a tab left open across a deploy silently strips every field it has never heard of and
-- writes the result over everybody's: add a column, deploy, and yesterday's tab wipes it for a
-- hundred and twenty people without a word. Every writer states its format; anything older than
-- this number is refused and told to reload.
--
-- INCREMENT IT IN THE SAME MIGRATION AS ANY FIELD ADDED TO THE PLAN.
create table app_setting (
  name   text primary key,
  number int not null,
  note   text
);

insert into app_setting (name, number, note)
values ('min_plan_format', 54,
        'Le format de document que le navigateur doit déclarer pour avoir le droit d''écrire.');

-- ---------------------------------------------------------------------------
-- Row level security: deny everything to anonymous clients.
-- The anon key is public by construction, so no table is ever readable directly.
-- ---------------------------------------------------------------------------

alter table event            enable row level security;
alter table event_slot       enable row level security;
alter table pole             enable row level security;
alter table organiser        enable row level security;
alter table organiser_shift  enable row level security;
alter table leader_role      enable row level security;
alter table shift            enable row level security;
alter table artist           enable row level security;
alter table artist_member    enable row level security;
alter table artist_car_trip  enable row level security;
alter table artist_guest     enable row level security;
alter table ticket_type      enable row level security;
alter table bracelet_type    enable row level security;
alter table bracelet_default enable row level security;
alter table extra_person     enable row level security;
alter table ticketing_choice enable row level security;
alter table volunteer        enable row level security;
alter table volunteer_refused_pole enable row level security;
alter table volunteer_refused_slot enable row level security;
alter table volunteer_choice enable row level security;
alter table volunteer_phase_window enable row level security;
alter table phase            enable row level security;
alter table phase_pole       enable row level security;
alter table phase_event      enable row level security;
alter table phase_assignment enable row level security;
alter table organiser_phase_pole   enable row level security;
alter table catering_service_window enable row level security;
alter table catering_meal_tier      enable row level security;
alter table meal_choice             enable row level security;
alter table volunteer_artist enable row level security;
alter table buddy_pair       enable row level security;
alter table assignment       enable row level security;
alter table plan_version     enable row level security;
alter table app_log          enable row level security;
alter table schema_migration enable row level security;
alter table app_setting      enable row level security;

-- Organisers are authenticated users and get full access. Anonymous clients get no policy at
-- all, which under RLS means no row is ever returned.
do $policies$
declare t text;
begin
  foreach t in array array['event', 'event_slot', 'pole', 'organiser', 'leader_role', 'shift',
                           'artist', 'artist_member', 'artist_car_trip', 'artist_guest',
                           'ticket_type', 'bracelet_type', 'bracelet_default', 'extra_person',
                           'ticketing_choice',
                           'volunteer', 'volunteer_refused_pole',
                           'volunteer_refused_slot', 'volunteer_artist', 'volunteer_phase_window',
                           'volunteer_choice',
                           'buddy_pair', 'assignment', 'plan_version', 'app_log',
                           'phase', 'phase_pole', 'phase_event', 'phase_assignment',
                           'organiser_phase_pole', 'organiser_shift',
                           'catering_service_window', 'catering_meal_tier', 'meal_choice']
  loop
    execute format(
      'create policy %I_organiser on %I for all to authenticated using (true) with check (true)',
      t || '_organiser', t);
  end loop;
end
$policies$;

-- The two administrative tables are readable by an organiser, so a support question can be
-- answered from inside the tool, and written by nobody's browser: they are changed by whoever is
-- pasting SQL into the editor, and by nothing else.
create policy schema_migration_organiser on schema_migration for select to authenticated using (true);
create policy app_setting_organiser      on app_setting      for select to authenticated using (true);

-- ---------------------------------------------------------------------------
-- The plan, loaded and saved whole.
--
-- The front end never touches these tables directly. It calls list_plans, load_plan, save_plan
-- and create_plan, which are the SQL side of the `PlanStore` interface, and they are SECURITY
-- INVOKER on purpose: row level security still governs every row they touch, so a caller who is
-- not an authenticated organiser gets nothing out of them.
--
-- A plan is written whole, not diffed. save_plan deletes the event's contents and re-inserts
-- them from the JSON, inside one transaction. With a few thousand rows that is milliseconds, and
-- it buys the one property a diff cannot: what is in the database after a save is exactly the
-- plan that was saved, with no room for a stale row to survive a rule the diff forgot.
-- ---------------------------------------------------------------------------

-- ISO 8601 in UTC, which is what `new Date(...)` on the other side expects.
create or replace function public.as_iso(p_ts timestamptz)
returns text
language sql
immutable
as $fn$
  select to_char(p_ts at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
$fn$;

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
             'staffHeadcount', s.staff_headcount,
             'label',     s.label) order by s.sort_order, s.key), '[]'::jsonb) as j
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
             'ownPresence',    to_jsonb(l.own_presence),
             'skills',         to_jsonb(l.skills),
             'emergencyContact', l.emergency_contact,
             'healthNote',     l.health_note,
             'sideActivityKeys', to_jsonb(l.side_activity_keys),
             'applicationStatus', l.application_status,
             'role',           l.role,
             'asVolunteer',    l.as_volunteer,
             'extraAnswers',   l.extra_answers,
             'clothingAnswer', l.clothing_answer,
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
             -- Absent rather than false, since 2026-11-17: the plan's own reading (normalise.ts).
             || case when l.regie_generale then jsonb_build_object('regieGenerale', true) else '{}'::jsonb end
             -- Absent rather than null when unset: the kept bénévole fiche's choices then speak.
             || case when l.exploit_choices is null then '{}'::jsonb
                     else jsonb_build_object('exploitChoices', l.exploit_choices) end
             -- Spread as the plan's own fields, since 2026-11-19: only the keys set by hand, named.
             || (select coalesce(jsonb_object_agg(k, l.staff_preferences->k), '{}'::jsonb)
                 from unnest(array['preferredSlotId', 'refusedSlotIds', 'avoidedSlotIds', 'energy', 'rhythmRules']) as sp(k)
                 where l.staff_preferences ? k)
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
             'clothingAnswer',  v.clothing_answer,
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
             'wholeRoles',        to_jsonb(ph.whole_roles),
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
        'prestataireMeals',  e.prestataire_meals,
        'prestataireDrinks', e.prestataire_drinks,
        'artistDrinks',      e.artist_drinks,
        'artistDrinksCumulative', e.artist_drinks_cumulative,
        'benefits', e.benefit_rules,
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
                 'description', b.description,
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
                 'applicationStatus', x.application_status,
                 'diet',         x.diet,
                 'allergies',    x.allergies,
                 'mealServiceKeys', to_jsonb(x.meal_service_keys))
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
      'clothing', e.clothing,
      'orgaBuddies', e.orga_buddies,
      'buddyRefusals', e.buddy_refusals,
      'nameDecisions', e.name_decisions,
      'dismissedBuddies', dismissed_buddies.j)
      -- Concatenated rather than listed: the object above holds 49 pairs, 98 arguments, and a
      -- function takes 100 at most.
      || jsonb_build_object('lotoMode', e.loto_mode))
  from event e, slots, preference_slots, poles, shifts, artists, organisers, leader_roles, volunteers, buddies,
       dismissed_buddies, assignments, reserve, organiser_shifts, catering, ticketing, travel
  where e.id = p_event_id;
$fn$;

-- The write half, and the one thing here that must never be reachable from the browser: it
-- replaces an event's whole contents with no version check at all. Supabase exposes `public` as
-- an API and nothing else, so it lives in `private`, where a mistyped RPC name cannot find it.
-- create_plan and save_plan wrap it, and save_plan owns the version check.
create schema if not exists private;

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
    -- Absent from anything written before PLAN_FORMAT 54: off, as for a new event.
    loto_mode             = coalesce((p_plan->>'lotoMode')::boolean, false),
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
                         role, as_volunteer, nickname, exploit_choices, staff_preferences, extra_answers, clothing_answer, display_name, own_presence, regie_generale, sort_order)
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
         -- The keys present, a null kept: « none » set by hand over the kept bénévole fiche's.
         coalesce((select jsonb_object_agg(k, x->k)
                   from unnest(array['preferredSlotId', 'refusedSlotIds', 'avoidedSlotIds', 'energy', 'rhythmRules']) as sp(k)
                   where x ? k), '{}'::jsonb),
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

-- Archiving the version about to be overwritten, and the two rules that keep the history from
-- swallowing the project.
--
-- The autosave writes about 1.2 s after the last edit, so an afternoon of dragging boxes is
-- hundreds of saves, and a plan is about 100 KB of JSON. Kept naively that is gigabytes of
-- near-identical documents, for a history nobody can read.
--
-- Two rules, and both are about what a regisseur would actually reach for:
--
--   keep_every: a routine save whose predecessor was archived less than this ago archives
--   nothing. Note which body that keeps: the OLDER one. A restore point thirty seconds back is
--   worth nothing, since Ctrl+Z already goes there; ten minutes back is worth the row.
--
--   keep_max: only the newest this many versions of an event are kept.
--
-- p_force is what a restore passes. Restoring is punctual and it overwrites the live plan, so
-- the state it overwrites is archived whatever the clock says.
create or replace function private.archive_plan_version(
  p_event_id uuid,
  p_force    boolean default false,
  p_label    text    default null,
  p_pinned   boolean default false)
returns void
language plpgsql
set search_path = public, private
as $fn$
declare
  keep_every constant interval := interval '10 minutes';
  keep_max   constant int      := 50;
  keep_days  constant interval := interval '60 days';
  v_version  int;
  v_saved    timestamptz;
  v_label    text;
  v_format   int;
  v_last     timestamptz;
begin
  select version, updated_at, last_label, plan_format
    into v_version, v_saved, v_label, v_format
  from event where id = p_event_id;
  if not found then
    return;
  end if;

  if not p_force then
    select max(archived_at) into v_last from plan_version where event_id = p_event_id;
    if v_last is not null and v_last > now() - keep_every then
      return;
    end if;
  end if;

  -- p_label and p_pinned are what a named checkpoint passes. `on conflict` is an update there
  -- and not a no-op: pressing the button on a version already in the history is a request to
  -- NAME that version, and answering it with silence would look like a button that does nothing.
  insert into plan_version (event_id, version, saved_at, label, body, pinned, format)
  select p_event_id, v_version, coalesce(v_saved, now()),
         coalesce(p_label, v_label), load_plan(p_event_id)->'plan', p_pinned, v_format
  on conflict (event_id, version) do update
    set label = excluded.label, pinned = true, archived_at = now()
    where p_pinned;

  -- Too many, oldest first. Pinned rows are neither deleted nor counted: fifty automatic
  -- versions stay fifty automatic versions however many checkpoints sit among them.
  delete from plan_version old
  where old.event_id = p_event_id
    and not old.pinned
    and old.id not in (
      select keep.id from plan_version keep
      where keep.event_id = p_event_id and not keep.pinned
      order by keep.version desc
      limit keep_max
    );

  -- Too old. Same exemption, same reason: what is worth keeping in March is what somebody said
  -- was worth keeping, not what happened to be the fiftieth most recent thing.
  delete from plan_version old
  where old.event_id = p_event_id
    and not old.pinned
    and old.archived_at < now() - keep_days;
end;
$fn$;

-- Returns {ok: true, version, savedAt} or, when the plan moved on underneath, the refusal plus
-- the envelope load_plan builds: {ok: false, version, savedAt, plan}. That is the shape of
-- `SaveResult` in app/src/persistence/types.ts, conflict branch included.
--
-- p_label is what the regisseur just did, in French, and it is stored against the version this
-- save creates rather than against the one it replaces. It is only ever read back by the
-- history screen.
create or replace function public.save_plan(
  p_event_id uuid, p_base_version int, p_plan jsonb, p_label text default null,
  p_format int default 0)
returns jsonb
language plpgsql
as $fn$
declare
  v_version int;
  v_saved   timestamptz;
  v_min     int;
begin
  -- BEFORE THE LOCK AND BEFORE THE VERSION CHECK. An outdated writer is not in a conflict with
  -- anybody, it is holding a document that no longer describes this plan, and the only useful
  -- answer is "reload". Default 0 means a caller that says nothing is treated as outdated, which
  -- is exactly what an old build is.
  select number into v_min from app_setting where name = 'min_plan_format';
  if coalesce(p_format, 0) < coalesce(v_min, 1) then
    return jsonb_build_object('ok', false, 'reason', 'format', 'required', coalesce(v_min, 1));
  end if;

  -- The row lock is the serialisation point: two organisers saving at the same instant queue
  -- here, and the second one reads the first one's version rather than racing past it.
  select version, updated_at into v_version, v_saved
  from event where id = p_event_id for update;

  if not found then
    raise exception 'save_plan: unknown event %', p_event_id;
  end if;

  if v_version <> p_base_version then
    -- The refusal, plus the envelope load_plan already builds. Same transaction and same row
    -- lock, so the version it reports is exactly the one that refused this write.
    return jsonb_build_object('ok', false, 'reason', 'conflit') || load_plan(p_event_id);
  end if;

  -- Before the overwrite, inside the same transaction and under the same lock. A save that
  -- fails takes its archive row down with it, so the history can never hold a version the
  -- database never had.
  perform private.archive_plan_version(p_event_id);

  perform private.write_plan_body(p_event_id, p_plan);

  update event
  set version = version + 1, updated_at = now(), last_label = p_label, plan_format = p_format
  where id = p_event_id
  returning version, updated_at into v_version, v_saved;

  return jsonb_build_object('ok', true, 'version', v_version, 'savedAt', as_iso(v_saved));
end;
$fn$;

create or replace function public.create_plan(p_plan jsonb, p_format int default 0)
returns jsonb
language plpgsql
as $fn$
declare
  v_id    uuid;
  v_saved timestamptz := now();
  v_min   int;
begin
  select number into v_min from app_setting where name = 'min_plan_format';
  if coalesce(p_format, 0) < coalesce(v_min, 1) then
    raise exception 'create_plan: format de document périmé (% < %), rechargez la page',
      coalesce(p_format, 0), coalesce(v_min, 1);
  end if;

  -- The label the history screen shows against version 1, which is the only version nothing
  -- else can describe: no edit produced it.
  insert into event (name, starts_at, version, updated_at, last_label, plan_format)
  values (coalesce(p_plan->>'name', 'Sans nom'), (p_plan->>'startISO')::timestamptz, 1, v_saved,
          'Création du planning', p_format)
  returning id into v_id;

  perform private.write_plan_body(v_id, p_plan);

  return jsonb_build_object('id', v_id, 'version', 1, 'savedAt', as_iso(v_saved));
end;
$fn$;

-- What the plan picker lists. Counts, not sentences: the French belongs in the front end.
create or replace function public.list_plans()
returns table (
  id uuid, name text, version int, saved_at text, volunteer_count int, shift_count int
)
language sql
stable
as $fn$
  select e.id, e.name, e.version, as_iso(e.updated_at),
         (select count(*)::int from volunteer v where v.event_id = e.id),
         (select count(*)::int from shift s join pole p on p.id = s.pole_id
          where p.event_id = e.id)
  from event e
  order by e.updated_at desc nulls last, e.name;
$fn$;

-- ---------------------------------------------------------------------------
-- The history: reading it, going back, and deleting a plan outright
-- ---------------------------------------------------------------------------

-- Counts rather than sentences, as in list_plans: the French belongs in the front end. They are
-- read from the archived document itself and not from the tables, because the tables hold the
-- current version and the whole point here is to describe a version that is no longer there.
create or replace function public.list_plan_versions(p_event_id uuid)
returns table (
  version int, saved_at text, archived_at text, label text, pinned boolean,
  volunteer_count int, shift_count int, assignment_count int
)
language sql
stable
as $fn$
  select pv.version,
         as_iso(pv.saved_at),
         as_iso(pv.archived_at),
         pv.label,
         pv.pinned,
         jsonb_array_length(coalesce(pv.body->'volunteers',  '[]'::jsonb)),
         jsonb_array_length(coalesce(pv.body->'shifts',      '[]'::jsonb)),
         jsonb_array_length(coalesce(pv.body->'assignments', '[]'::jsonb))
  from plan_version pv
  where pv.event_id = p_event_id
  order by pv.version desc;
$fn$;

-- A restore is a save, not a rewind. It writes the old body as a NEW version, so the state it
-- replaces is archived on the way past and a restore of a restore walks back out again. Nothing
-- here ever destroys a version except the two retention rules in archive_plan_version.
--
-- It takes p_base_version for the same reason save_plan does: the regisseur is looking at a list
-- read at some earlier point, and the other organiser may have saved since.
create or replace function public.restore_plan_version(
  p_event_id uuid, p_version int, p_base_version int)
returns jsonb
language plpgsql
as $fn$
declare
  v_version int;
  v_body    jsonb;
  v_label   text;
  v_format  int;
  v_min     int;
begin
  select version into v_version from event where id = p_event_id for update;

  if not found then
    raise exception 'restore_plan_version: unknown event %', p_event_id;
  end if;

  if v_version <> p_base_version then
    return jsonb_build_object('ok', false) || load_plan(p_event_id);
  end if;

  select body, label, format into v_body, v_label, v_format
  from plan_version where event_id = p_event_id and version = p_version;

  if v_body is null then
    raise exception 'restore_plan_version: version % introuvable', p_version;
  end if;

  -- A restore feeds an archived body back into write_plan_body, so the body's own format is what
  -- matters here and not the caller's. One older than the tool now requires is refused loudly:
  -- reviving it needs a data migration, which is a decision rather than a click.
  select number into v_min from app_setting where name = 'min_plan_format';
  if coalesce(v_format, 1) < coalesce(v_min, 1) then
    raise exception
      'restore_plan_version: la version % date d''un format de document plus ancien (% < %). '
      'Elle ne peut pas être restaurée telle quelle.',
      p_version, coalesce(v_format, 1), coalesce(v_min, 1);
  end if;

  perform private.archive_plan_version(p_event_id, true);
  perform private.write_plan_body(p_event_id, v_body);

  update event
  set version = version + 1,
      updated_at = now(),
      plan_format = coalesce(v_format, 1),
      last_label = 'Retour à la version ' || p_version
                   || coalesce(' (' || nullif(v_label, '') || ')', '')
  where id = p_event_id;

  -- The whole new state, so the caller replaces its working copy with what the database now
  -- holds rather than guessing at it.
  return jsonb_build_object('ok', true) || load_plan(p_event_id);
end;
$fn$;

-- What the "enregistrer cette version" button does. It keeps the version the database currently
-- holds, under the name the regisseur typed, and changes nothing about the plan: no new version,
-- no bump, nothing to overwrite.
--
-- It still takes p_base_version, and this is not the optimistic lock doing its usual job, since
-- there is nothing here to overwrite. It is that naming a version is a statement about the plan
-- you are looking at, and if somebody else has saved since, the version you would be naming is
-- theirs. Refusing is the honest answer, and no work is at risk either way.
create or replace function public.create_plan_checkpoint(
  p_event_id uuid, p_name text, p_base_version int)
returns jsonb
language plpgsql
as $fn$
declare
  v_version int;
begin
  if btrim(coalesce(p_name, '')) = '' then
    raise exception 'create_plan_checkpoint: un point de sauvegarde doit porter un nom';
  end if;

  select version into v_version from event where id = p_event_id for update;

  if not found then
    raise exception 'create_plan_checkpoint: unknown event %', p_event_id;
  end if;

  if v_version <> p_base_version then
    return jsonb_build_object('ok', false, 'version', v_version);
  end if;

  perform private.archive_plan_version(p_event_id, true, btrim(p_name), true);

  return jsonb_build_object('ok', true, 'version', v_version);
end;
$fn$;

-- Forgetting one kept version, and only ever on a deliberate press.
--
-- It exists because pinning is otherwise a one-way door: a checkpoint named by mistake, or one
-- that has served its purpose, would sit there for the life of the plan with no way to remove it
-- short of deleting everything. Automatic versions are removable here too, which costs nothing:
-- a rule would have taken them eventually anyway.
create or replace function public.delete_plan_version(p_event_id uuid, p_version int)
returns jsonb
language plpgsql
as $fn$
declare
  v_deleted int;
begin
  delete from plan_version where event_id = p_event_id and version = p_version;
  get diagnostics v_deleted = row_count;

  if v_deleted = 0 then
    raise exception 'delete_plan_version: version % introuvable', p_version;
  end if;

  return jsonb_build_object('ok', true);
end;
$fn$;

-- The name is the confirmation, and it is checked HERE rather than in a modal, because a modal
-- is one stray Entree away from gone and this cascades to every volunteer, shift and assignment
-- of the event. Case and surrounding spaces are forgiven; nothing else is.
create or replace function public.delete_plan(p_event_id uuid, p_confirm_name text)
returns jsonb
language plpgsql
as $fn$
declare
  v_name text;
begin
  select name into v_name from event where id = p_event_id for update;

  if not found then
    raise exception 'delete_plan: unknown event %', p_event_id;
  end if;

  if lower(btrim(coalesce(p_confirm_name, ''))) <> lower(btrim(v_name)) then
    raise exception 'delete_plan: le nom saisi ne correspond pas au planning';
  end if;

  -- plan_version, event_slot, pole, artist and volunteer all cascade from here, and shift,
  -- leader_role, assignment, buddy_pair and the two join tables cascade from those.
  delete from event where id = p_event_id;

  return jsonb_build_object('ok', true);
end;
$fn$;

-- ---------------------------------------------------------------------------
-- The journal: writing it in batches, and reading it back
-- ---------------------------------------------------------------------------

-- One call per batch, never one per line: an afternoon of dragging boxes is hundreds of entries
-- and a round trip each would be a tax on the very thing being measured. The browser buffers for
-- a few seconds and sends an array.
--
-- The two limits are the same shape as the ones on plan_version, and for the same reason: a log
-- nobody bounds is a log that eventually costs more than the thing it describes. The newest 5000
-- entries per plan, and nothing older than 90 days whatever the count. Pruning only ever touches
-- the partition just written to, so it costs an index lookup rather than a scan.
create or replace function public.write_log(p_event_id uuid, p_entries jsonb)
returns int
language plpgsql
as $fn$
declare
  keep_rows constant int      := 5000;
  keep_days constant interval := interval '90 days';
  v_written int;
begin
  insert into app_log (event_id, at, level, kind, message, detail, actor, session)
  select p_event_id,
         coalesce((x->>'at')::timestamptz, now()),
         coalesce(nullif(x->>'level', ''), 'info'),
         coalesce(nullif(x->>'kind', ''), 'divers'),
         coalesce(nullif(x->>'message', ''), '(sans message)'),
         x->'detail',
         nullif(x->>'actor', ''),
         coalesce(nullif(x->>'session', ''), 'inconnue')
  from jsonb_array_elements(coalesce(p_entries, '[]'::jsonb)) as t(x);

  get diagnostics v_written = row_count;

  delete from app_log old
  where old.event_id is not distinct from p_event_id
    and old.id < (
      select min(newest.id)
      from (
        select l.id from app_log l
        where l.event_id is not distinct from p_event_id
        order by l.id desc
        limit keep_rows
      ) newest
    );

  delete from app_log old
  where old.event_id is not distinct from p_event_id
    and old.received_at < now() - keep_days;

  return v_written;
end;
$fn$;

-- Newest first, because the question is always "what just happened". p_before pages backwards
-- through the ids, which are the only ordering that cannot be argued with: two entries recorded
-- in the same millisecond on a clock that may itself be wrong still arrive in order here.
create or replace function public.read_log(
  p_event_id uuid, p_limit int default 200, p_before bigint default null)
returns table (
  id bigint, at text, received_at text, level text, kind text,
  message text, detail jsonb, actor text, session text
)
language sql
stable
as $fn$
  select l.id, as_iso(l.at), as_iso(l.received_at), l.level, l.kind,
         l.message, l.detail, l.actor, l.session
  from app_log l
  where l.event_id is not distinct from p_event_id
    and (p_before is null or l.id < p_before)
  order by l.id desc
  limit least(coalesce(p_limit, 200), 2000);
$fn$;

-- FROM PUBLIC IS NOT ENOUGH, AND THIS WAS FOUND THE HARD WAY. Supabase grants EXECUTE on every
-- new function in the public schema to anon, authenticated and service_role through default
-- privileges, and PUBLIC and anon are different grantees, so revoking from one leaves the other
-- in place. Verified against the live project with the anonymous key. Without the
-- explicit revoke below, list_plans, load_plan and save_plan answered the anonymous key. Row
-- level security still returned nothing and an anonymous save could write nothing, but an entry
-- point that should not exist is not made safe by happening to be empty.
revoke all on function public.load_plan(uuid)                     from public, anon;
revoke all on function private.write_plan_body(uuid, jsonb)       from public, anon;
revoke all on function private.archive_plan_version(uuid, boolean, text, boolean) from public, anon;
revoke all on function public.save_plan(uuid, int, jsonb, text, int) from public, anon;
revoke all on function public.create_plan(jsonb, int)             from public, anon;
revoke all on function public.list_plans()                        from public, anon;
revoke all on function public.list_plan_versions(uuid)            from public, anon;
revoke all on function public.restore_plan_version(uuid, int, int) from public, anon;
revoke all on function public.delete_plan(uuid, text)             from public, anon;
revoke all on function public.create_plan_checkpoint(uuid, text, int) from public, anon;
revoke all on function public.delete_plan_version(uuid, int)      from public, anon;
revoke all on function public.write_log(uuid, jsonb)              from public, anon;
revoke all on function public.read_log(uuid, int, bigint)         from public, anon;

grant usage   on schema private                                   to authenticated;
grant execute on function public.load_plan(uuid)                  to authenticated;
grant execute on function private.write_plan_body(uuid, jsonb)    to authenticated;
grant execute on function private.archive_plan_version(uuid, boolean, text, boolean) to authenticated;
grant execute on function public.save_plan(uuid, int, jsonb, text, int) to authenticated;
grant execute on function public.create_plan(jsonb, int)          to authenticated;
grant execute on function public.list_plans()                     to authenticated;
grant execute on function public.list_plan_versions(uuid)         to authenticated;
grant execute on function public.restore_plan_version(uuid, int, int) to authenticated;
grant execute on function public.delete_plan(uuid, text)          to authenticated;
grant execute on function public.create_plan_checkpoint(uuid, text, int) to authenticated;
grant execute on function public.delete_plan_version(uuid, int)   to authenticated;
grant execute on function public.write_log(uuid, jsonb)           to authenticated;
grant execute on function public.read_log(uuid, int, bigint)      to authenticated;

-- ---------------------------------------------------------------------------
-- Les mails de validation, since 2026-10-22 (migration 35)
--
-- One row per mail the tool tried to send: to whom, what, and whether the mail server took it.
-- NOT IN THE PLAN DOCUMENT, on purpose: it is written by the server function that sends
-- (supabase/functions/send-mail), at the moment it sends, and a whole-plan save from a tab opened
-- before that moment must not be able to erase it. So the person is named by kind and key, as in
-- ticketing_choice, and a row naming somebody the plan no longer holds is simply never shown.
--
-- Append only: an organiser may read and add, nobody's browser may change or remove a row. A
-- failure the function could not record (it was unreachable) is added by the browser itself.
-- ---------------------------------------------------------------------------

create table mail_log (
  id          bigint generated always as identity primary key,
  event_id    uuid not null references event(id) on delete cascade,
  person_kind text not null check (person_kind in ('benevole', 'orga', 'artiste', 'extra', 'public')),
  person_key  text not null,
  recipient   text not null,
  subject     text not null,
  body        text not null,
  -- 'envoye' when the mail server accepted the message, 'echec' otherwise, with what it said.
  -- Accepted is not delivered: a mailbox that bounces later is not known here.
  outcome     text not null check (outcome in ('envoye', 'echec')),
  error       text not null default '',
  -- Sent by validating somebody, or sent again by hand from their fiche; since 2026-10-22
  -- (migration 36) also a step of the follow-up ('etape'), a reminder of one ('relance'), or a
  -- test sent to the regisseur's own address in the person's place ('test': counts for nobody).
  reason      text not null default 'validation'
    constraint mail_log_reason_check check (reason in ('validation', 'renvoi', 'etape', 'relance', 'test', 'annulation', 'libre')),
  -- The follow-up step this mail is (event.application_steps key), '' for a validation mail.
  step_key    text not null default '',
  -- The {planning} lines the mail carried, '' when it carried none: what « planning modifie
  -- depuis l'envoi » is measured against (tools/src/followup.ts).
  planning    text not null default '',
  sent_at     timestamptz not null default now(),
  sent_by     uuid default auth.uid()
);

create index mail_log_person_idx on mail_log (event_id, person_kind, person_key, id desc);

alter table mail_log enable row level security;

create policy mail_log_organiser_select on mail_log for select to authenticated using (true);
create policy mail_log_organiser_insert on mail_log for insert to authenticated with check (true);

-- ---------------------------------------------------------------------------
-- THE EVENT'S OWN SENDING ADDRESS, since 2026-11-02 (migration 59): an SMTP account per event, so
-- an outside organisation, or « lototekno@ » rather than « planning@ », sends from its own box.
-- No row: send-mail uses its secrets (SMTP_HOST...) as before.
--
-- THE PASSWORD IS NEVER HERE IN CLEAR. send-mail encrypts it (AES-GCM, a key derived from the
-- function's own SUPABASE_SERVICE_ROLE_KEY, which no browser holds) and writes the ciphertext and
-- its IV as the régisseur; reading them is harmless without the key. The browser is only told
-- whether one is set. NOT IN THE PLAN DOCUMENT: a whole-plan save never touches it.
-- ---------------------------------------------------------------------------
create table mail_account (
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

create policy mail_account_organiser_all on mail_account for all to authenticated using (true) with check (true);

-- ---------------------------------------------------------------------------
-- Les reponses au suivi, since 2026-10-22 (migration 36)
--
-- A step of the follow-up may ask a question (event.application_steps[].mail.reply): « tu
-- confirmes tes 8 h ? », « je confirme mes horaires ». The benevole answers from their personal
-- page, the link of the mail (/?code=...), through answer_step below; the regie may note an answer
-- given on the phone, from the fiche. One row per answer, the latest one stands.
--
-- NOT IN THE PLAN DOCUMENT, for the reason mail_log is not: written when it happens, by somebody
-- who has no account, and a whole-plan save must not be able to erase it. The person is named by
-- key, as in mail_log. Append only.
-- ---------------------------------------------------------------------------

create table step_reply (
  id            bigint generated always as identity primary key,
  event_id      uuid not null references event(id) on delete cascade,
  -- A bénévole's answer, or since 2026-10-26 a Staff's or a Responsable's. `volunteer_key` is the
  -- person's key whatever their kind, named for the bénévoles it was first written for.
  person_kind   text not null default 'benevole' check (person_kind in ('benevole', 'orga')),
  volunteer_key text not null,
  step_key      text not null,
  answer        text not null check (answer in ('oui', 'non', 'souci')),
  -- The mail answered (the last one sent for this step when the answer came); null for an answer
  -- the regie noted by hand.
  mail_id       bigint references mail_log(id) on delete set null,
  source        text not null default 'regie' check (source in ('lien', 'regie')),
  answered_at   timestamptz not null default now(),
  answered_by   uuid default auth.uid(),
  -- The planning on the page when it was confirmed, as private.planning_fingerprint writes it;
  -- empty for an answer from before 2026-10-22. The app compares it with today's.
  planning      text not null default '',
  -- What a « souci » says, for the regie. 2026-10-22.
  comment       text not null default ''
);

create index step_reply_kind_person_idx on step_reply (event_id, person_kind, volunteer_key, step_key, id desc);

alter table step_reply enable row level security;

create policy step_reply_organiser_select on step_reply for select to authenticated using (true);
create policy step_reply_organiser_insert on step_reply for insert to authenticated with check (true);

-- ---------------------------------------------------------------------------
-- Les codes de jeu, since 2026-10-25 (migration 45)
--
-- A step of the follow-up may carry a number a partner game hands out per address: send-mail asks the game when the mail leaves and records the number
-- here (supabase/functions/send-mail/game.ts). NOT IN THE PLAN DOCUMENT, for the reason mail_log
-- is not: the number exists in the game once given. Append only, the latest row stands.
-- ---------------------------------------------------------------------------

create table game_code (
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

create index game_code_person_idx on game_code (event_id, person_kind, person_key, id desc);

alter table game_code enable row level security;

create policy game_code_organiser_select on game_code for select to authenticated using (true);
create policy game_code_organiser_insert on game_code for insert to authenticated with check (true);

-- ---------------------------------------------------------------------------
-- The first anonymous entry point of a volunteer: their own schedule, by access code.
--
-- The code is authentication, this function is enforcement. Filtering happens here, in
-- Postgres, so a wrong or guessed code returns nothing rather than returning everything to be
-- filtered in the browser. Contact details of other volunteers are never returned; only the
-- responsable's are.
-- ---------------------------------------------------------------------------

-- The planning of one benevole as a string of keys and instants, since 2026-10-22: what
-- « Je confirme » records in step_reply.planning, and what the app compares with today's to tell
-- « confirme » from « confirme, puis modifie ». One line per box, debut|fin|ou, whole seconds since
-- 1970, then s:<creneau>, or <phase>:p:<pole> / <phase>:e:<evenement>; sorted in byte order and
-- joined by ';'. WRITTEN TWICE ON PURPOSE: tools/src/followup.ts planningFingerprint computes the
-- same string from the plan, and the two must agree character for character.
-- ---------------------------------------------------------------------------
-- La page personnelle, since 2026-10-26 (migration 50)
--
-- One page per code, whatever the status: the photo, the créneaux with who works beside, the
-- tickets and the bracelets, the practical information, what the person entered, and a way to
-- tell the régie that something there is wrong. Three things the plan document does not hold:
-- ---------------------------------------------------------------------------

-- WHAT ONE PERSON IS HANDED, written by the régie's browser after every save
-- (tools/src/entitlements.ts) and read by the personal page. Derived from the plan by rules
-- that live in TypeScript, so a snapshot rather than a second copy of them in SQL; rewritten
-- whole for the event each time, which keeps a figure the régisseur did not type following the
-- rules. NOT IN THE PLAN DOCUMENT, and never read back into it.
create table person_entitlement (
  event_id    uuid not null references event(id) on delete cascade,
  person_kind text not null check (person_kind in ('benevole', 'orga')),
  person_key  text not null,
  drinks      int  not null default 0 check (drinks >= 0),
  meals       int  not null default 0 check (meals >= 0),
  meal_labels text[] not null default '{}',
  -- The same meals by moment, {exploit, montage, demontage} (2026-11-02, migration 59): the
  -- exploit's are handed as tickets, the others served on the montage and the démontage.
  meals_by_moment jsonb not null default '{}'::jsonb check (jsonb_typeof(meals_by_moment) = 'object'),
  ticket      text not null default '',
  bracelets   text[] not null default '{}',
  -- « Tee-shirt Bénévole, taille M ». 2026-11-04.
  clothing    text[] not null default '{}',
  written_at  timestamptz not null default now(),
  primary key (event_id, person_kind, person_key)
);

alter table person_entitlement enable row level security;

create policy person_entitlement_organiser_select on person_entitlement for select to authenticated using (true);

-- WHAT A PERSON SAYS IS WRONG ON THEIR PAGE (« Signaler une erreur »). Nothing on the fiche
-- changes: the régie reads it on the fiche, corrects by hand if they agree, and marks it done.
create table person_remark (
  id          bigint generated always as identity primary key,
  event_id    uuid not null references event(id) on delete cascade,
  person_kind text not null check (person_kind in ('benevole', 'orga')),
  person_key  text not null,
  comment     text not null check (length(comment) between 1 and 1000),
  created_at  timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid
);

create index person_remark_person_idx on person_remark (event_id, person_kind, person_key, id desc);

alter table person_remark enable row level security;

create policy person_remark_organiser_select on person_remark for select to authenticated using (true);
create policy person_remark_organiser_update on person_remark for update to authenticated using (true) with check (true);

-- The name a person's photo is filed under in the bucket `photos`: the first 32 hex digits of
-- the SHA-256 of their key, as personHash in app/src/photos/photoStore.ts. The page gets this
-- and never the key; the function `person-photo` signs a URL only for a hash the page shows.
create or replace function private.photo_hash(p_key text)
returns text
language sql
immutable
set search_path = public
as $fn$
  select left(encode(sha256(convert_to(p_key, 'UTF8')), 'hex'), 32);
$fn$;

revoke all on function private.photo_hash(text) from public, anon, authenticated;

-- What both kinds of page share, appended to each: the acts and when they play, the « Pratique »
-- tab, the tickets, the remarks already sent, and the person's own photo hash.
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
               'bracelets', to_jsonb(pe.bracelets),
               -- What a bracelet gives, by its label, those described only. 2026-11-17.
               'bracelets_info', coalesce((
                 select jsonb_object_agg(b.label, b.description)
                 from bracelet_type b
                 where b.event_id = e.id and b.label = any(pe.bracelets) and btrim(b.description) <> ''
               ), '{}'::jsonb),
               'vetements', to_jsonb(pe.clothing))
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

revoke all on function private.personal_extras(uuid, text, text) from public, anon, authenticated;

-- The régie's browser writes every person's tickets at once, after a save. Whole event, whole
-- rows: a person gone from the plan is gone from here too.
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
  insert into person_entitlement (event_id, person_kind, person_key, drinks, meals, meal_labels, meals_by_moment, ticket, bracelets, clothing)
  select distinct on (x->>'kind', x->>'key')
         p_event_id, x->>'kind', x->>'key',
         greatest(0, coalesce((x->>'drinks')::int, 0)),
         greatest(0, coalesce((x->>'meals')::int, 0)),
         array(select jsonb_array_elements_text(case when jsonb_typeof(x->'mealLabels') = 'array' then x->'mealLabels' else '[]'::jsonb end)),
         case when jsonb_typeof(x->'mealsByMoment') = 'object' then x->'mealsByMoment' else '{}'::jsonb end,
         coalesce(x->>'ticket', ''),
         array(select jsonb_array_elements_text(case when jsonb_typeof(x->'bracelets') = 'array' then x->'bracelets' else '[]'::jsonb end)),
         array(select jsonb_array_elements_text(case when jsonb_typeof(x->'clothing') = 'array' then x->'clothing' else '[]'::jsonb end))
  from jsonb_array_elements(p_rows) as r(x)
  where x->>'kind' in ('benevole', 'orga') and coalesce(x->>'key', '') <> '';
  get diagnostics v_count = row_count;
  return v_count;
end;
$fn$;

revoke all on function public.write_entitlements(uuid, jsonb) from public, anon;
grant execute on function public.write_entitlements(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- The attempt limit on codes, since 2026-11-17 (migration 67, security plan point 10). Every
-- function taking a code as its credential calls code_gate() before looking, and code_failed()
-- when the code matched nobody. Only unknown codes count. See the migration for the reasons.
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

-- « Signaler une erreur », from the personal page: the code is the only credential, as for
-- answer_step. Ten open remarks per person at most, so a page left open cannot fill the table.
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

create or replace function private.planning_fingerprint(p_volunteer uuid)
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
    from assignment a
    join shift s  on s.id = a.shift_id
    join pole  p  on p.id = s.pole_id
    join event ev on ev.id = p.event_id
    where a.volunteer_id = p_volunteer
    union
    select floor(extract(epoch from ph.starts_at) + pa.start_hours * 3600)::bigint::text || '|' ||
           floor(extract(epoch from ph.starts_at) + pa.end_hours   * 3600)::bigint::text || '|' ||
           ph.phase_key || ':' || case when pp.key is not null then 'p:' || pp.key else 'e:' || pe.key end
    from phase_assignment pa
    join phase ph on ph.id = pa.phase_id and ph.enabled
    left join phase_pole  pp on pp.id = pa.phase_pole_id
    left join phase_event pe on pe.id = pa.phase_event_id
    where pa.volunteer_id = p_volunteer
  ) lines;
$fn$;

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

-- The WhatsApp discussions of one bénévole, since 2026-10-26: the event's general one, and one per
-- pole they work in, a sub-pole without a link handing out its parent's, the montage's and the
-- démontage's poles after the exploit's, one entry per link. Nothing for a bénévole who said no.
-- WRITTEN TWICE: `whatsappPoleInvites` in tools/src/whatsapp.ts lists the same, for the mails.
create or replace function private.whatsapp_links(p_volunteer uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $fn$
  with recursive mine as (
    select distinct s.pole_id
    from assignment a
    join shift s on s.id = a.shift_id
    where a.volunteer_id = p_volunteer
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
    where pa.volunteer_id = p_volunteer and btrim(coalesce(pp.whatsapp_link, '')) <> ''
  ),
  firsts as (
    select distinct on (link) grp, s1, s2, label, link
    from (select * from exploit union all select * from phases) every_link
    order by link, grp, s1, s2
  )
  select jsonb_build_object(
    'general', case when v.whatsapp is false then '' else e.whatsapp_link end,
    'poles', case when v.whatsapp is false then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object('label', f.label, 'link', f.link) order by f.grp, f.s1, f.s2 collate "C")
      from firsts f), '[]'::jsonb) end)
  from volunteer v
  join event e on e.id = v.event_id
  where v.id = p_volunteer;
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
               -- The créneau's own name, since 2026-11-13 (migration 65). '' when it has none.
               s.label as libelle,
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
-- What a Staff sees, since 2026-10-26: their own page, the shape of a bénévole's. A Responsable's
-- is the same page (statut 'responsable'), read for its questions above the whole planning.
--
-- ONE CODE PER PERSON, WHATEVER THEIR STATUS. A Staff's code no longer opens the whole planning:
-- only a Responsable's does (get_organiser_planning). A Staff reads their places on the exploit
-- (organiser_shift), their boxes on the montage and the démontage, when they arrive for the one
-- and leave the other (`presence`, null when not there or the phase is off), the repères, the game
-- numbers sent to them and their WhatsApp discussions, and the questions of the follow-up, which
-- `answer_step` takes from an orga's code too since 2026-10-26.
-- ---------------------------------------------------------------------------

-- An orga's arrival on the montage or departure from the démontage, in that phase's hours, as the
-- application's `organiserEdge` reads it, since 2026-11-10: the rule of their kind
-- (phase.whole_roles) unless their fiche makes an exception (organiser.own_presence), then the
-- fiche. Null: not there.
create or replace function private.organiser_phase_edge(p_organiser uuid, p_phase_key text)
returns numeric
language sql
stable
as $fn$
  select case
           when o.role = any(ph.whole_roles) and not (p_phase_key = any(o.own_presence))
             then case when p_phase_key = 'montage' then 0 else ph.length_hours end
           when p_phase_key = 'montage' then o.montage_from
           else o.demontage_until
         end
  from organiser o
  join phase ph on ph.event_id = o.event_id and ph.phase_key = p_phase_key
  where o.id = p_organiser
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
               -- The créneau's own name, since 2026-11-13 (migration 65). '' when it has none.
               s.label as libelle,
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
        select ph.starts_at + make_interval(secs => (private.organiser_phase_edge(me.id, 'montage') * 3600)::float8)
        from phase ph
        where ph.event_id = me.event_id and ph.phase_key = 'montage' and ph.enabled
          and private.organiser_phase_edge(me.id, 'montage') is not null
      ),
      'demontage', (
        select ph.starts_at + make_interval(secs => (private.organiser_phase_edge(me.id, 'demontage') * 3600)::float8)
        from phase ph
        where ph.event_id = me.event_id and ph.phase_key = 'demontage' and ph.enabled
          and private.organiser_phase_edge(me.id, 'demontage') is not null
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
             or (m.x->>'moment' = 'montage' and private.organiser_phase_edge(me.id, 'montage') is not null)
             or (m.x->>'moment' = 'demontage' and private.organiser_phase_edge(me.id, 'demontage') is not null)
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

revoke all on function private.staff_schedule(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- THE DOOR OF EVERY CODE, since 2026-10-26: one code per person, whatever their status, and what
-- it opens follows the status the person holds NOW. A bénévole gets their page (`statut`
-- 'benevole'), a Staff theirs ('staff'), a Responsable the same page marked 'responsable', for the
-- browser to go on to get_organiser_planning (which checks the code again) and show the questions. A code is carried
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

-- ---------------------------------------------------------------------------
-- What photos a code may see, since 2026-10-26: asked by the Edge Function person-photo, which
-- signs URLs in the private bucket for these hashes only. The event (the bucket's folder), the
-- person's own hash, and every hash the page itself shows, harvested from the page so the two
-- can never disagree. Hashes, never keys.
-- ---------------------------------------------------------------------------

create or replace function public.photo_scope(p_code text)
returns jsonb
language plpgsql
-- Volatile since 2026-11-17: get_volunteer_schedule now records unknown codes.
volatile
security definer
set search_path = public
as $fn$
declare
  v_page  jsonb;
  v_event uuid;
begin
  v_page := public.get_volunteer_schedule(p_code);
  if v_page is null then
    return null;
  end if;
  select v.event_id into v_event from volunteer v where v.access_code = upper(btrim(p_code));
  if v_event is null then
    select o.event_id into v_event from organiser o where o.access_code <> '' and o.access_code = upper(btrim(p_code));
  end if;
  return jsonb_build_object(
    'event', v_event,
    'self', v_page->>'photo',
    'visible', coalesce((
      select jsonb_agg(distinct h #>> '{}')
      from jsonb_path_query(v_page, 'lax $.**.photo') as q(h)
      where jsonb_typeof(h) = 'string'
    ), '[]'::jsonb));
end;
$fn$;

revoke all on function public.photo_scope(text) from public;
grant execute on function public.photo_scope(text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- What an orga sees: the whole planning, read only.
--
-- THE CODE IS THE ONLY CREDENTIAL, and the lookup happens here rather than in the browser. Same
-- shape as get_volunteer_schedule and for the same reason: a wrong code returns nothing, instead
-- of returning everything for the browser to filter, which is the difference between a
-- restriction and a curtain.
--
-- WHAT IT RETURNS IS EVERYTHING A RÉGISSEUR SEES MINUS THE ABILITY TO WRITE: the whole plan,
-- every volunteer's contact details included. That is what the régisseur asked for on 2026-09-09
-- and it is a deliberate widening of the earlier rule, which scoped a responsable to their pole.
-- It is also why an orga's access_code is fourteen characters rather than eight. The decision
-- and its price are written up in `.claude/memory/feature_leader_access.md`.
--
-- Read only is enforced HERE, not in the interface. This is the only function an anonymous
-- caller with an orga code can reach; save_plan and every other write requires `authenticated`.
-- A leader has no account, so there is nothing for them to write with, whatever the UI offers.
--
-- The envelope carries who the code belongs to and which poles they run, because the grid opens
-- on their own pole's filter and needs to know which one that is.
-- ---------------------------------------------------------------------------

-- Under its public name until 2026-11-17 (migration 67), when public.get_organiser_planning
-- became the gated wrapper just below.
-- Contact details out of a piece of the plan, at any depth, since 2026-11-17 (migration 68): what a
-- Responsable reads of the artists, the ticketing and the travel, which are no pole of theirs.
create or replace function private.without_contacts(p jsonb)
returns jsonb
language plpgsql
immutable
as $fn$
begin
  return case jsonb_typeof(p)
    when 'object' then coalesce((
      select jsonb_object_agg(e.key, private.without_contacts(e.value))
      from jsonb_each(p) e
      where e.key not in ('email', 'phone', 'contactPhone', 'payment', 'fromAddress', 'toAddress')), '{}'::jsonb)
    when 'array' then coalesce((
      select jsonb_agg(private.without_contacts(x) order by ord)
      from jsonb_array_elements(p) with ordinality as t(x, ord)), '[]'::jsonb)
    else p
  end;
end;
$fn$;

revoke all on function private.without_contacts(jsonb) from public, anon, authenticated;

-- What a Responsable's code reads: the planning, read only. Behind the gated
-- public.get_organiser_planning since 2026-11-17 (migration 67).
--
-- SCOPED SINCE 2026-11-17 (migration 68, security plan point 9, the régisseur's choice « 3b »).
-- Until then it was the whole plan, every contact included (decision of 2026-09-09). Now:
--   - their own poles and every sub-pole of them, whole: the bénévoles placed there and the orgas
--     leading or staffing there keep their fiche, contacts and field data included;
--   - everybody else by name only (first name, last name, surname, status, skills, team, phases):
--     the planning still shows who is where, without anybody's phone or mail;
--   - the artists, the ticketing and the travel lose every contact, payment and address;
--   - a Responsable marked « Régisseur Général » reads everything, as before;
--   - nobody, Régisseur Général included, reads an access code, a « refus de binôme » or a
--     decision about typed names. A code here opened somebody else's page.
-- The envelope carries who the code belongs to and which poles they run, because the grid opens
-- on their own pole's filter and needs to know which one that is.
create or replace function private.organiser_planning(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $fn$
declare
  me      organiser%rowtype;
  v_env   jsonb;
  v_plan  jsonb;
  v_poles text[];
  v_vols  text[];
  v_orgas text[];
  v_part  text;
begin
  -- A Responsable only, since 2026-10-26: a Staff's code opens their own page (get_volunteer_schedule).
  select * into me from organiser o
  where o.access_code <> '' and o.access_code = upper(trim(p_code)) and o.role = 'responsable';
  if not found then
    return null;
  end if;

  v_env  := load_plan(me.event_id);
  v_plan := (v_env->'plan') - 'buddyRefusals' - 'nameDecisions';
  v_plan := jsonb_set(v_plan, '{volunteers}', coalesce((
    select jsonb_agg(v - 'accessCode' - 'refusedBuddyRawNames' order by ord)
    from jsonb_array_elements(v_plan->'volunteers') with ordinality as t(v, ord)), '[]'::jsonb));
  v_plan := jsonb_set(v_plan, '{organisers}', coalesce((
    select jsonb_agg(o - 'accessCode' #- '{asVolunteer,refusedBuddyRawNames}' #- '{asVolunteer,accessCode}' order by ord)
    from jsonb_array_elements(v_plan->'organisers') with ordinality as t(o, ord)), '[]'::jsonb));

  if not me.regie_generale then
    with recursive mine(key) as (
      select r->>'poleKey' from jsonb_array_elements(v_plan->'leaderRoles') r
      where r->>'organiserKey' = me.key
      union
      select p->>'key' from jsonb_array_elements(v_plan->'poles') p
      join mine on p->>'parentKey' = mine.key
    )
    select coalesce(array_agg(key), '{}') into v_poles from mine;

    select coalesce(array_agg(distinct a->>'volunteerKey'), '{}') into v_vols
    from jsonb_array_elements(v_plan->'assignments') a
    join jsonb_array_elements(v_plan->'shifts') sh on sh->>'key' = a->>'shiftKey'
    where sh->>'poleKey' = any(v_poles);

    select coalesce(array_agg(distinct k), '{}') into v_orgas from (
      select me.key as k
      union all
      select r->>'organiserKey' from jsonb_array_elements(v_plan->'leaderRoles') r
      where r->>'poleKey' = any(v_poles)
      union all
      select os->>'organiserKey' from jsonb_array_elements(v_plan->'organiserShifts') os
      join jsonb_array_elements(v_plan->'shifts') sh on sh->>'key' = os->>'shiftKey'
      where sh->>'poleKey' = any(v_poles)
    ) x;

    v_plan := jsonb_set(v_plan, '{volunteers}', coalesce((
      select jsonb_agg(case when v->>'key' = any(v_vols) then v else (
               select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) from jsonb_each(v) e
               where e.key in ('key', 'firstName', 'lastName', 'nickname', 'nicknameMatters', 'requestedHours',
                               'skills', 'teamKey', 'status', 'montage', 'demontage')
             ) #- '{montage,note}' #- '{demontage,note}' end order by ord)
      from jsonb_array_elements(v_plan->'volunteers') with ordinality as t(v, ord)), '[]'::jsonb));
    v_plan := jsonb_set(v_plan, '{organisers}', coalesce((
      select jsonb_agg(case when o->>'key' = any(v_orgas) then o else (
               select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) from jsonb_each(o) e
               where e.key in ('key', 'firstName', 'lastName', 'nickname', 'role', 'regieGenerale', 'skills',
                               'applicationStatus', 'montageFrom', 'demontageUntil', 'ownPresence',
                               'montagePoleKeys', 'demontagePoleKeys')
             ) end order by ord)
      from jsonb_array_elements(v_plan->'organisers') with ordinality as t(o, ord)), '[]'::jsonb));
    foreach v_part in array array['artists', 'ticketing', 'travel'] loop
      if v_plan ? v_part then
        v_plan := jsonb_set(v_plan, array[v_part], private.without_contacts(v_plan->v_part));
      end if;
    end loop;
    v_plan := v_plan || jsonb_build_object('sheetUrl', '');
  end if;

  return jsonb_build_object(
    'responsable', jsonb_build_object(
      'key',    me.key,
      'prenom', me.first_name,
      'nom',    me.last_name,
      -- The poles this person runs, root keys included, so the grid can preselect the filter.
      'poleKeys', coalesce((
        select jsonb_agg(distinct p.key)
        from leader_role r join pole p on p.id = r.pole_id
        where r.organiser_id = me.id
      ), '[]'::jsonb),
      'regieGenerale', me.regie_generale
    ),
    'eventId', me.event_id,
    'plan',    v_plan,
    'version', v_env->'version'
  );
end;
$fn$;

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

-- The full planning table, which volunteers may consult. Names only: no contact details, no
-- form answers, no access codes.

create or replace function public.get_public_planning(p_event_id uuid)
returns table (
  pole text, debut timestamptz, fin timestamptz, effectif int, benevoles text[]
)
language sql
security definer
set search_path = public
stable
as $fn$
  select coalesce(parent.name || ' / ', '') || p.name,
         ev.starts_at + make_interval(secs => (s.start_hours * 3600)::float8),
         ev.starts_at + make_interval(secs => (s.end_hours   * 3600)::float8),
         s.headcount,
         coalesce(array_agg(v.display_name order by v.display_name)
                  filter (where v.id is not null), '{}')
  from shift s
  join pole  p  on p.id = s.pole_id
  join event ev on ev.id = p.event_id
  left join pole parent on parent.id = p.parent_id
  left join assignment a on a.shift_id = s.id
  left join volunteer  v on v.id = a.volunteer_id
  where p.event_id = p_event_id
  group by parent.name, p.name, s.id, ev.starts_at, s.start_hours, s.end_hours, s.headcount
  order by s.start_hours, 1;
$fn$;

revoke all on function public.get_public_planning(uuid) from public;
grant execute on function public.get_public_planning(uuid) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Les photos du trombinoscope, since 2026-10-10 (migration 34)
--
-- A private Storage bucket, not a table: a photo is a file and never part of the plan document.
-- Objects are `<event id>/<sha-256 of the person's key>--<source>.webp` (tools/src/photos.ts).
-- A signed-in regisseur reads and writes them; anon reaches none.
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 2097152, array['image/webp', 'image/jpeg'])
on conflict (id) do nothing;

create policy photos_organiser_select on storage.objects
  for select to authenticated using (bucket_id = 'photos');
create policy photos_organiser_insert on storage.objects
  for insert to authenticated with check (bucket_id = 'photos');
create policy photos_organiser_update on storage.objects
  for update to authenticated using (bucket_id = 'photos') with check (bucket_id = 'photos');
create policy photos_organiser_delete on storage.objects
  for delete to authenticated using (bucket_id = 'photos');


-- ---------------------------------------------------------------------------
-- The second anonymous entry point of a benevole: answering a question of the follow-up.
--
-- THE CODE IS THE CREDENTIAL, exactly as for get_volunteer_schedule, and the checks are here:
-- the step must exist on the person's event and ask a question, a « confirmer » step only takes
-- « oui », and the question must have been SENT to this person (a mail accepted by the server for
-- this step), so a code cannot answer a question nobody asked it. Returns null for any refusal,
-- whatever the reason, like a wrong code.
--
-- A ceiling of 50 answers per person and step keeps a code from filling the table.
-- ---------------------------------------------------------------------------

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
revoke all on function private.planning_fingerprint(uuid) from public, anon, authenticated;
revoke all on function private.whatsapp_links(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The live channel of the collaborative mode (migration 44, 2026-10-25): private Realtime
-- topics `plan:<event id>`, for signed-in organisers only. Guarded: no realtime schema, no-op.
-- ---------------------------------------------------------------------------

do $live$
begin
  if to_regclass('realtime.messages') is null then
    raise notice 'Pas de realtime.messages ici: canal temps réel non configuré.';
    return;
  end if;

  execute 'drop policy if exists plan_live_organiser_read on realtime.messages';
  execute $p$
    create policy plan_live_organiser_read on realtime.messages
      for select to authenticated
      using (realtime.topic() like 'plan:%')
  $p$;

  execute 'drop policy if exists plan_live_organiser_write on realtime.messages';
  execute $p$
    create policy plan_live_organiser_write on realtime.messages
      for insert to authenticated
      with check (realtime.topic() like 'plan:%')
  $p$;
end
$live$;

-- ---------------------------------------------------------------------------
-- The planning's view, per account and per event (migration 57, 2026-11-02). Copied from
-- db/migrations/2026-11-02_planning_view.sql: see there for why.
-- ---------------------------------------------------------------------------

create table if not exists planning_view (
  user_id    uuid not null default auth.uid(),
  event_id   uuid not null references event(id) on delete cascade,
  view       jsonb not null check (jsonb_typeof(view) = 'object'),
  updated_at timestamptz not null default now(),
  primary key (user_id, event_id)
);

alter table planning_view enable row level security;

drop policy if exists planning_view_own_select on planning_view;
drop policy if exists planning_view_own_insert on planning_view;
drop policy if exists planning_view_own_update on planning_view;
create policy planning_view_own_select on planning_view for select to authenticated using (user_id = auth.uid());
create policy planning_view_own_insert on planning_view for insert to authenticated with check (user_id = auth.uid());
create policy planning_view_own_update on planning_view for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create or replace function public.get_planning_view(p_event_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  select pv.view from planning_view pv where pv.user_id = auth.uid() and pv.event_id = p_event_id;
$$;

create or replace function public.put_planning_view(p_event_id uuid, p_view jsonb)
returns void
language sql
security invoker
set search_path = public
as $$
  insert into planning_view (user_id, event_id, view, updated_at)
  values (auth.uid(), p_event_id, p_view, now())
  on conflict (user_id, event_id) do update set view = excluded.view, updated_at = now();
$$;

revoke all on function public.get_planning_view(uuid) from public, anon;
revoke all on function public.put_planning_view(uuid, jsonb) from public, anon;
grant execute on function public.get_planning_view(uuid) to authenticated;
grant execute on function public.put_planning_view(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Per-event access (migration 66, 2026-11-17). Copied from
-- db/migrations/2026-11-17_event_members.sql: see there for why. On a fresh project the data step
-- finds no event and adds nobody; the first create_plan makes its caller admin.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 1. Who may open which event
-- ---------------------------------------------------------------------------

create table event_member (
  event_id  uuid not null references event(id) on delete cascade,
  user_id   uuid not null references auth.users(id) on delete cascade,
  role      text not null check (role in ('admin', 'regie')),
  added_at  timestamptz not null default now(),
  added_by  uuid references auth.users(id) on delete set null,
  primary key (event_id, user_id)
);
create index event_member_user_idx on event_member (user_id);

alter table event_member enable row level security;

-- Nobody loses access: today's accounts, admins of today's events.
insert into event_member (event_id, user_id, role)
select e.id, u.id, 'admin' from event e cross join auth.users u
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 2. The caller's events, read by every policy
-- ---------------------------------------------------------------------------

-- The second factor, since 2026-11-17 (migration 69): see the migration.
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

revoke all on function private.readable_events() from public, anon;
revoke all on function private.writable_events() from public, anon;
revoke all on function private.admin_events() from public, anon;
grant execute on function private.readable_events() to authenticated;
grant execute on function private.writable_events() to authenticated;
grant execute on function private.admin_events() to authenticated;

-- Read by the members of the same event (the Accès card lists them). Never written from a
-- browser: the four functions of part 5 are the only way in, and they check the admin role.
create policy event_member_read on event_member for select to authenticated
  using (event_id in (select private.readable_events()));

-- ---------------------------------------------------------------------------
-- 3. The policies, every one replaced
-- ---------------------------------------------------------------------------

do $policies$
declare
  p record;
  t text;
  -- Each table and the condition its row must meet, `%s` standing for the role function. A child
  -- table reads its parent, which is itself under row level security.
  scoped constant jsonb := jsonb_build_object(
    -- event_id on the row
    -- The login and the picker log before any event is open: those rows belong to whoever wrote them.
    'app_log',                 '(event_id in (select private.%1$s()) or (event_id is null and created_by = auth.uid()))',
    'artist',                  'event_id in (select private.%s())',
    'bracelet_type',           'event_id in (select private.%s())',
    'catering_meal_tier',      'event_id in (select private.%s())',
    'catering_service_window', 'event_id in (select private.%s())',
    'event_slot',              'event_id in (select private.%s())',
    'extra_person',            'event_id in (select private.%s())',
    'mail_account',            'event_id in (select private.%s())',
    'organiser',               'event_id in (select private.%s())',
    'phase',                   'event_id in (select private.%s())',
    'plan_version',            'event_id in (select private.%s())',
    'pole',                    'event_id in (select private.%s())',
    'ticket_type',             'event_id in (select private.%s())',
    'ticketing_choice',        'event_id in (select private.%s())',
    'volunteer',               'event_id in (select private.%s())',
    -- through a parent
    'shift',                   'exists (select 1 from pole x where x.id = pole_id and x.event_id in (select private.%s()))',
    'artist_member',           'exists (select 1 from artist x where x.id = artist_id and x.event_id in (select private.%s()))',
    'artist_car_trip',         'exists (select 1 from artist x where x.id = artist_id and x.event_id in (select private.%s()))',
    'artist_guest',            'exists (select 1 from artist x where x.id = artist_id and x.event_id in (select private.%s()))',
    'bracelet_default',        'exists (select 1 from bracelet_type x where x.id = bracelet_id and x.event_id in (select private.%s()))',
    'assignment',              'exists (select 1 from volunteer x where x.id = volunteer_id and x.event_id in (select private.%s()))',
    'buddy_pair',              'exists (select 1 from volunteer x where x.id = from_volunteer_id and x.event_id in (select private.%s()))',
    'volunteer_artist',        'exists (select 1 from volunteer x where x.id = volunteer_id and x.event_id in (select private.%s()))',
    'volunteer_choice',        'exists (select 1 from volunteer x where x.id = volunteer_id and x.event_id in (select private.%s()))',
    'volunteer_phase_window',  'exists (select 1 from volunteer x where x.id = volunteer_id and x.event_id in (select private.%s()))',
    'volunteer_refused_pole',  'exists (select 1 from volunteer x where x.id = volunteer_id and x.event_id in (select private.%s()))',
    'volunteer_refused_slot',  'exists (select 1 from volunteer x where x.id = volunteer_id and x.event_id in (select private.%s()))',
    'leader_role',             'exists (select 1 from organiser x where x.id = organiser_id and x.event_id in (select private.%s()))',
    'organiser_phase_pole',    'exists (select 1 from organiser x where x.id = organiser_id and x.event_id in (select private.%s()))',
    'organiser_shift',         'exists (select 1 from organiser x where x.id = organiser_id and x.event_id in (select private.%s()))',
    'phase_assignment',        'exists (select 1 from phase x where x.id = phase_id and x.event_id in (select private.%s()))',
    'phase_event',             'exists (select 1 from phase x where x.id = phase_id and x.event_id in (select private.%s()))',
    'phase_pole',              'exists (select 1 from phase x where x.id = phase_id and x.event_id in (select private.%s()))',
    -- a meal belongs to exactly one of three kinds of person
    'meal_choice',             '(exists (select 1 from volunteer x where x.id = volunteer_id and x.event_id in (select private.%1$s()))'
                               || ' or exists (select 1 from organiser x where x.id = organiser_id and x.event_id in (select private.%1$s()))'
                               || ' or exists (select 1 from artist_member am join artist x on x.id = am.artist_id'
                               || ' where am.id = artist_member_id and x.event_id in (select private.%1$s())))'
  );
  -- Tables whose browser rights were narrower than « all », kept exactly as narrow.
  narrow constant jsonb := jsonb_build_object(
    'game_code',          jsonb_build_array('select', 'insert'),
    'mail_log',           jsonb_build_array('select', 'insert'),
    'step_reply',         jsonb_build_array('select', 'insert'),
    'person_entitlement', jsonb_build_array('select'),
    'person_remark',      jsonb_build_array('select', 'update')
  );
  cond text;
  cmd text;
begin
  -- Out with every policy of these tables, whatever name it was given over the migrations.
  for p in
    select pp.tablename, pp.policyname from pg_policies pp
    where pp.schemaname = 'public'
      and (pp.tablename in (select jsonb_object_keys(scoped)) or pp.tablename in (select jsonb_object_keys(narrow))
           or pp.tablename in ('event', 'planning_view'))
  loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
  end loop;

  for t in select jsonb_object_keys(scoped) loop
    execute format('create policy %I on public.%I for select to authenticated using (%s)',
                   t || '_member_read', t, format(scoped->>t, 'readable_events'));
    execute format('create policy %I on public.%I for all to authenticated using (%s) with check (%s)',
                   t || '_member_write', t, format(scoped->>t, 'writable_events'), format(scoped->>t, 'writable_events'));
  end loop;

  for t in select jsonb_object_keys(narrow) loop
    for cmd in select jsonb_array_elements_text(narrow->t) loop
      cond := case when cmd = 'select' then 'event_id in (select private.readable_events())'
                   else 'event_id in (select private.writable_events())' end;
      execute format('create policy %I on public.%I for %s to authenticated %s',
                     t || '_member_' || cmd, t, cmd,
                     case cmd when 'select' then format('using (%s)', cond)
                              when 'insert' then format('with check (%s)', cond)
                              else format('using (%s) with check (%s)', cond, cond) end);
    end loop;
  end loop;
end
$policies$;

-- The event itself: read by its members, changed by its régie, deleted by its admins. No insert
-- policy: create_plan is the only way an event is born.
create policy event_member_read_event on event for select to authenticated
  using (id in (select private.readable_events()));
create policy event_member_update_event on event for update to authenticated
  using (id in (select private.writable_events())) with check (id in (select private.writable_events()));
create policy event_member_delete_event on event for delete to authenticated
  using (id in (select private.admin_events()));

-- The planning's view stays per account, and now also needs the event.
drop policy if exists planning_view_own_select on planning_view;
drop policy if exists planning_view_own_insert on planning_view;
drop policy if exists planning_view_own_update on planning_view;
create policy planning_view_own_select on planning_view for select to authenticated
  using (user_id = auth.uid() and event_id in (select private.readable_events()));
create policy planning_view_own_insert on planning_view for insert to authenticated
  with check (user_id = auth.uid() and event_id in (select private.readable_events()));
create policy planning_view_own_update on planning_view for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid() and event_id in (select private.readable_events()));

-- The photos: `<event id>/<hash>--<source>.webp`, so the first folder is the event.
drop policy if exists photos_organiser_select on storage.objects;
drop policy if exists photos_organiser_insert on storage.objects;
drop policy if exists photos_organiser_update on storage.objects;
drop policy if exists photos_organiser_delete on storage.objects;
create policy photos_member_select on storage.objects for select to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] in (select e::text from private.readable_events() e));
create policy photos_member_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] in (select e::text from private.writable_events() e));
create policy photos_member_update on storage.objects for update to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] in (select e::text from private.writable_events() e))
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] in (select e::text from private.writable_events() e));
create policy photos_member_delete on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] in (select e::text from private.writable_events() e));

-- The live channel: topic `plan:<event id>`. Presence and broadcasts are notices, the data stays
-- behind the tables' own policies, so a reader may speak on it too.
do $live$
begin
  if to_regclass('realtime.messages') is null then
    raise notice 'Pas de realtime.messages ici: canal temps réel non configuré.';
    return;
  end if;
  execute 'drop policy if exists plan_live_organiser_read on realtime.messages';
  execute 'drop policy if exists plan_live_organiser_write on realtime.messages';
  execute $p$
    create policy plan_live_member_read on realtime.messages for select to authenticated
      using (realtime.topic() like 'plan:%'
             and substr(realtime.topic(), 6) in (select e::text from private.readable_events() e))
  $p$;
  execute $p$
    create policy plan_live_member_write on realtime.messages for insert to authenticated
      with check (realtime.topic() like 'plan:%'
                  and substr(realtime.topic(), 6) in (select e::text from private.readable_events() e))
  $p$;
end
$live$;

-- ---------------------------------------------------------------------------
-- 4. The functions that create, delete and write past row level security
-- ---------------------------------------------------------------------------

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

revoke all on function public.create_plan(jsonb, int) from public, anon;
grant execute on function public.create_plan(jsonb, int) to authenticated;

create or replace function public.delete_plan(p_event_id uuid, p_confirm_name text)
returns jsonb
language plpgsql
as $fn$
declare
  v_name text;
begin
  select name into v_name from event where id = p_event_id for update;

  if not found then
    raise exception 'delete_plan: unknown event %', p_event_id;
  end if;

  -- Since 2026-11-17: without this a régie member's delete would match no row under the policy
  -- and answer ok, which is a lie about the one irreversible act of the tool.
  if not coalesce(p_event_id in (select private.admin_events()), false) then
    raise exception 'delete_plan: la suppression est réservée à l''administration de l''événement';
  end if;

  if lower(btrim(coalesce(p_confirm_name, ''))) <> lower(btrim(v_name)) then
    raise exception 'delete_plan: le nom saisi ne correspond pas au planning';
  end if;

  -- plan_version, event_slot, pole, artist, volunteer and event_member all cascade from here.
  delete from event where id = p_event_id;

  return jsonb_build_object('ok', true);
end;
$fn$;

create or replace function public.write_entitlements(p_event_id uuid, p_rows jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_count int;
begin
  -- Security definer passes every policy, so the check the policies would have made is here.
  if not coalesce(p_event_id in (select private.writable_events()), false) then
    raise exception 'write_entitlements: événement inconnu ou non autorisé';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'write_entitlements: un tableau est attendu';
  end if;
  delete from person_entitlement where event_id = p_event_id;
  insert into person_entitlement (event_id, person_kind, person_key, drinks, meals, meal_labels, meals_by_moment, ticket, bracelets, clothing)
  select distinct on (x->>'kind', x->>'key')
         p_event_id, x->>'kind', x->>'key',
         greatest(0, coalesce((x->>'drinks')::int, 0)),
         greatest(0, coalesce((x->>'meals')::int, 0)),
         array(select jsonb_array_elements_text(case when jsonb_typeof(x->'mealLabels') = 'array' then x->'mealLabels' else '[]'::jsonb end)),
         case when jsonb_typeof(x->'mealsByMoment') = 'object' then x->'mealsByMoment' else '{}'::jsonb end,
         coalesce(x->>'ticket', ''),
         array(select jsonb_array_elements_text(case when jsonb_typeof(x->'bracelets') = 'array' then x->'bracelets' else '[]'::jsonb end)),
         array(select jsonb_array_elements_text(case when jsonb_typeof(x->'clothing') = 'array' then x->'clothing' else '[]'::jsonb end))
  from jsonb_array_elements(p_rows) as r(x)
  where x->>'kind' in ('benevole', 'orga') and coalesce(x->>'key', '') <> '';
  get diagnostics v_count = row_count;
  return v_count;
end;
$fn$;

-- Nothing calls it, and it gave every bénévole's name to anybody holding the event id.
revoke all on function public.get_public_planning(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Réglages > Accès
-- ---------------------------------------------------------------------------

-- The members of an event, with their address, for any member of it. Empty for anybody else.
create or replace function public.list_event_members(p_event_id uuid)
returns table (user_id uuid, email text, role text, added_at text, is_me boolean, last_sign_in text)
language sql
stable
security definer
set search_path = public
as $fn$
  select m.user_id, u.email::text, m.role, as_iso(m.added_at), m.user_id = auth.uid(), as_iso(u.last_sign_in_at)
  from event_member m
  join auth.users u on u.id = m.user_id
  where m.event_id = p_event_id
    and p_event_id in (select private.readable_events())
  order by m.role, u.email;
$fn$;

-- Adds an EXISTING account. `inconnu` when no account has this address: the function
-- invite-member then creates it (service key) and calls this again.
create or replace function public.add_event_member(p_event_id uuid, p_email text, p_role text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_user uuid;
  v_role text;
begin
  if not coalesce(p_event_id in (select private.admin_events()), false) then
    raise exception 'add_event_member: la gestion des accès est réservée à l''administration de l''événement';
  end if;
  if p_role not in ('admin', 'regie') then
    raise exception 'add_event_member: rôle inconnu %', p_role;
  end if;

  select u.id into v_user from auth.users u where lower(u.email) = lower(btrim(coalesce(p_email, ''))) limit 1;
  if v_user is null then
    return jsonb_build_object('ok', false, 'reason', 'inconnu');
  end if;

  select m.role into v_role from event_member m where m.event_id = p_event_id and m.user_id = v_user;
  if v_role is not null then
    return jsonb_build_object('ok', true, 'status', 'deja', 'role', v_role, 'userId', v_user);
  end if;

  insert into event_member (event_id, user_id, role, added_by) values (p_event_id, v_user, p_role, auth.uid());
  return jsonb_build_object('ok', true, 'status', 'ajoute', 'role', p_role, 'userId', v_user);
end;
$fn$;

create or replace function public.set_event_member_role(p_event_id uuid, p_user_id uuid, p_role text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
begin
  if not coalesce(p_event_id in (select private.admin_events()), false) then
    raise exception 'set_event_member_role: la gestion des accès est réservée à l''administration de l''événement';
  end if;
  if p_role not in ('admin', 'regie') then
    raise exception 'set_event_member_role: rôle inconnu %', p_role;
  end if;
  -- Serialise the admins of this event, so two simultaneous demotions cannot both pass the count.
  perform 1 from event where id = p_event_id for update;
  if p_role <> 'admin'
     and (select role from event_member where event_id = p_event_id and user_id = p_user_id) = 'admin'
     and (select count(*) from event_member where event_id = p_event_id and role = 'admin') <= 1 then
    raise exception 'set_event_member_role: l''événement doit garder au moins un compte en administration';
  end if;
  update event_member set role = p_role where event_id = p_event_id and user_id = p_user_id;
  if not found then
    raise exception 'set_event_member_role: cette personne n''a pas accès à l''événement';
  end if;
  return jsonb_build_object('ok', true);
end;
$fn$;

create or replace function public.remove_event_member(p_event_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
begin
  if not coalesce(p_event_id in (select private.admin_events()), false) then
    raise exception 'remove_event_member: la gestion des accès est réservée à l''administration de l''événement';
  end if;
  perform 1 from event where id = p_event_id for update;
  if (select role from event_member where event_id = p_event_id and user_id = p_user_id) = 'admin'
     and (select count(*) from event_member where event_id = p_event_id and role = 'admin') <= 1 then
    raise exception 'remove_event_member: l''événement doit garder au moins un compte en administration';
  end if;
  delete from event_member where event_id = p_event_id and user_id = p_user_id;
  if not found then
    raise exception 'remove_event_member: cette personne n''a pas accès à l''événement';
  end if;
  return jsonb_build_object('ok', true);
end;
$fn$;

-- For the functions that are not about one event: a member of at least one event, as régie.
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

revoke all on function public.list_event_members(uuid) from public, anon;
revoke all on function public.add_event_member(uuid, text, text) from public, anon;
revoke all on function public.set_event_member_role(uuid, uuid, text) from public, anon;
revoke all on function public.remove_event_member(uuid, uuid) from public, anon;
revoke all on function public.is_regisseur() from public, anon;
grant execute on function public.list_event_members(uuid) to authenticated;
grant execute on function public.add_event_member(uuid, text, text) to authenticated;
grant execute on function public.set_event_member_role(uuid, uuid, text) to authenticated;
grant execute on function public.remove_event_member(uuid, uuid) to authenticated;
grant execute on function public.is_regisseur() to authenticated;

-- ---------------------------------------------------------------------------
-- RGPD, since 2026-11-17 (migration 70): erasing a person for real, and the retention rule.
-- ---------------------------------------------------------------------------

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

-- ---------------------------------------------------------------------------
-- Les ventes, 2026-11-17: the event's HelloAsso sales and the past editions', for Suivi > Ventes.
--
-- NO PERSONAL DATA IN THESE TABLES. A sale is a date, what was sold (a tariff or an option), its
-- state and its amount. Names and addresses never reach them: the function `helloasso` drops them
-- while reading, and the import of a past edition drops them in the browser before sending.
--
-- THE HELLOASSO LINK IS PER EVENT, AND NO BROWSER EVER READS IT. `private.helloasso_link` holds the
-- client id and secret the régie typed; only the function `helloasso`, with the service key, reads
-- them back (`public.helloasso_credentials`, granted to service_role alone). A régisseur of another
-- event, of another association, reaches nothing: every function checks the event first.
-- ---------------------------------------------------------------------------

create table if not exists private.helloasso_link (
  event_id      uuid primary key references public.event(id) on delete cascade,
  client_id     text not null,
  client_secret text not null,
  org_slug      text not null,
  org_name      text not null default '',
  connected_at  timestamptz not null default now(),
  connected_by  uuid,
  last_sync_at  timestamptz,
  last_sync_note text not null default ''
);

revoke all on table private.helloasso_link from public, anon, authenticated;

-- Whether the caller may write this event: the function asks it with the caller's session.
create or replace function public.can_write_event(p_event_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $fn$
  select coalesce(p_event_id in (select private.writable_events()), false);
$fn$;

revoke all on function public.can_write_event(uuid) from public, anon;
grant execute on function public.can_write_event(uuid) to authenticated;

-- What the page shows of the link: never the secret, never the client id whole.
create or replace function public.helloasso_status(p_event_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $fn$
  select case
    when not coalesce(p_event_id in (select private.readable_events()), false) then null
    else coalesce((
      select jsonb_build_object(
               'connecte', true,
               'organisation', l.org_name,
               'slug', l.org_slug,
               'client', left(l.client_id, 4) || '…',
               'depuis', l.connected_at,
               'synchro', l.last_sync_at,
               'note', l.last_sync_note)
      from private.helloasso_link l where l.event_id = p_event_id), jsonb_build_object('connecte', false))
  end;
$fn$;

revoke all on function public.helloasso_status(uuid) from public, anon;
grant execute on function public.helloasso_status(uuid) to authenticated;

create or replace function public.helloasso_disconnect(p_event_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $fn$
begin
  if not coalesce(p_event_id in (select private.writable_events()), false) then
    raise exception 'helloasso_disconnect: événement inconnu ou non autorisé';
  end if;
  delete from private.helloasso_link where event_id = p_event_id;
end;
$fn$;

revoke all on function public.helloasso_disconnect(uuid) from public, anon;
grant execute on function public.helloasso_disconnect(uuid) to authenticated;

-- The function's own door to the link: service_role only, after it checked the caller itself.
create or replace function public.helloasso_credentials(p_event_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $fn$
  select jsonb_build_object('clientId', l.client_id, 'clientSecret', l.client_secret, 'orgSlug', l.org_slug, 'orgName', l.org_name)
  from private.helloasso_link l where l.event_id = p_event_id;
$fn$;

create or replace function public.helloasso_save(p_event_id uuid, p_user uuid, p_client_id text, p_client_secret text, p_org_slug text, p_org_name text)
returns void
language sql
security definer
set search_path = public
as $fn$
  insert into private.helloasso_link (event_id, client_id, client_secret, org_slug, org_name, connected_at, connected_by)
  values (p_event_id, p_client_id, p_client_secret, p_org_slug, p_org_name, now(), p_user)
  on conflict (event_id) do update set client_id = excluded.client_id, client_secret = excluded.client_secret,
    org_slug = excluded.org_slug, org_name = excluded.org_name, connected_at = now(), connected_by = excluded.connected_by;
$fn$;

create or replace function public.helloasso_synced(p_event_id uuid, p_note text)
returns void
language sql
security definer
set search_path = public
as $fn$
  update private.helloasso_link set last_sync_at = now(), last_sync_note = coalesce(p_note, '') where event_id = p_event_id;
$fn$;

revoke all on function public.helloasso_credentials(uuid) from public, anon, authenticated;
revoke all on function public.helloasso_save(uuid, uuid, text, text, text, text) from public, anon, authenticated;
revoke all on function public.helloasso_synced(uuid, text) from public, anon, authenticated;
grant execute on function public.helloasso_credentials(uuid) to service_role;
grant execute on function public.helloasso_save(uuid, uuid, text, text, text, text) to service_role;
grant execute on function public.helloasso_synced(uuid, text) to service_role;

-- The HelloAsso forms the régie linked to the event (a billetterie, a tombola apart...).
create table if not exists sale_form (
  event_id  uuid not null references event(id) on delete cascade,
  form_type text not null,
  form_slug text not null,
  title     text not null default '',
  primary key (event_id, form_type, form_slug)
);

-- One edition of the event whose sales are kept: 'courante' is this event's own HelloAsso, the
-- others are past editions imported from a CSV. `event_date` is when that edition began: the
-- curves are laid on « J-n » from it.
create table if not exists sale_edition (
  event_id    uuid not null references event(id) on delete cascade,
  edition     text not null check (btrim(edition) <> ''),
  label       text not null default '',
  event_date  timestamptz not null,
  imported_at timestamptz not null default now(),
  -- The question that holds the participants' postal code ('' for none). Migration 80.
  origin_question text not null default '',
  primary key (event_id, edition)
);

-- One thing sold: a ticket, an option on it, or a gift. No name, no address.
create table if not exists sale_item (
  event_id     uuid not null references event(id) on delete cascade,
  edition      text not null,
  item_id      text not null,
  sold_at      timestamptz not null,
  name         text not null default '',
  kind         text not null check (kind in ('billet', 'option', 'don')),
  -- 'ok' or 'annule': a cancelled or refunded sale is kept, and never counted.
  state        text not null check (state in ('ok', 'annule')),
  amount_cents int not null default 0,
  primary key (event_id, edition, item_id),
  foreign key (event_id, edition) references sale_edition(event_id, edition) on delete cascade
);

create index if not exists sale_item_edition_idx on sale_item (event_id, edition, sold_at);

-- The curves the régie draws (« Carton plein », « Soirée », « Tombola »...), and which tariff or
-- option counts on which. A name no curve claims is not counted. « Tous les billets » is drawn by
-- the page itself, the sum of the curves of billets.
create table if not exists sale_curve (
  event_id   uuid not null references event(id) on delete cascade,
  key        text not null,
  label      text not null default '',
  sort_order int not null default 0,
  -- Counted in « Tous les billets » (false for a tombola sold as a ticket).
  in_total   boolean not null default true,
  -- A background tint for the chart, a palette key ('' for none). Migration 76.
  color      text not null default '',
  primary key (event_id, key)
);

create table if not exists sale_mapping (
  event_id  uuid not null references event(id) on delete cascade,
  item_name text not null,
  curve_key text,
  -- How many places one sale of this name counts for (a pass for two: 2). Migration 76.
  weight    int not null default 1 constraint sale_mapping_weight_range check (weight between 1 and 50),
  primary key (event_id, item_name)
);

-- D'où viennent les participants (migration 80): per edition, one row per distinct answer to the
-- postal question and how many tickets gave it. No ticket id, no date, no name.
create table if not exists sale_origin (
  event_id uuid not null references event(id) on delete cascade,
  edition  text not null,
  answer   text not null check (btrim(answer) <> '' and length(answer) <= 60),
  count    int not null check (count > 0),
  primary key (event_id, edition, answer),
  foreign key (event_id, edition) references sale_edition(event_id, edition) on delete cascade
);

alter table sale_form enable row level security;
alter table sale_edition enable row level security;
alter table sale_item enable row level security;
alter table sale_curve enable row level security;
alter table sale_mapping enable row level security;
alter table sale_origin enable row level security;

do $sales$
declare
  t text;
begin
  foreach t in array array['sale_form', 'sale_edition', 'sale_item', 'sale_curve', 'sale_mapping', 'sale_origin'] loop
    execute format('drop policy if exists %I on public.%I', t || '_member_read', t);
    execute format('drop policy if exists %I on public.%I', t || '_member_write', t);
    execute format('create policy %I on public.%I for select to authenticated using (event_id in (select private.readable_events()))', t || '_member_read', t);
    execute format('create policy %I on public.%I for all to authenticated using (event_id in (select private.writable_events())) with check (event_id in (select private.writable_events()))', t || '_member_write', t);
    execute format('revoke all on table public.%I from anon', t);
  end loop;
end;
$sales$;

-- ---------------------------------------------------------------------------
-- Accueil spécifique, 2026-11-18 (migration 77): tarifs à justifier and accessibility, from
-- HelloAsso. The first buyer personal data kept; see the migration for why and how long.
-- ---------------------------------------------------------------------------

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
  -- One line: db-check reads any line of a create table opening with a word as a column.
  constraint special_guest_sizes check (length(first_name) <= 200 and length(last_name) <= 200 and length(email) <= 320 and length(tariff) <= 300 and length(access_answer) <= 4000 and length(note) <= 4000)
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


-- ---------------------------------------------------------------------------
-- Le Budget, 2026-11-19 (migration 78): one row per line, piece, person, article, caisse.
-- Régie only. See db/migrations/2026-11-19_budget.sql for the why.
-- ---------------------------------------------------------------------------

create table if not exists budget_item (
  event_id   uuid not null references event(id) on delete cascade,
  -- 'settings', 'line', 'piece', 'scenario', 'tarif', 'staff', 'staff_pole', 'profile',
  -- 'fonction', 'artist', 'merch', 'caisse'. Free text on purpose: a new kind needs no migration.
  kind       text not null,
  item_id    text not null,
  data       jsonb not null default '{}'::jsonb,
  sort_order int not null default 0,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  primary key (event_id, kind, item_id),
  constraint budget_item_kind_size check (length(kind) <= 40 and length(item_id) <= 80),
  -- A row is a line or a person, never a file: 64 KB is far above any of them.
  constraint budget_item_data_size check (pg_column_size(data) <= 65536)
);

create index if not exists budget_item_event on budget_item (event_id, kind);

alter table budget_item enable row level security;

drop policy if exists budget_item_regie_select on budget_item;
drop policy if exists budget_item_regie_insert on budget_item;
drop policy if exists budget_item_regie_update on budget_item;
drop policy if exists budget_item_regie_delete on budget_item;
create policy budget_item_regie_select on budget_item for select to authenticated
  using (event_id in (select private.writable_events()));
create policy budget_item_regie_insert on budget_item for insert to authenticated
  with check (event_id in (select private.writable_events()));
create policy budget_item_regie_update on budget_item for update to authenticated
  using (event_id in (select private.writable_events()))
  with check (event_id in (select private.writable_events()));
create policy budget_item_regie_delete on budget_item for delete to authenticated
  using (event_id in (select private.writable_events()));

grant select, insert, update, delete on budget_item to authenticated;

-- Who touched a row last, and when: stamped here so a browser cannot lie about it.
create or replace function private.budget_item_stamp()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end;
$fn$;

revoke all on function private.budget_item_stamp() from public, anon, authenticated;

drop trigger if exists budget_item_stamp on budget_item;
create trigger budget_item_stamp before insert or update on budget_item
  for each row execute function private.budget_item_stamp();

-- ---------------------------------------------------------------------------
-- The proofs
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('budget', 'budget', false, 10485760,
        array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists budget_regie_select on storage.objects;
drop policy if exists budget_regie_insert on storage.objects;
drop policy if exists budget_regie_update on storage.objects;
drop policy if exists budget_regie_delete on storage.objects;
create policy budget_regie_select on storage.objects for select to authenticated
  using (bucket_id = 'budget' and (storage.foldername(name))[1] in (select e::text from private.writable_events() e));
create policy budget_regie_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'budget' and (storage.foldername(name))[1] in (select e::text from private.writable_events() e));
create policy budget_regie_update on storage.objects for update to authenticated
  using (bucket_id = 'budget' and (storage.foldername(name))[1] in (select e::text from private.writable_events() e))
  with check (bucket_id = 'budget' and (storage.foldername(name))[1] in (select e::text from private.writable_events() e));
create policy budget_regie_delete on storage.objects for delete to authenticated
  using (bucket_id = 'budget' and (storage.foldername(name))[1] in (select e::text from private.writable_events() e));

-- ---------------------------------------------------------------------------
-- La compta de l'association, 2026-11-22 (migration 81): association, members, events attached,
-- compta_item (accounts, statements, bank lines, projects), the trésorier on the events' budgets.
-- ---------------------------------------------------------------------------
-- ---------------------------------------------------------------------------
-- 1. The association, its members, its events
-- ---------------------------------------------------------------------------

create table if not exists association (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(btrim(name)) between 1 and 120),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null
);

create table if not exists association_member (
  association_id uuid not null references association(id) on delete cascade,
  user_id        uuid not null references auth.users(id) on delete cascade,
  role           text not null check (role in ('tresorier', 'bureau')),
  added_at       timestamptz not null default now(),
  added_by       uuid references auth.users(id) on delete set null,
  primary key (association_id, user_id)
);
create index if not exists association_member_user_idx on association_member (user_id);

alter table event add column if not exists association_id uuid references association(id) on delete set null;
create index if not exists event_association_idx on event (association_id) where association_id is not null;

alter table association enable row level security;
alter table association_member enable row level security;

create or replace function private.member_associations()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $fn$
  select m.association_id from public.association_member m where m.user_id = auth.uid() and private.mfa_ok();
$fn$;

create or replace function private.treasurer_associations()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $fn$
  select m.association_id from public.association_member m
  where m.user_id = auth.uid() and m.role = 'tresorier' and private.mfa_ok();
$fn$;

-- The events whose budget a trésorier may write: those of their associations.
create or replace function private.treasury_events()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $fn$
  select e.id from public.event e where e.association_id in (select private.treasurer_associations());
$fn$;

revoke all on function private.member_associations() from public, anon;
revoke all on function private.treasurer_associations() from public, anon;
revoke all on function private.treasury_events() from public, anon;
grant execute on function private.member_associations() to authenticated;
grant execute on function private.treasurer_associations() to authenticated;
grant execute on function private.treasury_events() to authenticated;

drop policy if exists association_member_select on association;
create policy association_member_select on association for select to authenticated
  using (id in (select private.member_associations()));
grant select on association to authenticated;

drop policy if exists association_member_select on association_member;
create policy association_member_select on association_member for select to authenticated
  using (association_id in (select private.member_associations()));
grant select on association_member to authenticated;

-- ---------------------------------------------------------------------------
-- 2. The compta rows
-- ---------------------------------------------------------------------------

create table if not exists compta_item (
  association_id uuid not null references association(id) on delete cascade,
  -- 'account', 'statement', 'bank_line', 'project'. Free text: a new kind needs no migration.
  kind       text not null,
  item_id    text not null,
  -- The event a bank line is matched or classified to, so that event's régie can read it.
  event_id   uuid references event(id) on delete set null,
  data       jsonb not null default '{}'::jsonb,
  sort_order int not null default 0,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  primary key (association_id, kind, item_id),
  constraint compta_item_kind_size check (length(kind) <= 40 and length(item_id) <= 80),
  constraint compta_item_data_size check (pg_column_size(data) <= 65536)
);

create index if not exists compta_item_assoc on compta_item (association_id, kind);
create index if not exists compta_item_event on compta_item (event_id) where event_id is not null;

alter table compta_item enable row level security;

drop policy if exists compta_item_select on compta_item;
drop policy if exists compta_item_insert on compta_item;
drop policy if exists compta_item_update on compta_item;
drop policy if exists compta_item_delete on compta_item;
create policy compta_item_select on compta_item for select to authenticated
  using (association_id in (select private.member_associations())
         or event_id in (select private.writable_events()));
create policy compta_item_insert on compta_item for insert to authenticated
  with check (association_id in (select private.treasurer_associations()));
create policy compta_item_update on compta_item for update to authenticated
  using (association_id in (select private.treasurer_associations()))
  with check (association_id in (select private.treasurer_associations()));
create policy compta_item_delete on compta_item for delete to authenticated
  using (association_id in (select private.treasurer_associations()));

grant select, insert, update, delete on compta_item to authenticated;

-- Same stamp as the budget: who touched a row last, and when, set by the base.
drop trigger if exists compta_item_stamp on compta_item;
create trigger compta_item_stamp before insert or update on compta_item
  for each row execute function private.budget_item_stamp();

-- ---------------------------------------------------------------------------
-- 3. A trésorier writes the budget of the association's events
-- ---------------------------------------------------------------------------
-- Permissive policies add up: the régie keeps its own, the trésorier gets these. Only the
-- budget, never the planning: a trésorier who is not in the event's régie sees no volunteer.

drop policy if exists budget_item_tresorier_select on budget_item;
drop policy if exists budget_item_tresorier_insert on budget_item;
drop policy if exists budget_item_tresorier_update on budget_item;
drop policy if exists budget_item_tresorier_delete on budget_item;
create policy budget_item_tresorier_select on budget_item for select to authenticated
  using (event_id in (select private.treasury_events()));
create policy budget_item_tresorier_insert on budget_item for insert to authenticated
  with check (event_id in (select private.treasury_events()));
create policy budget_item_tresorier_update on budget_item for update to authenticated
  using (event_id in (select private.treasury_events()))
  with check (event_id in (select private.treasury_events()));
create policy budget_item_tresorier_delete on budget_item for delete to authenticated
  using (event_id in (select private.treasury_events()));

-- ---------------------------------------------------------------------------
-- 4. The RPCs
-- ---------------------------------------------------------------------------

-- The associations of the caller, with the caller's role: the event list shows them.
create or replace function public.my_associations()
returns table (id uuid, name text, role text)
language sql
stable
security definer
set search_path = public
as $fn$
  select a.id, a.name, m.role
  from association a
  join association_member m on m.association_id = a.id
  where m.user_id = auth.uid() and private.mfa_ok()
  order by a.name;
$fn$;

-- The events of an association, for any of its members (a bureau member may be in no event).
create or replace function public.association_events(p_association uuid)
returns table (id uuid, name text, starts_at text)
language sql
stable
security definer
set search_path = public
as $fn$
  select e.id, e.name, as_iso(e.starts_at)
  from event e
  where e.association_id = p_association
    and p_association in (select private.member_associations())
  order by e.starts_at desc;
$fn$;

-- The first trésorier creates the association and attaches events they administer.
create or replace function public.create_association(p_name text, p_event_ids uuid[])
returns uuid
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_id uuid;
  v_event uuid;
begin
  if auth.uid() is null or not private.mfa_ok() then
    raise exception 'create_association: connexion requise';
  end if;
  if length(btrim(coalesce(p_name, ''))) = 0 then
    raise exception 'create_association: le nom de l''association est vide';
  end if;
  foreach v_event in array coalesce(p_event_ids, '{}'::uuid[]) loop
    if not coalesce(v_event in (select private.admin_events()), false) then
      raise exception 'create_association: seule l''administration d''un événement peut le rattacher';
    end if;
  end loop;
  insert into association (name, created_by) values (btrim(p_name), auth.uid()) returning id into v_id;
  insert into association_member (association_id, user_id, role, added_by) values (v_id, auth.uid(), 'tresorier', auth.uid());
  update event set association_id = v_id where id = any(coalesce(p_event_ids, '{}'::uuid[])) and association_id is null;
  return v_id;
end;
$fn$;

create or replace function public.rename_association(p_association uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = public
as $fn$
begin
  if not coalesce(p_association in (select private.treasurer_associations()), false) then
    raise exception 'rename_association: réservé à la trésorerie de l''association';
  end if;
  if length(btrim(coalesce(p_name, ''))) = 0 then
    raise exception 'rename_association: le nom est vide';
  end if;
  update association set name = btrim(p_name) where id = p_association;
end;
$fn$;

-- Attach (or detach) an event: trésorier of the association AND administration of the event.
create or replace function public.attach_event(p_association uuid, p_event uuid, p_attach boolean)
returns void
language plpgsql
security definer
set search_path = public
as $fn$
begin
  if not coalesce(p_association in (select private.treasurer_associations()), false) then
    raise exception 'attach_event: réservé à la trésorerie de l''association';
  end if;
  if not coalesce(p_event in (select private.admin_events()), false) then
    raise exception 'attach_event: il faut aussi être dans l''administration de l''événement';
  end if;
  if p_attach then
    update event set association_id = p_association where id = p_event and association_id is null;
    if not found then
      raise exception 'attach_event: cet événement appartient déjà à une association';
    end if;
  else
    update event set association_id = null where id = p_event and association_id = p_association;
  end if;
end;
$fn$;

create or replace function public.list_association_members(p_association uuid)
returns table (user_id uuid, email text, role text, added_at text, is_me boolean, last_sign_in text)
language sql
stable
security definer
set search_path = public
as $fn$
  select m.user_id, u.email::text, m.role, as_iso(m.added_at), m.user_id = auth.uid(), as_iso(u.last_sign_in_at)
  from association_member m
  join auth.users u on u.id = m.user_id
  where m.association_id = p_association
    and p_association in (select private.member_associations())
  order by m.role desc, u.email;
$fn$;

-- An EXISTING account only, in this step: `inconnu` otherwise (the screen says how to proceed).
create or replace function public.add_association_member(p_association uuid, p_email text, p_role text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_user uuid;
  v_role text;
begin
  if not coalesce(p_association in (select private.treasurer_associations()), false) then
    raise exception 'add_association_member: réservé à la trésorerie de l''association';
  end if;
  if p_role not in ('tresorier', 'bureau') then
    raise exception 'add_association_member: rôle inconnu %', p_role;
  end if;
  select u.id into v_user from auth.users u where lower(u.email) = lower(btrim(coalesce(p_email, ''))) limit 1;
  if v_user is null then
    return jsonb_build_object('ok', false, 'reason', 'inconnu');
  end if;
  select m.role into v_role from association_member m where m.association_id = p_association and m.user_id = v_user;
  if v_role is not null then
    return jsonb_build_object('ok', true, 'status', 'deja', 'role', v_role);
  end if;
  insert into association_member (association_id, user_id, role, added_by) values (p_association, v_user, p_role, auth.uid());
  return jsonb_build_object('ok', true, 'status', 'ajoute', 'role', p_role);
end;
$fn$;

create or replace function public.set_association_member_role(p_association uuid, p_user_id uuid, p_role text)
returns void
language plpgsql
security definer
set search_path = public
as $fn$
begin
  if not coalesce(p_association in (select private.treasurer_associations()), false) then
    raise exception 'set_association_member_role: réservé à la trésorerie de l''association';
  end if;
  if p_role not in ('tresorier', 'bureau') then
    raise exception 'set_association_member_role: rôle inconnu %', p_role;
  end if;
  perform 1 from association where id = p_association for update;
  if p_role <> 'tresorier'
     and (select role from association_member where association_id = p_association and user_id = p_user_id) = 'tresorier'
     and (select count(*) from association_member where association_id = p_association and role = 'tresorier') <= 1 then
    raise exception 'set_association_member_role: l''association doit garder au moins une personne à la trésorerie';
  end if;
  update association_member set role = p_role where association_id = p_association and user_id = p_user_id;
  if not found then
    raise exception 'set_association_member_role: cette personne n''est pas membre';
  end if;
end;
$fn$;

create or replace function public.remove_association_member(p_association uuid, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $fn$
begin
  if not coalesce(p_association in (select private.treasurer_associations()), false) then
    raise exception 'remove_association_member: réservé à la trésorerie de l''association';
  end if;
  perform 1 from association where id = p_association for update;
  if (select role from association_member where association_id = p_association and user_id = p_user_id) = 'tresorier'
     and (select count(*) from association_member where association_id = p_association and role = 'tresorier') <= 1 then
    raise exception 'remove_association_member: l''association doit garder au moins une personne à la trésorerie';
  end if;
  delete from association_member where association_id = p_association and user_id = p_user_id;
end;
$fn$;

revoke all on function public.my_associations() from public, anon;
revoke all on function public.association_events(uuid) from public, anon;
revoke all on function public.create_association(text, uuid[]) from public, anon;
revoke all on function public.rename_association(uuid, text) from public, anon;
revoke all on function public.attach_event(uuid, uuid, boolean) from public, anon;
revoke all on function public.list_association_members(uuid) from public, anon;
revoke all on function public.add_association_member(uuid, text, text) from public, anon;
revoke all on function public.set_association_member_role(uuid, uuid, text) from public, anon;
revoke all on function public.remove_association_member(uuid, uuid) from public, anon;
grant execute on function public.my_associations() to authenticated;
grant execute on function public.association_events(uuid) to authenticated;
grant execute on function public.create_association(text, uuid[]) to authenticated;
grant execute on function public.rename_association(uuid, text) to authenticated;
grant execute on function public.attach_event(uuid, uuid, boolean) to authenticated;
grant execute on function public.list_association_members(uuid) to authenticated;
grant execute on function public.add_association_member(uuid, text, text) to authenticated;
grant execute on function public.set_association_member_role(uuid, uuid, text) to authenticated;
grant execute on function public.remove_association_member(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- La compta de l'association, étape 2 (migration 82): the bucket `compta` for the proofs of the
-- lines classified to a project, and the trésorerie's access to the events' proofs.
-- ---------------------------------------------------------------------------


insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('compta', 'compta', false, 10485760,
        array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists compta_member_select on storage.objects;
drop policy if exists compta_tresorier_insert on storage.objects;
drop policy if exists compta_tresorier_update on storage.objects;
drop policy if exists compta_tresorier_delete on storage.objects;
create policy compta_member_select on storage.objects for select to authenticated
  using (bucket_id = 'compta' and (storage.foldername(name))[1] in (select a::text from private.member_associations() a));
create policy compta_tresorier_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'compta' and (storage.foldername(name))[1] in (select a::text from private.treasurer_associations() a));
create policy compta_tresorier_update on storage.objects for update to authenticated
  using (bucket_id = 'compta' and (storage.foldername(name))[1] in (select a::text from private.treasurer_associations() a))
  with check (bucket_id = 'compta' and (storage.foldername(name))[1] in (select a::text from private.treasurer_associations() a));
create policy compta_tresorier_delete on storage.objects for delete to authenticated
  using (bucket_id = 'compta' and (storage.foldername(name))[1] in (select a::text from private.treasurer_associations() a));

drop policy if exists budget_tresorier_select on storage.objects;
drop policy if exists budget_tresorier_insert on storage.objects;
drop policy if exists budget_tresorier_update on storage.objects;
drop policy if exists budget_tresorier_delete on storage.objects;
create policy budget_tresorier_select on storage.objects for select to authenticated
  using (bucket_id = 'budget' and (storage.foldername(name))[1] in (select e::text from private.treasury_events() e));
create policy budget_tresorier_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'budget' and (storage.foldername(name))[1] in (select e::text from private.treasury_events() e));
create policy budget_tresorier_update on storage.objects for update to authenticated
  using (bucket_id = 'budget' and (storage.foldername(name))[1] in (select e::text from private.treasury_events() e))
  with check (bucket_id = 'budget' and (storage.foldername(name))[1] in (select e::text from private.treasury_events() e));
create policy budget_tresorier_delete on storage.objects for delete to authenticated
  using (bucket_id = 'budget' and (storage.foldername(name))[1] in (select e::text from private.treasury_events() e));

-- Migration 83 (2026-11-24): see db/migrations/2026-11-24_compta_live.sql.
do $live$
begin
  if to_regclass('realtime.messages') is null then
    raise notice 'Pas de realtime.messages ici: canal temps réel non configuré.';
    return;
  end if;

  execute 'drop policy if exists compta_live_member_read on realtime.messages';
  execute $p$
    create policy compta_live_member_read on realtime.messages
      for select to authenticated
      using (
        realtime.topic() like 'compta:%'
        and substr(realtime.topic(), 8) in (select a::text from private.member_associations() a)
      )
  $p$;

  execute 'drop policy if exists compta_live_member_write on realtime.messages';
  execute $p$
    create policy compta_live_member_write on realtime.messages
      for insert to authenticated
      with check (
        realtime.topic() like 'compta:%'
        and substr(realtime.topic(), 8) in (select a::text from private.member_associations() a)
      )
  $p$;
end
$live$;
