-- migration-sequence: 74
-- Migration 2026-11-17: les ventes HelloAsso et des éditions passées (Suivi > Ventes).
--
-- WHY. The régisseur, 2026-11-17: link the tool to HelloAsso, list the sales, draw them over time
-- against the past editions laid on J-n; the HelloAsso keys typed in the tool, one account per
-- event, never readable by another association.
--
-- WHAT CHANGES.
--   private.helloasso_link (keys, read by the function helloasso alone), public.can_write_event,
--   helloasso_status / helloasso_disconnect (régie), helloasso_credentials / helloasso_save /
--   helloasso_synced (service_role only). Tables sale_form, sale_edition, sale_item, sale_curve,
--   sale_mapping with the régie's policies. No personal data in any of them.
--
-- PEOPLE ALREADY IMPORTED: nothing about a person changes. No min_plan_format change.
--
-- APPLY AFTER 73. Idempotent.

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
  primary key (event_id, key)
);

create table if not exists sale_mapping (
  event_id  uuid not null references event(id) on delete cascade,
  item_name text not null,
  curve_key text,
  primary key (event_id, item_name)
);

alter table sale_form enable row level security;
alter table sale_edition enable row level security;
alter table sale_item enable row level security;
alter table sale_curve enable row level security;
alter table sale_mapping enable row level security;

do $sales$
declare
  t text;
begin
  foreach t in array array['sale_form', 'sale_edition', 'sale_item', 'sale_curve', 'sale_mapping'] loop
    execute format('drop policy if exists %I on public.%I', t || '_member_read', t);
    execute format('drop policy if exists %I on public.%I', t || '_member_write', t);
    execute format('create policy %I on public.%I for select to authenticated using (event_id in (select private.readable_events()))', t || '_member_read', t);
    execute format('create policy %I on public.%I for all to authenticated using (event_id in (select private.writable_events())) with check (event_id in (select private.writable_events()))', t || '_member_write', t);
    execute format('revoke all on table public.%I from anon', t);
  end loop;
end;
$sales$;
