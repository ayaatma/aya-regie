/**
 * Binômes and « refus de binôme » of one person of either kind, since 2026-10-25: the chips, and
 * in mode édition the ✕ and « Ajouter ». The bénévole's own binômes keep `BuddiesSection` in
 * `VolunteerFiche`, which also says what the plan made of them; this one serves the refusals of
 * everybody and the binômes of a Staff or a Responsable.
 *
 * A REFUSAL IS FOR THE RÉGIE ONLY. The section is not drawn at all on a read-only fiche (an orga's
 * code), where `get_organiser_planning` has stripped the refusals anyway.
 */

import { useState } from 'react';

import { ORGANISER_ROLE_LABEL, addPair, godchildrenOf, nameStatuses, sponsorStatus, organiserRoleOf, pairsFrom, removePair, type PairRelation, type PersonRef } from '../engine.ts';
import { useLoadedPlan } from '../store/store.tsx';
import { useFocusPerson } from './personNav.ts';
import { TypedNames } from './TypedNames.tsx';

export const PAIR_TITLE: Record<PairRelation, string> = {
  buddy: 'Binômes demandés',
  refusal: 'Ne pas mettre avec',
};

/**
 * A recognised person's name on a chip: a link selecting them where the fiche stands (the grid,
 * or the Personnes list), since 2026-10-28; plain text where nobody can be selected.
 */
export function ChipName({ to, children }: { to: PersonRef; children: React.ReactNode }) {
  const focus = useFocusPerson();
  if (!focus) return <>{children}</>;
  return (
    <button type="button" className="link-button chip-name" title="Voir sa fiche" onClick={() => focus(to)}>
      {children}
    </button>
  );
}

export function PairsSection({
  who,
  relation,
  editing,
  rawNames = [],
}: {
  who: PersonRef;
  relation: PairRelation;
  editing: boolean;
  /** What the form said, shown when no pair accounts for it. A bénévole's answer only. */
  rawNames?: readonly string[];
}) {
  const { plan, index, edit } = useLoadedPlan();
  const [adding, setAdding] = useState('');
  const pairs = pairsFrom(plan, relation, who);
  const name = index.personName(who.kind, who.key);
  // Only a bénévole's answer has typed names, and only the régie sees a refusal: the names can
  // always be decided on here (2026-10-28, see `TypedNames`).
  const names = nameStatuses(plan, relation, who, rawNames);
  const unmatched = names.filter((n) => n.state === 'unrecognised');
  const decided = names.filter((n) => n.state === 'chosen' || n.state === 'ignored');
  if (!editing && pairs.length === 0 && unmatched.length === 0 && decided.length === 0) return null;

  // Together or apart: a bénévole against the créneaux of the other, a Staff against theirs.
  const shared = (to: PersonRef): boolean => {
    const mine = who.kind === 'orga' ? index.shiftsWithOrganiser(who.key) : new Set(index.shiftsOf(who.key).map((s) => s.key));
    const theirs = to.kind === 'orga' ? index.shiftsWithOrganiser(to.key) : new Set(index.shiftsOf(to.key).map((s) => s.key));
    return [...mine].some((k) => theirs.has(k));
  };

  const roleOf = (kind: PersonRef['kind'], key: string): string => {
    const o = kind === 'orga' ? index.organiserByKey.get(key) : undefined;
    return o ? ` (${ORGANISER_ROLE_LABEL[organiserRoleOf(o)]})` : '';
  };
  const taken = new Set(pairs.map((p) => `${p.toKind}|${p.toKey}`));
  const options = [
    ...plan.volunteers.map((v) => ({ value: `benevole|${v.key}`, label: index.volunteerName(v.key) })),
    ...plan.organisers.map((o) => ({ value: `orga|${o.key}`, label: `${index.personName('orga', o.key)} (${ORGANISER_ROLE_LABEL[organiserRoleOf(o)]})` })),
  ]
    .filter((o) => o.value !== `${who.kind}|${who.key}` && !taken.has(o.value))
    .sort((a, b) => a.label.localeCompare(b.label, 'fr'));
  const verb = relation === 'buddy' ? 'binôme' : 'refus de binôme';

  return (
    <div className="panel-section">
      <p className="panel-section-title">{PAIR_TITLE[relation]}</p>
      {pairs.length === 0 && unmatched.length === 0 && <p className="pool-item-meta">Personne.</p>}
      {pairs.map((p) => {
        const to = { kind: p.toKind, key: p.toKey };
        const toName = index.personName(p.toKind, p.toKey);
        // A binôme is kept when they are together, a refusal when they are not.
        const together = shared(to);
        const kept = relation === 'buddy' ? together : !together;
        return (
          <span key={`${p.toKind}|${p.toKey}`} className={`chip ${kept ? 'is-ok' : 'is-bad'}`}>
            <ChipName to={to}>
              {toName}
              {roleOf(p.toKind, p.toKey)}
            </ChipName>{' '}
            {kept ? '✓' : '✗'}
            {editing && (
              <button
                type="button"
                className="chip-remove"
                title={`Retirer: ${toName}`}
                aria-label={`Retirer le ${verb} avec ${toName}`}
                onClick={() => edit((pl) => removePair(pl, relation, who, to), `${verb} retiré: ${name} et ${toName}`)}
              >
                ✕
              </button>
            )}
          </span>
        );
      })}
      <TypedNames who={who} relation={relation} rawNames={rawNames} canDecide editing={editing} />
      {editing && (
        <div className="buddy-add">
          <select className="select" aria-label={`Ajouter: ${PAIR_TITLE[relation]}`} value={adding} onChange={(e) => setAdding(e.target.value)}>
            <option value="">{relation === 'buddy' ? 'Ajouter un binôme…' : 'Ne pas mettre avec…'}</option>
            {options.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
          <button
            type="button"
            className="btn"
            disabled={adding === ''}
            onClick={() => {
              const [kind, ...rest] = adding.split('|');
              const to: PersonRef = { kind: kind === 'orga' ? 'orga' : 'benevole', key: rest.join('|') };
              edit((pl) => addPair(pl, relation, who, to), `${verb} ajouté: ${name} et ${index.personName(to.kind, to.key)}`);
              setAdding('');
            }}
          >
            Ajouter
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * The parrain / marraine, since 2026-10-28: a yellow chip linking to them when recognised, the
 * typed name with « C'est… » / « Ignorer » otherwise; and on anybody's fiche, the people they
 * brought (several are possible).
 */
export function SponsorLines({ who, raw, canDecide }: { who: PersonRef; raw: string; canDecide: boolean }) {
  const { plan, index } = useLoadedPlan();
  const status = who.kind === 'benevole' ? sponsorStatus(plan, who.key) : null;
  const brought = godchildrenOf(plan, who);
  if (status === null && brought.length === 0) return null;
  return (
    <>
      {status !== null && (
        <div className="fiche-line">
          <span className="fiche-line-label">Parrain ou marraine :</span>{' '}
          {status.to ? (
            <span className="chip is-sponsor">
              <ChipName to={status.to}>{index.personName(status.to.kind, status.to.key)}</ChipName>
            </span>
          ) : status.state === 'ignored' ? (
            <span className="pool-item-meta">« {status.raw} »</span>
          ) : null}
          <TypedNames who={who} relation="sponsor" rawNames={[raw]} canDecide={canDecide} editing={false} />
        </div>
      )}
      {brought.length > 0 && (
        <div className="fiche-line">
          <span className="fiche-line-label">A fait venir :</span>{' '}
          {brought.map((key) => (
            <span key={key} className="chip is-sponsor">
              <ChipName to={{ kind: 'benevole', key }}>{index.personName('benevole', key)}</ChipName>
            </span>
          ))}
        </div>
      )}
    </>
  );
}
