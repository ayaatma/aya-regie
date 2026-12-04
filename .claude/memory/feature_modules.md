---
name: feature-modules
description: "Map of the functional modules: where each lives in the code and the design choices that matter when changing it (planning, phases, import, people, personal page, mails, logistics, budget, accounts, sales, collaboration, history)."
metadata:
  type: project
---

**Planning (exploit)**: `app/src/screens/GridScreen.tsx`, `ProposalsScreen.tsx` (« Remplissage
Auto »), engine `validate.ts` / `solver.ts` / `proposals.ts`. One box per required person; red is
a box, never a person; a créneau-wide problem marks the créneau's border. Edit mode (🖍️) creates
and stretches créneaux; padlocks lock a place or a whole pole from the solver.

**Montage / démontage**: `PhaseGrid.tsx`, `tools/src/phase.ts`, `app/src/components/phaseAxis.ts`.
No créneaux: a bar is a person on their own hours; nights are not drawn (days are laid end to
end). One lane per person per pole (`laneRows.ts`). Phase « événements » became named créneaux of
the pole Général.

**Import**: `tools/src/import.ts` (binding, reading), `answers.ts` (free text), `reconcile.ts`
(what changed since last import; compile-time list of comparable fields), screens `ImportScreen`,
`ImportReview` (« À régler »), `FormMappingCard`, `SetupFromFormCard` (first import proposes the
event's settings). Google Sheets via the link or the `sheet-csv` function; any CSV works.

**People**: `PeopleScreen.tsx`, fiches in `app/src/components/*Fiche*`, edit mode per fiche,
statuses (inscription, validée, annulée, liste d'attente / Réserve), conversions bénévole ↔ Staff
keep the bénévole fiche (`Organiser.asVolunteer`). Binômes and refusals resolved by name with
explicit « C'est… / Ignorer » decisions.

**Personal page** (`/?code=`): `PersonalPage.tsx`, `VolunteerView.tsx`, `OrganiserView.tsx`.
Timeline, summary, practical info, own photo (`person-photo` function), follow-up questions.

**Mails**: `send-mail` function (SMTP, `mail_log`), templates per event with fields and
`{si}…{fin si}` blocks, follow-up steps (`Plan.applicationSteps`), per-event sending account
(`mail_account`, password sealed by the function), optional partner game number
(`{numero_jeu}`, `game.ts`).

**Logistics**: catering (`tools/src/catering.ts`, meals earned by hours on the exploit, eaten by
presence on the phases), ticketing and « Contreparties » (benefit rules per kind of person,
`benefits.ts`), clothing, magasin (equipment), teams, side activities, artists (fiches, travel
costs), trombinoscope and exports.

**Budget** (`app/src/budget/`): lines by poste, modes (fixed, quantity, percentage, linked to the
tool, scenario), pieces and encaissements under their line, scenarios with HelloAsso tarifs and a
sales trend, Staff envelopes and pay profiles, artist contracts, merch, lots (Mode Loto Tekno),
trésorerie by month, Soir J tills, bilan, notes de frais (.xlsx), bons de caisse for cash without
receipt. Undo / redo per row.

**Association accounts** (`app/src/compta/`): one level above events; bank accounts, PDF
statements, reconciliation proposals (`model.ts`: « sure » only with one candidate and a
confirming name or date), projects with analytic codes, workbook import (`ledger.ts`), result and
trésorerie, save points.

**Sales** (`app/src/sales/`, `tools/src/sales.ts`, `origins.ts`): HelloAsso forms copied into
`sale_item` without personal data; curves defined by the régie across editions; participants'
origin map from a postal code question.

**Collaboration and history**: presence and live refresh (`components/Collaboration.tsx`),
replay of unsaved edits on a newer version, versions with checkpoints and restore
(`HistoryScreen.tsx`), journal of who did what.

**Small things worth knowing**: `Successes.tsx` (a short celebration on milestones),
`SourceLink.tsx` (the AGPL source link, one constant for forks), `carry.ts` + `npm run move`
(moving the site to a new address without losing the codes stored on phones).
