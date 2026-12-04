# invite-member

Réglages > Accès: invites somebody onto one event, creating their account when they have none.
Why and how: `index.ts` (the order of the checks, the mail) and `core.ts` (the pure request
parsing, tested in `tools/src/invite-member.test.ts`).

Needs migration 66 (`db/migrations/2026-11-17_event_members.sql`): `add_event_member` is what
checks that the caller is admin of the event.

## Deploy

No secret to set: `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_URL` and `SUPABASE_ANON_KEY` are given to
every function by Supabase. From the repository root:

```
npx supabase functions deploy invite-member --remote=<ref>
```

JWT verification stays on (the default).

Until it is deployed, the Accès card still adds an address that already has an account (that part
is a plain database call), and says the function is missing for a new one.
