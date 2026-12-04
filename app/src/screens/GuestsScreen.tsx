/**
 * Personnes > Invités, 2026-11-17: « un sous-onglet pour les invités, où l'on peut ajouter un type
 * d'invité (invité Loto + Concert, invité concerts uniquement, invité politique...), chaque type
 * donnant droit par défaut à un bracelet, des tickets boisson et repas ».
 *
 * THE TYPES MOVED HERE FROM RÉGLAGES > BILLETTERIE (the régisseur's answer 6a). What a type gives
 * stays where every kind of person's lives, the rules of Réglages > Contreparties (one rule per
 * group of statuses, a guest type being a status): this screen reads them and sends there. A new
 * type falls under the base rule until it is put on one.
 *
 * Each invité is an `ExtraPerson`; their fiche (Personnes) holds the name, the tickets, and since
 * 2026-11-17 their meals at the catering with their diet.
 */

import { useState } from 'react';

import { benefitRuleFor, noHoursFigures, type Plan } from '../engine.ts';
import { adoptNewStatus } from '../store/benefitEdits.ts';
import { addExtraPerson, addGuestType, deleteGuestType, guestTypeHolders, nextExtraKey, setGuestType } from '../store/ticketingEdits.ts';
import { useLoadedPlan } from '../store/store.tsx';
import { useNavigation } from '../components/personNav.ts';

/** A new guest type arrives with the bracelets and garments of the rule it falls under. */
export const withNewGuestType = (plan: Plan, label: string): Plan => {
  const next = addGuestType(plan, label);
  const added = next.ticketing.guestTypes.find((g) => !plan.ticketing.guestTypes.some((o) => o.key === g.key));
  return added ? adoptNewStatus(next, added.key) : next;
};

/** What a type gives, read from its rule and from the bracelets that name it. */
function givenTo(plan: Plan, status: string): { ticket: string; bracelets: string[]; drinks: number; meals: number } {
  const rule = benefitRuleFor(plan.catering.rules, status);
  const figures = noHoursFigures(rule);
  return {
    ticket: plan.ticketing.ticketTypes.find((t) => t.key === rule.ticketTypeKey)?.label ?? 'par défaut',
    bracelets: plan.ticketing.bracelets.filter((b) => b.defaultFor.includes(status)).map((b) => b.label),
    drinks: figures.drinks,
    meals: figures.meals,
  };
}

export function GuestsScreen({ onGoToBenefits }: { onGoToBenefits(): void }) {
  const { plan, edit } = useLoadedPlan();
  const navigation = useNavigation();
  const [newType, setNewType] = useState('');
  const { guestTypes, extras } = plan.ticketing;

  const addType = (): void => {
    if (newType.trim() === '') return;
    edit((p) => withNewGuestType(p, newType), `type d'invité ${newType.trim()}`);
    setNewType('');
  };
  const addGuest = (status: string, label: string): void => {
    const key = nextExtraKey(plan);
    edit((p) => addExtraPerson(p, status), `invité ajouté (${label})`);
    navigation?.openPerson({ kind: 'extra', key });
  };
  const nameOf = (first: string, last: string): string => `${first} ${last}`.trim() || 'Sans nom';
  // A guest whose type was removed some other way still shows, under its own key.
  const orphans = extras.filter((x) => !guestTypes.some((g) => g.key === x.status));

  return (
    <div className="screen is-wide">
      <div className="screen-main">
        <div className="toolbar">
          <strong>
            {extras.length} invité{extras.length > 1 ? 's' : ''}
          </strong>
          <span className="toolbar-sep" />
          <span className="toolbar-note">
            Les personnes que seule l'entrée connaît. Les invités d'un artiste sont dans Logistique, Artistes.
          </span>
        </div>
        <div className="screen-body guests">
          <section className="card">
            <h2>Types d'invité</h2>
            <p className="panel-sub">
              Ce qu'un type donne (billet, bracelets, tickets boisson et repas) se règle dans les Contreparties, comme pour tout
              le monde. Un nouvel invité prend ces chiffres, qui se changent ensuite sur sa fiche.{' '}
              <button type="button" className="btn is-link" onClick={onGoToBenefits}>
                Ouvrir les Contreparties
              </button>
            </p>
            <table className="guests-types">
              <thead>
                <tr>
                  <th>Type</th>
                  <th>Invités</th>
                  <th>Billet</th>
                  <th>Bracelets</th>
                  <th>Boissons</th>
                  <th>Repas</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {guestTypes.map((type) => {
                  const holders = guestTypeHolders(plan, type.key);
                  const given = givenTo(plan, type.key);
                  return (
                    <tr key={type.key}>
                      <td>
                        <input
                          className="select"
                          name={`guest-type-label-${type.key}`}
                          autoComplete="off"
                          value={type.label}
                          aria-label="Nom du type d'invité"
                          onChange={(event) => edit((p) => setGuestType(p, type.key, { label: event.target.value }), `type d'invité ${type.label}`)}
                        />
                      </td>
                      <td>{holders}</td>
                      <td>{given.ticket}</td>
                      <td>{given.bracelets.length > 0 ? given.bracelets.join(', ') : 'aucun'}</td>
                      <td>{given.drinks}</td>
                      <td>{given.meals}</td>
                      <td>
                        <button
                          className="btn is-icon is-danger"
                          disabled={holders > 0}
                          title={holders > 0 ? `${holders} invité(s) sont de ce type : changez leur type avant de le retirer` : `Retirer ${type.label}`}
                          onClick={() => edit((p) => deleteGuestType(p, type.key), `retrait du type ${type.label}`)}
                        >
                          ✕
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <span className="setup-confirm">
              <input
                className="select"
                placeholder="Nom d'un type d'invité"
                name="new-guest-type"
                autoComplete="off"
                value={newType}
                onChange={(event) => setNewType(event.target.value)}
                onKeyDown={(event) => event.key === 'Enter' && addType()}
              />
              <button className="btn" disabled={newType.trim() === ''} onClick={addType}>
                Ajouter un type d'invité
              </button>
            </span>
          </section>

          {[...guestTypes.map((t) => ({ key: t.key, label: t.label, known: true })), ...(orphans.length > 0 ? [{ key: '', label: 'Type retiré', known: false }] : [])].map(
            (type) => {
              const people = type.known ? extras.filter((x) => x.status === type.key) : orphans;
              return (
                <section key={type.key || 'orphans'} className="card">
                  <div className="guests-head">
                    <h2>
                      {type.label} <span className="people-meta">({people.length})</span>
                    </h2>
                    {type.known && (
                      <button type="button" className="btn" onClick={() => addGuest(type.key, type.label)}>
                        Ajouter un invité
                      </button>
                    )}
                  </div>
                  {people.length === 0 ? (
                    <p className="panel-sub">Personne pour l'instant.</p>
                  ) : (
                    <table className="guests-list">
                      <thead>
                        <tr>
                          <th>Nom</th>
                          <th>Téléphone</th>
                          <th>E-mail</th>
                          <th>Boissons</th>
                          <th>Repas</th>
                          <th>Au catering</th>
                        </tr>
                      </thead>
                      <tbody>
                        {people.map((x) => (
                          <tr
                            key={x.key}
                            className="is-clickable"
                            tabIndex={0}
                            title="Ouvrir sa fiche"
                            onClick={() => navigation?.openPerson({ kind: 'extra', key: x.key })}
                            onKeyDown={(event) => event.key === 'Enter' && navigation?.openPerson({ kind: 'extra', key: x.key })}
                          >
                            <td>{nameOf(x.firstName, x.lastName)}</td>
                            <td>{x.phone}</td>
                            <td>{x.email ?? ''}</td>
                            <td>{x.drinkTickets}</td>
                            <td>{x.mealTickets}</td>
                            <td>
                              {(x.mealServiceKeys ?? []).length > 0
                                ? `${(x.mealServiceKeys ?? []).length} repas${(x.diet ?? '').trim() !== '' ? `, ${x.diet}` : ''}`
                                : 'non'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </section>
              );
            },
          )}
        </div>
      </div>
    </div>
  );
}
