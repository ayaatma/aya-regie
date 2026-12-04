---
name: project-architecture
description: "How the code is laid out and why: engine in the browser, whole-plan saves guarded by PLAN_FORMAT, schema.sql mirroring migrations, row-level budget and accounts, realtime channels, Edge Functions and their CORS secret."
metadata:
  type: project
---

## Packages

- `tools/src/`: the **engine** (pure TypeScript: model, validation, solver, import, catering,
  ticketing...) plus every command-line tool (`*-cli.ts`, one npm script each). See
  [[project-engine-api]].
- `app/src/`: the React UI. It imports the engine through **one barrel**, `app/src/engine.ts`;
  no screen imports `tools/src` directly.
- `db/schema.sql` + `db/migrations/`: the Postgres schema (Supabase).
- `supabase/functions/<name>/`: Edge Functions (Deno), `core.ts` pure and tested from
  `tools/src/*.test.ts`, `index.ts` for HTTP; `_shared/cors.ts` shared.
- `server/helloasso-relay.php`: a relay for one external API (see [[project-limits]]).
- `docs/`: user and maintainer documentation in French. Keep it in step with the code.

## The engine runs in the browser

`validate(plan)` costs a few milliseconds, so the colours are recomputed on every edit, with no
debounce. The solver runs in a Web Worker. The server stores and protects; it computes nothing of
the planning.

## The planning is saved whole

`save_plan` → `private.write_plan_body` deletes the event's planning rows and rewrites them from
one JSON document; `public.load_plan` rebuilds that document. Both name every field explicitly,
so **a field forgotten in one of them vanishes at the next save, silently**. Guards:

- `PLAN_FORMAT` (`tools/src/plan.ts`) and `app_setting.min_plan_format`: every writer states its
  format, the base refuses an older one. A tab left open on an old build would otherwise strip
  the fields it does not know, for everybody. **Bump both in the same change as a new field.**
- `app/src/persistence/normalise.ts` gives every field its default, so an older plan opens.
- `npm run schema-check` proves every Plan field round-trips through the two functions.
- `load_plan`'s plan object is a `jsonb_build_object` that already holds 49 pairs (98 of the 100
  arguments Postgres allows); new keys go into the concatenated `|| jsonb_build_object(...)`.
- An optimistic lock (`event.version`) refuses a save over a newer version; the collaboration
  layer replays unsaved edits on the newer version instead of losing them.

The procedure for a new field is in `docs/developpement.md`.

## Schema and migrations

`db/schema.sql` is the **mirror of every migration**: a fresh base is installed from it by
`npm run install-db` (schema + ledger in one transaction). An existing base moves by
`npm run migrate -- --apply`: each file in one transaction with its ledger row, order from the
`-- migration-sequence: N` header. A migration that changes `load_plan` / `write_plan_body`
replaces them whole, copied from schema.sql. `migrate` remembers the hash of each applied file:
editing an applied migration shows as « applied but edited ».

## Budget and accounts are row-level

The Budget (`budget_item`: kind, item_id, jsonb data) and the association's accounts
(`compta_item`) are written row by row, never whole, with a history for undo / redo that re-reads
the rows before undoing (another member may have changed them). Proof files go to private
Storage buckets (`budget`, `compta`); photos to `photos`.

## Realtime

Private Supabase Realtime channels `plan:<event id>` and `compta:<association id>`: presence
(who is on which tab) and « something changed » notices. No data travels on the channel; readers
re-read under row level security. Without Realtime the tool still works.

## Edge Functions

`invite-member`, `send-mail`, `person-photo`, `sheet-csv`, `drive-photo`, `helloasso`. Each
checks the caller's token, then asks the database whether this caller may act on this event.
CORS: `_shared/cors.ts` reads the secret `ALLOWED_ORIGINS` on every call (localhost always
allowed; a fallback list when the secret is absent). Secrets and setup: `docs/supabase.md`.

## Hosting

Static files. `npm run deploy` (tools) builds and uploads over SFTP/FTPS with safety refusals,
and the build writes a `.htaccess` with the security headers (`app/security-headers.ts`). Any
other static host must reproduce those headers.
