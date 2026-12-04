# CLAUDE.md

Guidance for Claude Code (and any AI assistant) working in this repository.

## What this project is

**Aya Régie** is a free (AGPL-3.0-or-later) event production tool published by the Aya Atma
association: volunteer recruitment and planning with an automatic filler, set-up and tear-down,
Staff and pole leaders, catering, artists, ticketing, follow-up mails, budget and accounts. React +
Vite in the browser, Supabase behind it. Start with `.claude/memory/MEMORY.md`, then
`project_overview.md`; `docs/` is the user and maintainer documentation (French).

## Ground rules

- **This repository is public.** Never write into a tracked file a secret, a host or account
  name, a real person's name or contact, a real form, real figures of an organisation (budget,
  pay, sales), a real event's date or place, or a description of how an organisation works
  internally. Test data is fictional. This applies to code comments, tests, fixtures, docs and
  notes alike.
- **French is the product language**; code, identifiers, comments and notes are English. No em
  dash in user-facing text; gender-neutral French. See `.claude/memory/feedback_conventions.md`.
- **The tool runs against real events with real people.** Never write code that silently drops
  or reassigns a person. A change to an existing assignment is a proposal the régie validates.
- **Keep the docs in step**: a change of behaviour, setting, secret, setup step or command
  updates `docs/` (and `README.md` when it is user-visible) in the same change.

## Private notes (maintainers of a real deployment)

An organisation running the tool keeps its own notes (decisions about its events, its people,
its accounts, its deployment state) in a **private repository cloned beside this one**. For Aya
Atma it is `ayaatma/aya-regie-interne`, cloned as `../aya-regie-interne`.

At the start of a session:

1. If `../aya-regie-interne/` exists, read its `memory/MEMORY.md` and the notes relevant to the
   task. They complement the public notes for that organisation's work. Anything
   organisation-specific you learn or decide is written **there**, never in this repository.
2. If it does not exist and the user looks like a maintainer of that organisation (for example
   the git remote is `ayaatma/aya-regie` and they push to it), tell them once that the private
   notes are missing and how to get them:
   `gh repo clone ayaatma/aya-regie-interne ../aya-regie-interne`. Then carry on without them.
3. Anyone else may do the same with their own private notes repository: we recommend it.

The commit guard reads the forbidden expressions from that private folder:
`git config core.hooksPath .githooks` once per clone, and never bypass the hook with
`--no-verify`. `node tools/scripts/pre-commit-guard.cjs --all` audits every tracked file.

## Working on the code

- **Pull requests.** Work on a branch and open a pull request against `main` with `gh pr create`
  (see `CONTRIBUTING.md` for the checklist and the description template). A maintainer's private
  notes may allow direct commits to `main` for that maintainer.
- **Before a pull request**, all green: `cd tools && npm test && npm run typecheck &&
  npm run sql-check && npm run schema-check`, then `cd app && npm test && npm run typecheck`.
  Run `npm run fixture -- --all` in `tools/` first if fixtures may have changed.
- **Maintainers: check open pull requests** (`gh pr list`) at the start of a work session, tell
  the user what is waiting, and review when asked. Never merge without the user's go.
- **End every piece of work by saying** whether a migration and / or a deploy is needed, and in
  which order (base, then front, then changed functions).
- A new field in the plan follows the procedure in `docs/developpement.md` (PLAN_FORMAT bump,
  normaliser default, schema, migration). Read `.claude/memory/project_architecture.md` first.

## Notes in `.claude/memory/`

Public, technical, one fact or topic per file, YAML frontmatter (`name`, `description`,
`metadata.type`), one line each in `MEMORY.md`, cross-links as `[[kebab-case-name]]`. Update the
relevant note when a design decision or a limit is found. Nothing organisation-specific.
