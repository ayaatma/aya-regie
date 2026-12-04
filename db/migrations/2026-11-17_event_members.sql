-- migration-sequence: 66
-- Migration 2026-11-17: les accès par événement, un régisseur ne voit que les événements où il est invité.
--
-- WHY. Until now every policy read `to authenticated using (true)`: any account, invited for any
-- reason, saw and wrote every event, its people, its photos and its sending address. The régisseur,
-- 2026-11-17, before accounting data arrives: « faire en sorte qu'un régisseur puisse accéder
-- uniquement aux événements auxquels on l'a invité ». See .claude/memory/project_security_plan.md.
--
-- WHAT CHANGES.
--   event_member (event_id, user_id, role): who may open an event, and as what. Two roles:
--     admin  everything, plus inviting, changing and removing the event's members, and deleting it;
--     regie  everything on the event's content.
--   private.readable_events() / writable_events() / admin_events(): the events of the caller. EVERY
--     policy reads one of them, so a future role (lecture, tresorerie) changes three functions,
--     not forty policies. Security definer, so reading event_member from a policy on event_member
--     does not recurse.
--   Every policy of the public tables is replaced: a table with event_id checks it, a child table
--     checks its parent row (which is itself under RLS). The photos bucket checks the event folder
--     of the object, the live channel the event of its topic `plan:<event id>`.
--   create_plan becomes security definer: it creates the event AND makes its creator its admin in
--     one go, which an invoker cannot do (the new row is not readable before the member row exists).
--     No account may insert an event any other way.
--   delete_plan: admin only, and it says so instead of deleting nothing.
--   write_entitlements (security definer): checks the caller may write the event.
--   get_public_planning: no longer callable at all. Nothing calls it, and it handed every name of
--     an event to anyone holding its id.
--   list_event_members, add_event_member, set_event_member_role, remove_event_member: the Accès
--     card of Réglages. An event never loses its last admin.
--   is_regisseur(): for the edge functions that are not tied to one event (reading a Google Sheet,
--     a Drive photo): a signed-in account that is a member of nothing gets nothing from them.
--
-- NOBODY LOSES ACCESS. Every account that exists today becomes admin of every event that exists
-- today, which is exactly what they could do yesterday. Trimming that is then the régisseur's
-- decision, from Réglages > Accès.
--
-- APPLY AFTER 65. No plan format change: the plan document is untouched. Ships with its deploy
-- (the Accès card) and with the redeploy of the functions sheet-csv, drive-photo and invite-member.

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

create or replace function private.readable_events()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $fn$
  select m.event_id from public.event_member m where m.user_id = auth.uid();
$fn$;

create or replace function private.writable_events()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $fn$
  select m.event_id from public.event_member m
  where m.user_id = auth.uid() and m.role in ('admin', 'regie');
$fn$;

create or replace function private.admin_events()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $fn$
  select m.event_id from public.event_member m
  where m.user_id = auth.uid() and m.role = 'admin';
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
  if auth.uid() is null then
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
  select exists (select 1 from event_member m where m.user_id = auth.uid() and m.role in ('admin', 'regie'));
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
