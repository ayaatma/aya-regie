/**
 * The four things the door decides about one person: the ticket, the bracelet, the drink tickets
 * and a remark. Drawn in two places since 2026-09-15, the row of the Personnes tab and the fiche
 * beside it, so they are written once here: two copies of `chooseForPerson`'s defaults would drift
 * the first time one of them learnt a new rule.
 *
 * `prefix` keeps the two copies' field names apart. Both can be on screen at once (the row and the
 * open fiche of the same person), and a form field's name is how the tests and the browser's
 * autofill tell them apart.
 */

import type { TicketingReport, TicketingRow } from '../engine.ts';
import { clearMeals } from '../store/cateringEdits.ts';
import { setExtraPerson } from '../store/ticketingEdits.ts';
import { defaultBracelets } from '../engine.ts';
import { chooseForPerson } from '../store/ticketingEdits.ts';
import { useLoadedPlan } from '../store/store.tsx';
import { NumberField } from './NumberField.tsx';

interface DoorFieldProps {
  row: TicketingRow;
  report: TicketingReport;
  /** "Camille Dubois", or "cette personne" for a row with no name yet. */
  who: string;
  prefix?: string;
}

export const personLabel = (row: Pick<TicketingRow, 'firstName' | 'lastName'>): string =>
  `${row.firstName} ${row.lastName}`.trim() || 'cette personne';

/**
 * What this row would get with no choice at all, from the same rules the report applies, so a pick
 * equal to the default stores nothing.
 */
export function doorDefaults(row: TicketingRow, report: TicketingReport) {
  return {
    ticketTypeKey: row.defaultTicketTypeKey,
    braceletKeys: defaultBracelets(report.bracelets, row.statuses.map((s) => s.status)).map((b) => b.key),
    drinkTickets: row.computedDrinks,
  };
}

export const hasDoorChoice = (row: TicketingRow): boolean =>
  row.ticketByHand || row.braceletsByHand || row.drinksByHand;

/** Not what the rules give: by hand, or for an extra, not what the rule of their type gives now. */
export const drinksDiffer = (row: TicketingRow): boolean =>
  row.drinksByHand || (row.extraRule !== null && row.drinks !== row.extraRule.drinks);

export const mealsDiffer = (row: TicketingRow): boolean =>
  row.mealsByHand.exploit || row.mealsByHand.montage || row.mealsByHand.demontage ||
  (row.extraRule !== null && row.meals !== row.extraRule.meals);

/** What the figure would be left alone. */
export const defaultDrinks = (row: TicketingRow): number => row.extraRule?.drinks ?? row.computedDrinks;

export const ticketName = (report: TicketingReport, key: string | null): string =>
  report.ticketTypes.find((t) => t.key === key)?.label ?? 'aucun';

export const braceletNames = (report: TicketingReport, keys: readonly string[]): string => {
  const label = new Map(report.bracelets.map((b) => [b.key, b.label]));
  return keys.map((key) => label.get(key) ?? key).join(' + ') || 'aucun';
};

export const defaultBraceletNames = (row: TicketingRow, report: TicketingReport): string =>
  braceletNames(report, doorDefaults(row, report).braceletKeys);

/** The arrow beside one value that is not the default, since 2026-11-05: it undoes that value alone. */
export function BackArrow({ title, onBack }: { title: string; onBack(): void }) {
  return (
    <button type="button" className="btn is-icon benefit-back" title={title} aria-label={title} onClick={onBack}>
      ↺
    </button>
  );
}

/** What each arrow does. An extra's figures are their own: the arrow writes the rule's in them. */
export function useBenefitResets(row: TicketingRow, report: TicketingReport, who: string) {
  const { edit } = useLoadedPlan();
  const defaults = doorDefaults(row, report);
  return {
    drinks: () =>
      edit((p) => {
        const next = chooseForPerson(p, row.kind, row.key, { drinkTickets: null }, defaults);
        return row.extraRule ? setExtraPerson(next, row.key, { drinkTickets: row.extraRule.drinks }) : next;
      }, `tickets boisson de ${who} rendus aux réglages`),
    meals: () =>
      edit((p) => {
        if (row.extraRule) return setExtraPerson(p, row.key, { mealTickets: row.extraRule.meals });
        return row.kind === 'invite' || row.kind === 'extra' ? p : clearMeals(p, row.kind, row.key);
      }, `repas de ${who} rendus aux réglages`),
    ticket: () => edit((p) => chooseForPerson(p, row.kind, row.key, { ticketTypeKey: null }, defaults), `billet de ${who} rendu aux réglages`),
    bracelets: () => edit((p) => chooseForPerson(p, row.kind, row.key, { braceletKeys: null }, defaults), `bracelets de ${who} rendus aux réglages`),
  };
}

export function TicketSelect({ row, report, who, prefix = '' }: DoorFieldProps) {
  const { edit } = useLoadedPlan();
  return (
    <select
      className={`select${row.ticketByHand ? ' is-manual' : ''}`}
      name={`${prefix}ticket-${row.kind}-${row.key}`}
      value={row.ticketTypeKey ?? ''}
      disabled={report.ticketTypes.length === 0}
      aria-label={`Billet d'entrée de ${who}`}
      title={row.ticketByHand ? 'Choisi à la main; suit Réglages sinon.' : "Le type par défaut de l'événement."}
      onChange={(event) =>
        edit(
          (p) =>
            chooseForPerson(p, row.kind, row.key, { ticketTypeKey: event.target.value || null }, doorDefaults(row, report)),
          `billet de ${who}`,
        )
      }
    >
      {report.ticketTypes.length === 0 && <option value="">aucun type défini</option>}
      {report.ticketTypes.map((type) => (
        <option key={type.key} value={type.key}>
          {type.label}
        </option>
      ))}
    </select>
  );
}

/**
 * The bracelets of one person, SEVERAL SINCE 2026-10-22: a folded list of boxes to tick, whose
 * summary is what the door reads. Green when the list was chosen by hand; the arrow beside it
 * (`BackArrow`), or « Revenir aux réglages » on the fiche, gives it back to the statuses.
 */
export function BraceletSelect({ row, report, who, prefix = '' }: DoorFieldProps) {
  const { edit } = useLoadedPlan();
  const summary = braceletNames(report, row.braceletKeys);
  const choose = (keys: string[] | null) =>
    edit((p) => chooseForPerson(p, row.kind, row.key, { braceletKeys: keys }, doorDefaults(row, report)), `bracelets de ${who}`);
  if (report.bracelets.length === 0) {
    return <span className="people-meta">aucun bracelet défini</span>;
  }
  return (
    <details className={`bracelet-pick${row.braceletsByHand ? ' is-manual' : ''}`}>
      <summary
        aria-label={`Bracelets de ${who}: ${summary}`}
        title={row.braceletsByHand ? 'Choisis à la main; suivent Réglages sinon.' : 'Les bracelets par défaut de ses statuts.'}
      >
        {summary}
      </summary>
      <div className="bracelet-pick-list">
        {report.bracelets.map((bracelet) => (
          <label key={bracelet.key} className="checkline">
            <input
              type="checkbox"
              name={`${prefix}bracelet-${row.kind}-${row.key}-${bracelet.key}`}
              checked={row.braceletKeys.includes(bracelet.key)}
              onChange={(event) =>
                choose(
                  event.target.checked
                    ? report.bracelets.map((b) => b.key).filter((key) => key === bracelet.key || row.braceletKeys.includes(key))
                    : row.braceletKeys.filter((key) => key !== bracelet.key),
                )
              }
            />
            {bracelet.label}
          </label>
        ))}
      </div>
    </details>
  );
}

/**
 * THE COMPUTED FIGURE IS THE PLACEHOLDER, the régisseur's figure is the value. Typing the computed
 * figure back stores nothing; emptying the field goes back to it. Green says "this one is not the
 * rule's". Not for an extra, whose figure is their own and edited on their own fields.
 */
export function DrinksField({ row, report, who, prefix = '' }: DoorFieldProps) {
  const { edit } = useLoadedPlan();
  return (
    <NumberField
      value={row.drinksByHand ? row.drinks : null}
      placeholder={String(row.computedDrinks)}
      ariaLabel={`Tickets boisson de ${who}`}
      name={`${prefix}drinks-${row.kind}-${row.key}`}
      title={
        row.drinksByHand
          ? `Fixé à la main (calculé: ${row.computedDrinks}). Videz le champ pour revenir au calcul.`
          : "Calculé d'après les règles de l'événement. Tapez un nombre pour décider autrement."
      }
      onCommit={(value) =>
        edit(
          (p) =>
            chooseForPerson(
              p,
              row.kind,
              row.key,
              { drinkTickets: value === null ? null : Math.round(value) },
              doorDefaults(row, report),
            ),
          `tickets boisson de ${who}`,
        )
      }
    />
  );
}

export function NoteField({ row, report, who, prefix = '' }: DoorFieldProps) {
  const { edit } = useLoadedPlan();
  return (
    <input
      className="select"
      name={`${prefix}note-${row.kind}-${row.key}`}
      autoComplete="off"
      placeholder="Remarque pour l'entrée"
      value={row.note}
      aria-label={`Remarque sur ${who}`}
      onChange={(event) =>
        edit(
          (p) => chooseForPerson(p, row.kind, row.key, { note: event.target.value }, doorDefaults(row, report)),
          `remarque sur ${who}`,
        )
      }
    />
  );
}
