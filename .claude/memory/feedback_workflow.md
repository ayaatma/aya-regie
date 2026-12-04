---
name: feedback-workflow
description: "How to work on this repository: private notes outside it, the commit guard, pull requests, tests before a PR, docs kept in step, migration and deploy order, diagnosing before fixing."
metadata:
  type: feedback
---

**Private information never enters this repository.** Organisation-specific notes (decisions
about a real event, real people, accounts, internal practices) live in a **private notes
repository cloned beside this one** (see `CLAUDE.md`). Public notes here stay technical.

**The commit guard**: `git config core.hooksPath .githooks` once per clone; the pre-commit hook
runs `tools/scripts/pre-commit-guard.cjs`, which reads a list of forbidden expressions from the
private notes folder when it exists. `node tools/scripts/pre-commit-guard.cjs --all` audits every
tracked file. Do not bypass it with `--no-verify`.

**Pull requests** (details in `CONTRIBUTING.md`): one topic per branch; before opening, both test
suites, both typechecks, `sql-check` and `schema-check`; update `docs/` and these notes when a
behaviour, a setting, a secret or a setup step changes; say in the description whether a
migration or a function deploy is needed. Maintainers check open pull requests at the start of a
work session and review them; nobody merges their own large change without a look.

**End every piece of work by saying** whether a migration and / or a deploy is needed, and in
which order: base first (`npm run migrate -- --apply`), then the front (`npm run deploy`), then
the functions that changed.

**Diagnose before fixing.** Reproduce and isolate a bug before shipping a fix for a plausible
theory (timing, cache, race); say when a diagnosis is unconfirmed. When a search for the exact
thing a user named finds nothing, ask; do not substitute the nearest thing found.

**Visual check**: `npm run shots` (in `app/`) renders every tab on the fixtures in both colour
schemes with headless Chrome, into `app/shots/` (ignored by git).

**Notes**: update the relevant note in `.claude/memory/` when real progress or a design decision
happens, and keep `MEMORY.md` as a one-line-per-note index.
