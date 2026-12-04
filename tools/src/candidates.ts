/**
 * « Meilleurs candidats »: who to put on a place that is still to fill, best first.
 *
 * Asked by the régisseur on 2026-10-26: select a créneau with a hole in it and be shown the best
 * people for it in score order, mostly to find the binôme of somebody already standing there.
 *
 * ON THE EXPLOIT THE ORDER IS THE SOLVER'S OWN. Each candidate is priced with
 * `SolverState.probeAdd`, the add-measure-undo the search itself uses, with the event's weights. So
 * the list can never recommend what Remplissage Auto would refuse to do, and a binôme, a first
 * choice, somebody at zero or an avoided tranche move a candidate exactly as far as they move a
 * solve. The figure itself means nothing to a person, so each candidate also carries the reasons
 * that explain it, as words. Ranking places nobody: the screen offers a button and the régisseur
 * presses it.
 *
 * THE WAITING LIST IS RANKED TOO, flagged, at the régisseur's request. Nobody is set on reserve in
 * the state the list is priced in, so somebody waiting is priced as anybody else at their hours:
 * pricing them as held back would charge the reserve weight before and after the move and hide
 * everything their placement gains.
 *
 * ON A PHASE THERE IS NO SOLVER, so the order is a plain one, written out in `rankPhaseCandidates`.
 */

import { allPlacements, phasePeople, type Phase } from './phase.js';
import { statusOf, type PersonKind } from './model.js';
import { PlanIndex, type Plan } from './plan.js';
import { resolveConstraints } from './constraints.js';
import { SolverState, weightsFor } from './solver.js';
import { costsFor, isLegal, TIER1, TIER2 } from './validate.js';

/** One word on a candidate's line: why they rank where they do. */
export interface CandidateReason {
  tone: 'plus' | 'minus' | 'info';
  label: string;
  /** The full sentence, for the tooltip. */
  detail: string;
}

export interface Candidate {
  kind: PersonKind;
  personKey: string;
  name: string;
  /** What the placement costs the plan, lower is better. Comparable inside one ranking only. */
  cost: number;
  /** On the waiting list (`Plan.reserve`). */
  waiting: boolean;
  /** Hours still to give, before this placement. Null on a phase. */
  hoursLeft: number | null;
  reasons: CandidateReason[];
}

export interface CandidateRanking {
  candidates: Candidate[];
  /** People the rules forbid on this place, left out of the list and only counted. */
  refused: number;
}

/** The short word for a cost `costsFor` names; the sentence goes in the tooltip. */
const COST_WORD: Record<string, string> = {
  [TIER1.horsChoix]: 'hors choix',
  [TIER1.pasChoix1]: 'pas son choix 1',
  [TIER2.trancheEvitee]: 'tranche évitée',
  [TIER2.preferenceContrariee]: 'hors préférence',
  [TIER2.artisteManque]: 'rate un artiste',
  [TIER1.competenceManquante]: 'compétence manquante',
  [TIER1.horsPoleImpose]: 'hors pôle imposé',
  [TIER1.volumeDepasse]: 'dépasse son volume',
};

/**
 * Every bénévole who may legally take a place in this créneau, best first.
 *
 * Built on demand (a button, not a render): the solver state costs a few tens of milliseconds on
 * a full event, which is nothing once and too much on every edit.
 */
export function rankShiftCandidates(plan: Plan, shiftKey: string): CandidateRanking {
  const index = new PlanIndex(plan);
  const shift = index.shiftByKey.get(shiftKey);
  if (!shift) return { candidates: [], refused: 0 };

  const state = new SolverState(plan, weightsFor(resolveConstraints(plan.constraints)), []);
  // The plan as it stands, illegal leftovers included: the price is the price of THIS plan.
  for (const assignment of index.valid) {
    const held = index.shiftByKey.get(assignment.shiftKey);
    if (held) state.forceAdd(assignment.volunteerKey, held);
  }

  const here = new Set(index.assigneesOf(shiftKey).map((v) => v.key));
  const orgasHere = new Set(index.orgasOn(shiftKey).map((o) => o.key));
  const ranked = plan.poleChoicesRanked !== false;
  const candidates: Candidate[] = [];
  let refused = 0;

  for (const volunteer of plan.volunteers) {
    if (here.has(volunteer.key) || statusOf(volunteer) === 'annule') continue;
    if (!isLegal(index, volunteer, shift)) {
      refused++;
      continue;
    }
    const reasons: CandidateReason[] = [];
    const name = index.personFullLabel('benevole', volunteer.key);

    for (const pair of plan.buddies) {
      const other = pair.fromKey === volunteer.key ? pair.toKey : pair.toKey === volunteer.key ? pair.fromKey : null;
      if (other === null || !here.has(other)) continue;
      const otherName = paneName(index, 'benevole', other);
      reasons.push({ tone: 'plus', label: `binôme de ${otherName}`, detail: `Binôme demandé avec ${otherName}, déjà sur ce créneau` });
    }
    for (const [want, list] of [[true, plan.orgaBuddies ?? []], [false, plan.buddyRefusals ?? []]] as const) {
      for (const p of list) {
        if (p.dismissed === true) continue;
        const otherSide =
          p.fromKind === 'benevole' && p.fromKey === volunteer.key ? { kind: p.toKind, key: p.toKey }
          : p.toKind === 'benevole' && p.toKey === volunteer.key ? { kind: p.fromKind, key: p.fromKey }
          : null;
        if (otherSide === null) continue;
        const present = otherSide.kind === 'orga' ? orgasHere.has(otherSide.key) : here.has(otherSide.key);
        if (!present) continue;
        const otherName = paneName(index, otherSide.kind, otherSide.key);
        reasons.push(
          want
            ? { tone: 'plus', label: `binôme de ${otherName}`, detail: `Binôme demandé avec ${otherName}, déjà sur ce créneau` }
            : { tone: 'minus', label: `refus: ${otherName}`, detail: `Ne veut pas être avec ${otherName}, qui est sur ce créneau` },
        );
      }
    }
    if (plan.teamsEnabled && volunteer.teamKey) {
      const mates = index.assigneesOf(shiftKey).filter((v) => v.teamKey === volunteer.teamKey);
      if (mates.length > 0) {
        reasons.push({ tone: 'plus', label: 'son équipe', detail: `Déjà là de son équipe: ${mates.map((v) => paneName(index, 'benevole', v.key)).join(', ')}` });
      }
    }

    const rank = index.rankOf(volunteer, shift.poleKey);
    if (rank !== null) {
      reasons.push({
        tone: rank === 0 ? 'plus' : 'info',
        label: ranked ? `choix ${rank + 1}` : 'dans ses choix',
        detail: ranked ? `Ce pôle est son choix ${rank + 1}` : 'Ce pôle fait partie de ses choix',
      });
    }

    const hours = index.hoursOf(volunteer.key);
    const waiting = index.isReserve(volunteer.key);
    if (hours === 0 && !waiting) reasons.push({ tone: 'plus', label: 'à zéro', detail: "Rien de placé pour l'instant" });
    if (waiting) reasons.push({ tone: 'info', label: "liste d'attente", detail: "En liste d'attente: la placer l'en fait sortir" });

    if (rank === null) {
      reasons.push({ tone: 'minus', label: 'hors choix', detail: "Ce pôle ne fait partie d'aucun de ses choix" });
    }
    for (const cost of costsFor(index, volunteer, shift)) {
      // The rank already said « hors choix »; the cost would say it twice.
      if (cost.code === TIER1.horsChoix) continue;
      reasons.push({ tone: 'minus', label: COST_WORD[cost.code] ?? 'à éviter', detail: cost.message });
    }

    candidates.push({
      kind: 'benevole',
      personKey: volunteer.key,
      name,
      cost: state.probeAdd(volunteer.key, shift),
      waiting,
      hoursLeft: Math.max(0, index.requestedTotalOf(volunteer) - hours),
      reasons,
    });
  }

  candidates.sort((a, b) => a.cost - b.cost || a.name.localeCompare(b.name, 'fr'));
  return { candidates, refused };
}

/**
 * Everybody on site during a phase's événement, best first. The plain order of a grid no solver
 * reads, each step a reason the line also shows:
 *
 * 1. a binôme already in the événement;
 * 2. free at that moment, rather than taken off another box (placing them moves them);
 * 3. present for the whole of it rather than part;
 * 4. fewer hours placed on the phase so far.
 *
 * Who is "on site" is what `EvenementBody` already offers: a declared presence crossing the
 * événement. Placing somebody who did not say they are coming would decide it for them.
 */
export function rankPhaseCandidates(plan: Plan, phase: Phase, eventKey: string): CandidateRanking {
  const event = phase.events.find((e) => e.key === eventKey);
  if (!event) return { candidates: [], refused: 0 };
  const index = new PlanIndex(plan);
  const boxes = allPlacements(phase);
  const id = (kind: PersonKind, key: string) => `${kind}|${key}`;
  const inside = new Set(boxes.filter((b) => b.eventKey === eventKey).map((b) => id(b.personKind, b.personKey)));

  const pairs: Array<[string, string]> = [
    ...plan.buddies.map((p): [string, string] => [id('benevole', p.fromKey), id('benevole', p.toKey)]),
    ...(plan.orgaBuddies ?? []).filter((p) => p.dismissed !== true).map((p): [string, string] => [id(p.fromKind, p.fromKey), id(p.toKind, p.toKey)]),
  ];

  const candidates = phasePeople(phase, plan.organisers, plan.volunteers)
    .filter((person) => !inside.has(id(person.kind, person.key)))
    .filter((person) => person.presence.some((w) => w.start < event.end && event.start < w.end))
    .map((person): Candidate => {
      const me = id(person.kind, person.key);
      const reasons: CandidateReason[] = [];
      const buddies = pairs
        .map(([a, b]) => (a === me ? b : b === me ? a : null))
        .filter((other): other is string => other !== null && inside.has(other));
      for (const other of new Set(buddies)) {
        const [kind, key] = other.split('|') as [PersonKind, string];
        const otherName = paneName(index, kind, key);
        reasons.push({ tone: 'plus', label: `binôme de ${otherName}`, detail: `Binôme demandé avec ${otherName}, déjà sur cet événement` });
      }

      const mine = boxes.filter((b) => b.personKind === person.kind && b.personKey === person.key);
      const busy = mine.filter((b) => b.start < event.end && event.start < b.end);
      if (busy.length > 0) {
        const where = busy
          .map((b) => phase.poles.find((p) => p.key === b.poleKey)?.name ?? phase.events.find((e) => e.key === b.eventKey)?.label ?? '?')
          .join(', ');
        reasons.push({ tone: 'minus', label: `déjà: ${where}`, detail: `Déjà placé·e à ce moment (${where}): l'y mettre l'en retire pendant ce temps` });
      } else {
        reasons.push({ tone: 'plus', label: 'libre', detail: 'Rien de placé pendant cet événement' });
      }

      const covered = person.presence.reduce(
        (total, w) => total + Math.max(0, Math.min(w.end, event.end) - Math.max(w.start, event.start)),
        0,
      );
      const whole = covered >= event.end - event.start - 1e-9;
      if (!whole) reasons.push({ tone: 'minus', label: 'en partie', detail: "Sur place pour une partie de l'événement seulement" });

      const placed = mine.reduce((total, b) => total + (b.end - b.start), 0);
      if (placed === 0) reasons.push({ tone: 'plus', label: 'à zéro', detail: 'Rien de placé sur cette phase' });

      return {
        kind: person.kind,
        personKey: person.key,
        name: paneName(index, person.kind, person.key),
        // The four steps as one number, each worth more than everything after it.
        cost: (buddies.length > 0 ? 0 : 8000) + (busy.length > 0 ? 4000 : 0) + (whole ? 0 : 2000) + Math.min(placed, 1000),
        waiting: false,
        hoursLeft: null,
        reasons,
      };
    })
    .sort((a, b) => a.cost - b.cost || a.name.localeCompare(b.name, 'fr'));

  return { candidates, refused: 0 };
}



/**
 * The name the pane writes, for a bénévole as for an orga: the box's label with the whole
 * surname since 2026-10-26 (`personFullLabel`), the list being read in the planning's side pane.
 */
const paneName = (index: PlanIndex, kind: PersonKind, key: string): string => index.personFullLabel(kind, key);
