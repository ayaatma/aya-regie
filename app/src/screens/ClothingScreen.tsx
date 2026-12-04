/**
 * Logistique > Vêtements, since 2026-11-05: what to order, then who gets which garment, built like
 * the Catering. It was a set of columns in Personnes. Everything is derived (`clothingLinesOf`,
 * `clothingReport`); a field changed here is the régisseur's disagreement, green, one arrow from undone.
 */

import { useMemo, useState } from 'react';

import {
  CLOTHING_CUT_LABEL,
  clothingLinesOf,
  clothingOrderCsv,
  clothingPeopleCsv,
  clothingReport,
  ticketingReport,
  type ClothingLine,
  type TicketingRow,
} from '../engine.ts';
import { ClothingLineFields } from '../components/ClothingSection.tsx';
import { personLabel } from '../components/DoorFields.tsx';
import { downloadText, today } from '../components/download.ts';
import { PersonMark } from '../components/PersonMark.tsx';
import { useLoadedPlan } from '../store/store.tsx';
import { matchesName } from './peopleFilter.ts';

type Filter = 'prevus' | 'tous' | 'main' | 'manque';

const FILTER_LABEL: Record<Filter, string> = {
  prevus: 'Ont un vêtement',
  tous: 'Tout le monde',
  manque: 'Taille ou coupe manquante',
  main: 'Modifiés à la main',
};

/** What to buy: one line per garment, size and cut, the unconfirmed apart. */
function ClothingOrder({ rows }: { rows: readonly TicketingRow[] }) {
  const { plan } = useLoadedPlan();
  const order = useMemo(() => clothingReport(plan, rows), [plan, rows]);
  return (
    <section className="screen-card clothing-order">
      <div className="toolbar">
        <strong>À commander</strong>
        {order.missingSizes > 0 && <span className="chip is-warn">{order.missingSizes} taille(s) manquante(s)</span>}
        {order.missingCuts > 0 && <span className="chip is-warn">{order.missingCuts} coupe(s) manquante(s)</span>}
        <span className="toolbar-sep" />
        <button className="btn" onClick={() => downloadText(`vetements-commande-${today()}.csv`, clothingOrderCsv(order))}>
          Exporter la commande
        </button>
        <button className="btn" onClick={() => downloadText(`vetements-personnes-${today()}.csv`, clothingPeopleCsv(order))}>
          Exporter la liste par personne
        </button>
      </div>
      {order.totals.length === 0 ? (
        <p className="pool-empty">Aucun vêtement prévu pour l'instant. Les statuts se cochent dans les Contreparties.</p>
      ) : (
        <table className="clothing-totals">
          <thead>
            <tr>
              <th>Vêtement</th>
              <th>Taille</th>
              <th>Coupe</th>
              <th title="Personnes validées et inscriptions">Quantité</th>
              <th title="Liste d'attente et Réserve, non comptées dans la quantité">À confirmer</th>
            </tr>
          </thead>
          <tbody>
            {order.totals.map((total) => (
              <tr key={`${total.type.key}|${total.size}|${total.cut ?? ''}`} className={total.size === '' ? 'is-missing' : undefined}>
                <td>{total.type.label}</td>
                <td>{total.size === '' ? 'Taille manquante' : total.size}</td>
                <td>{total.cut ? CLOTHING_CUT_LABEL[total.cut] : ''}</td>
                <td>{total.firm}</td>
                <td>{total.toConfirm > 0 ? total.toConfirm : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

export function ClothingScreen({ onGoToSetup }: { onGoToSetup(): void }) {
  const { plan, index } = useLoadedPlan();
  const [filter, setFilter] = useState<Filter>('prevus');
  const [search, setSearch] = useState('');

  if (!plan.clothing.enabled) {
    return (
      <div className="screen is-wide">
        <div className="screen-main">
          <div className="screen-body">
            <div className="card">
              <h1>Vêtements</h1>
              <p>Cet événement ne distribue pas de vêtements. Ils s'activent dans les Contreparties.</p>
              <div className="card-actions">
                <button className="btn is-primary" onClick={onGoToSetup}>
                  Ouvrir les Contreparties
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const { rows } = ticketingReport(plan, index);
  const linesOf = (row: TicketingRow): ClothingLine[] => clothingLinesOf(plan, row.kind, row.key, row.statuses.map((s) => s.status));
  const people = rows.filter((row) => {
    if (!matchesName(row, search)) return false;
    const lines = linesOf(row);
    if (filter === 'prevus') return lines.some((l) => l.wanted);
    if (filter === 'main') return lines.some((l) => l.byHand);
    if (filter === 'manque') return lines.some((l) => l.wanted && (l.missingSize || l.missingCut));
    return true;
  });

  return (
    <div className="screen is-wide">
      <div className="screen-main">
        <div className="toolbar">
          <strong>Vêtements</strong>
          <span className="toolbar-note">Un choix changé à la main reste en vert, sa flèche le rend au statut et au formulaire.</span>
          <span className="toolbar-sep" />
          <label className="toolbar-field">
            <input
              className="select"
              placeholder="Chercher un nom"
              name="clothing-search"
              autoComplete="off"
              value={search}
              aria-label="Chercher une personne"
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
        </div>
        <div className="screen-body">
          <ClothingOrder rows={rows} />
          <section className="screen-card">
            <div className="setup-group-head">
              <span className="setup-group-title">Qui reçoit quoi</span>
              <span className="panel-tabs is-single">
                {(Object.keys(FILTER_LABEL) as Filter[]).map((tab) => (
                  <button key={tab} className="panel-tab" aria-current={filter === tab} onClick={() => setFilter(tab)}>
                    {FILTER_LABEL[tab]}
                  </button>
                ))}
              </span>
              <span className="people-meta">
                {people.length} personne{people.length > 1 ? 's' : ''}
              </span>
            </div>
            <div className="screen-scroll">
              <table className="setup-table catering-table clothing-table">
                <thead>
                  <tr>
                    <th>Personne</th>
                    {plan.clothing.types.map((type) => (
                      <th key={type.key}>{type.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {people.map((row) => {
                    const who = personLabel(row);
                    const lines = linesOf(row);
                    return (
                      <tr key={`${row.kind}|${row.key}`} data-person={`${row.kind}|${row.key}`}>
                        <td className="catering-who">
                          {(row.kind === 'benevole' || row.kind === 'orga' || row.kind === 'artiste') && <PersonMark kind={row.kind} personKey={row.key} />} {who}
                          {row.applicationStatus === 'annule' && <span className="people-meta"> · annulé·e, hors commande</span>}
                        </td>
                        {plan.clothing.types.map((type) => {
                          const line = lines.find((l) => l.type.key === type.key);
                          return <td key={type.key}>{line && <ClothingLineFields row={row} who={who} line={line} bare />}</td>;
                        })}
                      </tr>
                    );
                  })}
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
