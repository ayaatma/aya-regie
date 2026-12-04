---
name: project-overview
description: "What Aya Régie is, who uses it, the vocabulary (three moments, bénévoles / Staff / Responsables, régie, codes), and the principles every change must keep."
metadata:
  type: project
---

**Aya Régie** is a free (AGPL-3.0-or-later) event production tool: volunteer recruitment and
planning with an automatic filler, set-up and tear-down, Staff and pole leaders, catering,
artists, ticketing, follow-up mails, equipment, budget and the association's accounts. French UI,
React + Vite in the browser, Supabase behind it. It was born for one association's event and
serves any event; an event-specific figure is always a per-event setting with a default.

## Vocabulary (used in code, UI and notes)

- **Three moments**: *montage* (set-up days before), *exploit* (the event open to the public; the
  solver, the rules and the créneaux are about this one), *démontage* (tear-down after).
- **Bénévoles** fill the form and are placed under constraints, by hand or by the solver.
- **Staff** are placed by hand and obey no hour rule. A **Responsable** is a Staff member in
  charge of a pole; « Régisseur Général » on a Responsable opens the whole event to them. A
  **Prestataire** is a paid provider. Artists, guests (invités) have their own fiches.
- **La régie**: the people with an account who run the tool. Everybody else has **no account**:
  they open their personal page with an **access code** (8 characters for bénévoles, 14 for Staff).
- A **pôle** has sub-poles; a **créneau** (Shift) is a time window of a pole with a headcount;
  an **affectation** (Assignment) puts one person in one créneau.

## Principles (hold them in every change)

1. **Never block an edit.** A broken rule is shown in red with its French reason; the régie can
   always save a temporarily wrong plan. No scheduling rule is a database constraint.
2. **Nothing moves without the régie.** The solver and every import produce proposals; a change
   to an existing assignment is never silent.
3. **Nothing is dropped silently.** An unreadable answer is imported and flagged, never skipped.
4. **A correction by hand survives.** A re-import only rewrites a field whose raw form answer
   changed.
5. **Generic event.** Do not hard-code one event's figures: make them settings.
6. **French for what a user reads, English for code**, no em dash in user-facing text,
   gender-neutral French when a sentence names a person. See [[feedback-conventions]].

Read next: [[project-architecture]], [[project-data-rules]], [[project-limits]].
