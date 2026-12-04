/**
 * WhatsApp, since 2026-10-26: the links that let somebody join the event's discussions.
 *
 * NOTHING HERE TALKS TO WHATSAPP. Its official API cannot build a community nor add anybody to a
 * group (Meta caps a group made by the API at eight members and only hands out invitation links),
 * and the unofficial ones get a number banned for exactly this. So the régisseur creates the
 * community and its discussions by hand, pastes each invitation link into the tool, and the tool
 * works out which links each person should get: the event's general discussion, and the one of
 * every pole they work in.
 *
 * WHO GETS WHICH POLE. A bénévole, the poles of their créneaux and of their boxes on the montage
 * and the démontage. A Staff or a Responsable, the same, plus the poles they are attached to: the
 * poles they run (`LeaderRole`) and their phase poles. A sub-pole with no link of its own hands
 * out its parent's, so a pole's discussion can cover all its sub-poles. A pole with no link has
 * no discussion and is left out. Members of an act and guests get none.
 *
 * Somebody who said no to WhatsApp gets no link at all (`acceptsWhatsapp`).
 *
 * WRITTEN TWICE: `private.whatsapp_links` in db/schema.sql works out the same list for the
 * personal page, from the tables. The two must agree.
 *
 * Pure, like the rest of the engine.
 */

import { normalise } from './text.js';
import type { Plan } from './plan.js';

/** Who can hold WhatsApp links: those who hold a planning. */
export type WhatsappKind = 'benevole' | 'orga';

/** One discussion somebody is invited to. */
export interface WhatsappInvite {
  /** « Bar », « Montage, Déco »: the pole whose discussion it is. */
  label: string;
  link: string;
}

/**
 * Whether WhatsApp links may be given to this person: false only for somebody who answered no.
 * An orga reads the answer of the bénévole fiche they came from; one who never had one, yes.
 */
export function acceptsWhatsapp(plan: Pick<Plan, 'volunteers' | 'organisers'>, kind: WhatsappKind, key: string): boolean {
  if (kind === 'benevole') return (plan.volunteers ?? []).find((v) => v.key === key)?.whatsapp !== false;
  return (plan.organisers ?? []).find((o) => o.key === key)?.asVolunteer?.whatsapp !== false;
}

/**
 * The link a pole of the exploit hands out: its own, else its nearest ancestor's. '' when neither
 * it nor any parent has one. `via` is the pole whose link it is, for the label.
 */
export function poleWhatsappLink(plan: Pick<Plan, 'poles'>, poleKey: string): { link: string; via: string } {
  const poles = new Map((plan.poles ?? []).map((p) => [p.key, p]));
  const seen = new Set<string>();
  for (let pole = poles.get(poleKey); pole && !seen.has(pole.key); pole = pole.parentKey ? poles.get(pole.parentKey) : undefined) {
    seen.add(pole.key);
    const link = (pole.whatsappLink ?? '').trim();
    if (link !== '') return { link, via: pole.key };
  }
  return { link: '', via: '' };
}

/**
 * The discussions of somebody's poles, the exploit's first in the order of the plan's poles, then
 * the montage's and the démontage's. One entry per link: two sub-poles sharing their parent's
 * discussion are one invitation. Empty for somebody who said no to WhatsApp.
 */
export function whatsappPoleInvites(plan: Plan, kind: WhatsappKind, key: string): WhatsappInvite[] {
  if (!acceptsWhatsapp(plan, kind, key)) return [];
  const exploitKeys = new Set<string>();
  const shifts = new Map((plan.shifts ?? []).map((s) => [s.key, s]));
  const shiftKeys =
    kind === 'benevole'
      ? (plan.assignments ?? []).filter((a) => a.volunteerKey === key).map((a) => a.shiftKey)
      : (plan.organiserShifts ?? []).filter((o) => o.organiserKey === key).map((o) => o.shiftKey);
  for (const shiftKey of shiftKeys) {
    const shift = shifts.get(shiftKey);
    if (shift) exploitKeys.add(shift.poleKey);
  }
  const organiser = kind === 'orga' ? (plan.organisers ?? []).find((o) => o.key === key) : undefined;
  if (organiser) for (const role of plan.leaderRoles ?? []) if (role.organiserKey === key) exploitKeys.add(role.poleKey);

  const invites: WhatsappInvite[] = [];
  const links = new Set<string>();
  const add = (label: string, link: string): void => {
    if (link === '' || links.has(link)) return;
    links.add(link);
    invites.push({ label, link });
  };
  const paths = new Map((plan.poles ?? []).map((p) => [p.key, p.path]));
  for (const pole of plan.poles ?? []) {
    if (!exploitKeys.has(pole.key)) continue;
    const { link, via } = poleWhatsappLink(plan, pole.key);
    add(paths.get(via) ?? pole.path, link);
  }
  for (const [phase, attached] of [
    [plan.montage, organiser?.montagePoleKeys ?? []],
    [plan.demontage, organiser?.demontagePoleKeys ?? []],
  ] as const) {
    if (!phase?.enabled) continue;
    const phaseKeys = new Set<string>(attached);
    for (const a of phase.assignments) {
      if (a.personKind === kind && a.personKey === key && a.poleKey !== '') phaseKeys.add(a.poleKey);
    }
    for (const pole of phase.poles) {
      if (phaseKeys.has(pole.key)) add(phase.label === '' ? pole.name : `${phase.label}, ${pole.name}`, (pole.whatsappLink ?? '').trim());
    }
  }
  return invites;
}

/** What `{whatsapp_poles}` becomes: « - Bar : https://chat.whatsapp.com/... », one per line. */
export const whatsappPolesText = (invites: readonly WhatsappInvite[]): string =>
  invites.map((i) => `- ${i.label} : ${i.link}`).join('\n');

/**
 * « As-tu WhatsApp ? », read. Yes, no, or null when it cannot tell, with `doubt` for the fiche.
 *
 * A NO WINS OVER A YES. « Oui mais je ne veux pas être dans les groupes » is somebody who does
 * not want the links; reading it as a yes would send them anyway. So any refusal in the answer
 * makes it a no, and a no written after a yes is also a doubt, for the régisseur to check.
 * « Pas de souci » and « pas de problème » are not refusals.
 */
export function readWhatsappAnswer(answer: string): { value: boolean | null; doubt: boolean } {
  const v = normalise(answer).replace(/\bpas de (souci|soucis|probleme|problemes)\b/g, ' ');
  if (v.trim() === '') return { value: null, doubt: normalise(answer) !== '' };
  const refuses = /^non\b|\b(pas|jamais|refuse|aucun|aucune)\b|\bn ai\b/.test(v);
  const yes = /^oui\b/.test(v);
  if (refuses) return { value: false, doubt: yes };
  if (yes) return { value: true, doubt: false };
  return { value: null, doubt: true };
}
