---
name: project-security-model
description: "Who can read and write what, and the layers that enforce it: RLS per event, roles, MFA in the database, code attempt limit, CORS, CSP, secrets, backups. Check this before any access, function or schema change."
metadata:
  type: project
---

- **Row level security is the lock**, not the anon key (public by design) and not CORS. Every
  policy goes through `private.readable_events()` / `private.writable_events()`; roles per event
  in `event_member` (`admin` manages access, `regie` works). A new role changes those functions,
  not forty policies. Accounts of the association's books: `association_member`
  (`tresorier` writes, `bureau` reads).
- **Sign-ups are off.** Accounts are invited (`invite-member` checks the caller is `admin`).
- **MFA is enforced in the database**: `private.mfa_ok()` requires aal2 once a factor exists.
  Password minimum 12 (app and Supabase setting).
- **Anonymous access only through functions that filter in Postgres** with an access code
  (`get_volunteer_schedule`, `get_organiser_planning`, `answer_step`, `report_fiche_error`),
  behind `private.code_gate()`: 30 unknown codes in 15 minutes from one address blocks it.
- **Edge Functions** hold the only secrets (SMTP, Google service account, game API key, relay
  secret). The service role key never leaves Supabase. Never put a secret in a `VITE_` variable:
  Vite bundles it for the browser.
- **CSP** (`app/security-headers.ts`) lists every origin the browser may call. **A new external
  service called from the browser must be added there**, or it is blocked silently.
- **Checks after a change**: `npm run anon-check` (what the anon key really reaches),
  `npm run code-limit-check`, `npm run access-check`, `npm run db-check`, then Supabase
  Advisors > Security.
- **Backups** (`npm run backup`): every row, AES-256-GCM under a scrypt-derived passphrase,
  written outside the repository; restore only into another base. Storage files are not included.
- **The repository is public.** No secret, no host name, no real personal data, no real
  organisation data in any tracked file, notes included. See [[feedback-workflow]].
