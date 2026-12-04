---
name: project-limits
description: "Known limits and traps that cost time before: Supabase Auth Site URL, SMTP port, HelloAsso firewall, pooler strings, free plan, schema not idempotent, parsers tied to one format, CSP, Git Bash paths, test hangs, fixtures, date-dependent tests."
metadata:
  type: project
---

**Supabase**
- **Site URL**: Supabase checks a login link's return address against the Redirect URLs and,
  when it does not match, silently substitutes the Site URL. A wrong Site URL (missing `https://`,
  stray `www.`) gives « requested path is invalid » with no code at fault. The login screen
  prints the address it asked for, to compare.
- The built-in mail service sends a few mails an hour for the whole project: custom SMTP is
  required. Edge Functions can only reach SMTP on **port 465** (25 and 587 are blocked).
- Migrations need the **Session pooler** string (port 5432, copied whole: the host
  `aws-<n>-<region>.pooler.supabase.com` cannot be guessed); the transaction pooler (6543) is
  refused because a migration must be one transaction.
- `db/schema.sql` is not idempotent: it installs on an empty base only.
- Free plan: no point-in-time recovery (hence `npm run backup`), a project idle for a week is
  paused.
- A lost MFA device without a second one: remove the factor in Authentication > Users.

**External services**
- HelloAsso's firewall may refuse Supabase's data centres (403 « Attention Required! » while
  the keys are fine). The function then goes through `server/helloasso-relay.php` on the web
  host (`npm run relay-deploy`). HelloAsso also answers 400 to an unknown User-Agent.
- Nominatim / OSRM (car trip distances) are public, keyless, rate-limited: fine for a few dozen
  trips, not for anything automatic.
- The bank statement reader (`app/src/compta/statementPdf.ts`) knows one layout (Crédit Mutuel)
  and refuses any statement whose lines do not add up to its balances. Other banks: contribution
  welcome.
- `npm run budget-sync` reads a budget workbook of one particular shape; adapt it for another.
- HelloAsso asks a « number » question by dropping leading zeros: « 01000 » arrives as « 1000 »;
  `tools/src/origins.ts` handles it.

**Build, tests, machine**
- Tests use `node --test`; a failing assertion without message can freeze the runner: run one
  file with a `timeout` to find it.
- App screen tests read `app/public/fixtures/` (generated, untracked): run
  `npm run fixture -- --all` in `tools/` after any fixture-related change.
- Avoid tests that depend on today's date (`EMPTY_FACTS.eventStartISO` is « now »): pin dates.
- Under Git Bash on Windows, prefix commands taking a remote path with `MSYS_NO_PATHCONV=1`.
- `npm run deploy` never deletes a file it did not put there and stops on a missing folder:
  run `--dry-run` first.
- Supabase CLI v3: `--remote=<ref>`, not the deprecated `--project-ref`; in a non-interactive
  agent session production changes need `--yes`.
