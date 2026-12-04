---
name: project-data-rules
description: "The data invariants and important design choices: time in decimal hours, keys, proposals, corrections that survive re-imports, display names, codes, people kinds, erasure and retention, Loto mode."
metadata:
  type: project
---

- **Time is decimal hours from the event start** (`startISO` is the only anchor). Real dates
  appear only at display and export. Exception on purpose: meal services are real dates and clock
  hours, because a meal is « at noon », and a service shared by two moments is one service.
- **Keys, not uuids, in the plan document.** Every entity carries a readable `key` (slug); every
  reference in a saved plan resolves through it. The uuid exists for Postgres only.
- **Tier 1 / tier 2 issues** (`validate.ts`): tier 1 is red (illegal), tier 2 is reported. Which
  rules block and every solver weight are per event (Réglages avancés, `Plan.constraints`). The UI
  never reimplements a rule: it asks `isLegal` / `blockersFor`, the same rules the solver obeys.
- **Proposals are decisions, not lines.** `groupProposals` cuts a batch into self-contained
  decisions; accepting one takes its prerequisites. The dependency is directed. The solver seed
  derives from the plan, so the same plan always gives the same result. Locked places never move.
- **Re-imports.** People are matched by identity (email first); a field is rewritten only when
  the raw form answer behind it changed (`formAnswers`), so a correction by hand survives. Free
  text answers are interpreted and what is unsure goes to « À régler » before applying.
- **Column binding is by keywords, tested against traps.** A reference form's export with
  decoy questions lives in `tools/src/csv.ts` and `import.test.ts`; a column that never once
  parses is reported as wrongly bound. Per-event overrides: the form mapping card.
- **Display names**: the short label grows only as far as needed to tell two people apart
  (`tools/src/display.ts`, computed once; the base reads `volunteer.display_name`). A nickname
  replaces the first name on grids only, never on identity lists.
- **Staff answers are presences, bénévole answers are availabilities.** A Staff declaration
  writes boxes on the phases; a bénévole stays in « Disponibles » until placed. A box that
  contradicts an answer turns red; nothing is moved.
- **One access code per person**, kept across status changes (bénévole, Staff, Responsable).
  Codes are drawn with Web Crypto. The personal page removes the code from the address bar and
  keeps it in localStorage. A Responsable's page shows only their poles; nobody reads others'
  codes.
- **Meals**: the régie's ticks are stored only where they disagree with the computation
  (`MealChoice`), so a moved créneau does not freeze yesterday's count.
- **Erasure and retention.** « Effacer cette personne » removes them from the plan, tombstones
  them in every saved version and the journal, deletes mails, answers, photos. A nightly job
  (`private.apply_retention`, pg_cron) purges personal data a set time after the event.
- **Mode Loto Tekno** (`Plan.lotoMode`, off for a new event): shows and counts the loto parts of
  the Budget (cartons, lots, loto gauge and bar basket). Off, a tarif is treated as entry only;
  what was typed is kept.
- **New budgets ship no organisation's figures**: envelopes, rates and gauges start at 0.
