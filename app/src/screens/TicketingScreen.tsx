/**
 * Logistique > Billetterie, since 2026-11-05: what the door hands to each person, built like the
 * Catering, totals on top and the people below, each field the régisseur's to change. The door's
 * list leaves from here too. Personnes reads these same values, in its « Contreparties » columns.
 *
 * NOTHING HERE COUNTS ANYTHING ITSELF: `ticketingReport` for the lines, `doorTotals` for the top,
 * counted on the same people as the exported list.
 *
 * An extra's figures are their own, written in their own record: `DoorFields` has no field for them,
 * so the line writes them here, as Personnes did until then.
 */

import { useState } from 'react';

import { doorTotals, ticketingCsv, ticketingReport, type TicketingReport, type TicketingRow } from '../engine.ts';
import { downloadText, today } from '../components/download.ts';
import {
  BackArrow,
  BraceletSelect,
  DrinksField,
  TicketSelect,
  drinksDiffer,
  personLabel,
  useBenefitResets,
} from '../components/DoorFields.tsx';
import { NumberField } from '../components/NumberField.tsx';
import { PersonMark } from '../components/PersonMark.tsx';
import { setExtraPerson } from '../store/ticketingEdits.ts';
import { useLoadedPlan } from '../store/store.tsx';
import { matchesName } from './peopleFilter.ts';

type Filter = 'liste' | 'tous' | 'main';

const isByHand = (row: TicketingRow): boolean => row.ticketByHand || row.braceletsByHand || drinksDiffer(row);

export function TicketingScreen({ onGoToSetup }: { onGoToSetup(): void }) {
  const { plan, index } = useLoadedPlan();
  const [filter, setFilter] = useState<Filter>('liste');
  const [search, setSearch] = useState('');
  const [withPhones, setWithPhones] = useState(false);

  const report = ticketingReport(plan, index);
  const totals = doorTotals(plan, report);
  const reserve = new Set(plan.reserve);
  const onDoorList = (row: TicketingRow): boolean =>
    row.applicationStatus !== 'annule' && (plan.ticketing.reserveOnDoorList || !(row.kind === 'benevole' && reserve.has(row.key)));
  const people = report.rows.filter((row) => {
    if (!matchesName(row, search)) return false;
    if (filter === 'liste') return onDoorList(row);
    if (filter === 'main') return isByHand(row);
    return true;
  });
  const nothingDefined = report.ticketTypes.length === 0 || report.bracelets.length === 0;

  return (
    <div className="screen is-wide">
      <div className="screen-main">
        <div className="toolbar">
          <strong>Billetterie</strong>
          <span className="toolbar-note">Une valeur changée à la main reste en vert, sa flèche la rend aux réglages.</span>
          <span className="toolbar-sep" />
          <label className="toolbar-field">
            <input
              className="select"
              placeholder="Chercher un nom"
              name="ticketing-search"
              autoComplete="off"
              value={search}
              aria-label="Chercher une personne"
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <label
            className="checkline"
            title="Une donnée personnelle: à ne cocher que si la liste reste entre les mains des responsables"
          >
            <input type="checkbox" checked={withPhones} onChange={(event) => setWithPhones(event.target.checked)} />
            Téléphones
          </label>
          <button
            className="btn"
            title="La liste de l'accueil: statuts, billets, tickets, bracelets et remarques"
            onClick={() =>
              downloadText(`billetterie-${today()}${withPhones ? '-avec-telephones' : ''}.csv`, ticketingCsv(plan, index, withPhones))
            }
          >
            Exporter la liste d'entrée
          </button>
        </div>

        <div className="screen-body">
          {nothingDefined && (
            <p className="screen-card-note ticketing-note">
              {report.ticketTypes.length === 0 && "Aucun billet d'entrée"}
              {report.ticketTypes.length === 0 && report.bracelets.length === 0 && ' et '}
              {report.bracelets.length === 0 && (report.ticketTypes.length === 0 ? 'aucun bracelet' : 'Aucun bracelet')}
              {" n'est défini pour cet événement. "}
              <button className="btn is-small" onClick={onGoToSetup}>
                Ouvrir les Contreparties
              </button>
            </p>
          )}

          <section className="screen-card">
            <div className="setup-group-head">
              <span className="setup-group-title">Ce qu'il faut préparer</span>
              <span className="people-meta">pour les {totals.people} personnes de la liste d'entrée</span>
            </div>
            <ul className="door-totals">
              <li>
                <strong>{totals.drinks}</strong> tickets boisson
              </li>
              {totals.tickets.map((ticket) => (
                <li key={ticket.key}>
                  <strong>{ticket.count}</strong> {ticket.label}
                </li>
              ))}
              {totals.bracelets.map((bracelet) => (
                <li key={bracelet.key}>
                  <strong>{bracelet.count}</strong> bracelets {bracelet.label}
                </li>
              ))}
            </ul>
          </section>

          <section className="screen-card">
            <div className="setup-group-head">
              <span className="setup-group-title">Qui reçoit quoi</span>
              <span className="panel-tabs is-single">
                {(['liste', 'tous', 'main'] as const).map((tab) => (
                  <button key={tab} className="panel-tab" aria-current={filter === tab} onClick={() => setFilter(tab)}>
                    {tab === 'liste' ? "Sur la liste d'entrée" : tab === 'tous' ? 'Tout le monde' : 'Modifiés à la main'}
                  </button>
                ))}
              </span>
              <span className="people-meta">
                {people.length} personne{people.length > 1 ? 's' : ''}
              </span>
            </div>
            <div className="screen-scroll">
              <table className="setup-table catering-table ticketing-table">
                <thead>
                  <tr>
                    <th>Personne</th>
                    <th>Statut</th>
                    <th>Tickets boisson</th>
                    <th>Billet d'entrée</th>
                    <th>Bracelets</th>
                  </tr>
                </thead>
                <tbody>
                  {people.map((row) => (
                    <TicketingLine key={`${row.kind}|${row.key}`} row={row} report={report} onList={onDoorList(row)} />
                  ))}
                </tbody>
              </table>
            </div>
            {people.length === 0 && <p className="panel-sub catering-empty">Personne ne correspond.</p>}
          </section>
        </div>
      </div>
    </div>
  );
}

function TicketingLine({ row, report, onList }: { row: TicketingRow; report: TicketingReport; onList: boolean }) {
  const { plan, edit } = useLoadedPlan();
  const who = personLabel(row);
  const back = useBenefitResets(row, report, who);
  const extra = row.kind === 'extra' ? plan.ticketing.extras.find((x) => x.key === row.key) : undefined;
  return (
    <tr data-person={`${row.kind}|${row.key}`}>
      <td className="catering-who">
        {(row.kind === 'benevole' || row.kind === 'orga' || row.kind === 'artiste') && <PersonMark kind={row.kind} personKey={row.key} />} {who}
        {!onList && <span className="people-meta"> · hors liste d'entrée</span>}
      </td>
      <td>
        {row.statuses.map((tag) => (
          <span key={tag.label} className={`chip is-status is-${tag.status}`}>
            {tag.label}
          </span>
        ))}
      </td>
      <td className={`catering-count${drinksDiffer(row) ? ' is-by-hand' : ''}`}>
        {extra ? (
          <NumberField
            value={extra.drinkTickets}
            ariaLabel={`Tickets boisson de ${who}`}
            name={`door-extra-drinks-${row.key}`}
            onCommit={(value) => edit((p) => setExtraPerson(p, row.key, { drinkTickets: Math.round(value ?? 0) }), `tickets boisson de ${who}`)}
          />
        ) : (
          <DrinksField row={row} report={report} who={who} />
        )}
        {drinksDiffer(row) && <BackArrow title="Revenir à la valeur par défaut" onBack={back.drinks} />}
      </td>
      <td>
        <TicketSelect row={row} report={report} who={who} />
        {row.ticketByHand && <BackArrow title="Revenir à la valeur par défaut" onBack={back.ticket} />}
      </td>
      <td>
        <span className="door-bracelets">
          <BraceletSelect row={row} report={report} who={who} />
          {row.braceletsByHand && <BackArrow title="Revenir à la valeur par défaut" onBack={back.bracelets} />}
        </span>
      </td>
    </tr>
  );
}
