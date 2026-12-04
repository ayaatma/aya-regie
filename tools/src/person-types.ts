/**
 * What sets the kinds of person apart, one column per kind, since 2026-11-05: the Suivi's
 * « Types de personnes ». Read only, nothing is decided here.
 *
 * TWO KINDS OF LINE. `facts` are what a kind of person is by definition, written once below against
 * what the code does (a guest takes no créneau). `benefits` are read from the event's rules, so
 * they say what Contreparties says today, and never a figure of their own.
 *
 * A GUEST TYPE IS AN `extra` WHATEVER ITS NAME, which is why every status the event adds falls in the
 * last case of `kindOf`. A stored guest type keyed « prestataire » shares its column with the role,
 * as `eventStatuses` already makes it share its bracelets and its mails.
 */

import { benefitDrinksText, benefitMealsText, benefitRuleFor } from './benefits.js';
import { eventStatuses, statusLabel } from './model.js';
import type { Phase } from './phase.js';
import type { Plan } from './plan.js';
import { defaultTicketType } from './ticketing.js';

export interface PersonTypeColumn {
  status: string;
  label: string;
}

export interface PersonTypeLine {
  label: string;
  /** One per column, in the columns' order. */
  cells: string[];
}

export interface PersonTypesSummary {
  columns: PersonTypeColumn[];
  facts: PersonTypeLine[];
  benefits: PersonTypeLine[];
}

type Kind = 'benevole' | 'staff' | 'responsable' | 'prestataire' | 'artiste' | 'invite-artiste' | 'invite';

const kindOf = (status: string): Kind => {
  if (status === 'benevole') return 'benevole';
  if (status === 'orga') return 'staff';
  if (status === 'responsable' || status === 'prestataire' || status === 'artiste' || status === 'invite-artiste') return status;
  return 'invite';
};

const ORGANISER_ENTRY = 'Formulaire ou à la main';
const STAFF_SEATS = "Oui, sur les places Staff d'abord";

const FACTS: ReadonlyArray<{ label: string; of: Record<Kind, string> }> = [
  {
    label: "Arrive dans l'outil par",
    of: {
      benevole: ORGANISER_ENTRY,
      staff: ORGANISER_ENTRY,
      responsable: ORGANISER_ENTRY,
      prestataire: ORGANISER_ENTRY,
      artiste: 'Onglet Artistes',
      'invite-artiste': 'La fiche de son groupe',
      invite: 'À la main, dans Personnes',
    },
  },
  {
    label: 'Prend des créneaux',
    of: { benevole: 'Oui, sur les places bénévoles', staff: STAFF_SEATS, responsable: STAFF_SEATS, prestataire: STAFF_SEATS, artiste: 'Non', 'invite-artiste': 'Non', invite: 'Non' },
  },
  {
    label: 'Placé·e par le Remplissage Auto',
    of: { benevole: 'Oui', staff: 'Non, à la main', responsable: 'Non, à la main', prestataire: 'Non, à la main', artiste: 'Non', 'invite-artiste': 'Non', invite: 'Non' },
  },
  {
    label: "Soumis·e aux règles d'heures",
    of: { benevole: 'Oui', staff: 'Non', responsable: 'Non', prestataire: 'Non', artiste: 'Non', 'invite-artiste': 'Non', invite: 'Non' },
  },
  {
    label: 'Tient un pôle',
    of: { benevole: 'Non', staff: 'Non', responsable: 'Oui', prestataire: 'Non', artiste: 'Non', 'invite-artiste': 'Non', invite: 'Non' },
  },
  {
    label: 'Binômes',
    of: { benevole: 'Oui', staff: 'Oui', responsable: 'Oui', prestataire: 'Oui', artiste: 'Non', 'invite-artiste': 'Non', invite: 'Non' },
  },
  {
    label: "Liste d'attente et Réserve",
    of: { benevole: 'Oui', staff: 'Non', responsable: 'Non', prestataire: 'Non', artiste: 'Non', 'invite-artiste': 'Non', invite: 'Non' },
  },
  {
    label: "Page personnelle avec code d'accès",
    of: { benevole: 'Oui', staff: 'Oui', responsable: 'Oui', prestataire: 'Oui', artiste: 'Non', 'invite-artiste': 'Non', invite: 'Non' },
  },
  {
    label: "Statut d'inscription et mails de suivi",
    of: { benevole: 'Oui', staff: 'Oui', responsable: 'Oui', prestataire: 'Oui', artiste: 'Oui', 'invite-artiste': 'Non', invite: 'Oui' },
  },
  {
    label: 'Répond aux questions des mails',
    of: { benevole: 'Oui', staff: 'Oui', responsable: 'Oui', prestataire: 'Oui', artiste: 'Non', 'invite-artiste': 'Non', invite: 'Non' },
  },
];

const PRESENT = "Si présent·e à l'heure du repas";
const PHASE_MEALS: Record<Kind, string> = {
  benevole: PRESENT,
  staff: PRESENT,
  responsable: PRESENT,
  prestataire: PRESENT,
  artiste: 'Non concerné',
  'invite-artiste': 'Non concerné',
  invite: 'Non concerné',
};

/**
 * Where a kind of person is on a phase, since 2026-11-10: the rule « présents sur toute la phase »
 * (`Phase.wholeRoles`) for the three orga kinds, the days ticked for a bénévole.
 */
function phasePresenceText(phase: Phase, kind: Kind): string {
  const label = (phase.label || (phase.id === 'montage' ? 'Montage' : 'Démontage')).toLowerCase();
  if (kind === 'benevole') return phase.volunteersAllowed ? 'Les jours cochés sur sa fiche' : 'Non, phase fermée aux bénévoles';
  if (kind === 'staff' || kind === 'responsable' || kind === 'prestataire') {
    return (phase.wholeRoles ?? []).includes(kind) ? `Tout le ${label}, sauf exception sur la fiche` : 'Ce que dit sa fiche';
  }
  return 'Non concerné';
}

export function personTypesSummary(
  plan: Pick<Plan, 'catering' | 'ticketing' | 'clothing'> & Partial<Pick<Plan, 'montage' | 'demontage'>>,
): PersonTypesSummary {
  const { guestTypes, ticketTypes, bracelets } = plan.ticketing;
  const statuses = eventStatuses(guestTypes);
  const columns = statuses.map((status) => ({ status, label: statusLabel(status, guestTypes) }));
  const ruleOf = (status: string) => benefitRuleFor(plan.catering.rules, status);
  const widest = defaultTicketType(ticketTypes);
  const namesFor = (items: ReadonlyArray<{ label: string; defaultFor: readonly string[] }>, status: string): string =>
    items.filter((item) => item.defaultFor.includes(status)).map((item) => item.label).join(', ') || 'Aucun';
  const line = (label: string, cell: (status: string) => string): PersonTypeLine => ({ label, cells: statuses.map(cell) });

  return {
    columns,
    facts: [
      ...FACTS.map((fact) => line(fact.label, (status) => fact.of[kindOf(status)])),
      ...[plan.montage, plan.demontage]
        .filter((phase): phase is Phase => phase !== undefined && phase.enabled)
        .map((phase) =>
          line(`Présence au ${(phase.label || (phase.id === 'montage' ? 'Montage' : 'Démontage')).toLowerCase()}`, (status) =>
            phasePresenceText(phase, kindOf(status)),
          ),
        ),
    ],
    benefits: [
      line("Repas de l'exploit", (status) => benefitMealsText(ruleOf(status).meals)),
      line('Repas du montage et du démontage', (status) => PHASE_MEALS[kindOf(status)]),
      line('Tickets boisson', (status) => benefitDrinksText(ruleOf(status).drinks)),
      line("Billet d'entrée", (status) => {
        const own = ticketTypes.find((t) => t.key === ruleOf(status).ticketTypeKey) ?? widest;
        return own?.label ?? 'Aucun';
      }),
      ...(bracelets.length > 0 ? [line("Bracelets d'accès", (status) => namesFor(bracelets, status))] : []),
      ...(plan.clothing.enabled && plan.clothing.types.length > 0 ? [line('Vêtements', (status) => namesFor(plan.clothing.types, status))] : []),
    ],
  };
}
