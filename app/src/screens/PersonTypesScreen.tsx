/**
 * Suivi > Types de personnes, since 2026-11-05: what sets the kinds of person apart, read only. The
 * lines and the figures are `personTypesSummary`, the numbers of people `ticketingReport`.
 */

import { personTypesSummary, ticketingReport, type PersonTypeLine } from '../engine.ts';
import { useLoadedPlan } from '../store/store.tsx';

export function PersonTypesScreen({ onGoToSetup }: { onGoToSetup(): void }) {
  const { plan, index } = useLoadedPlan();
  const summary = personTypesSummary(plan);
  const { byStatus } = ticketingReport(plan, index);
  const span = summary.columns.length + 1;

  const lines = (title: string, rows: readonly PersonTypeLine[]) => (
    <>
      <tr>
        <th colSpan={span} className="setup-group-title" scope="colgroup">
          {title}
        </th>
      </tr>
      {rows.map((line) => (
        <tr key={line.label}>
          <td>{line.label}</td>
          {line.cells.map((cell, i) => (
            <td key={summary.columns[i]!.status} className={cell === 'Non' || cell === 'Aucun' || cell === 'Non concerné' ? 'is-no' : undefined}>
              {cell}
            </td>
          ))}
        </tr>
      ))}
    </>
  );

  return (
    <div className="screen is-wide">
      <div className="screen-main">
        <div className="toolbar">
          <strong>Types de personnes</strong>
          <span className="toolbar-note">Ce qui distingue chaque type, à titre de rappel: rien ne se modifie ici.</span>
          <span className="toolbar-sep" />
          <button className="btn" onClick={onGoToSetup}>
            Modifier les contreparties
          </button>
        </div>
        <div className="screen-body">
          <section className="screen-card">
            {!plan.catering.rules.enabled && (
              <p className="people-meta is-warn types-note">
                Le catering est désactivé sur cet événement: les repas et les tickets boisson calculés restent à zéro.
              </p>
            )}
            <div className="screen-scroll">
              <table className="setup-table types-table">
                <thead>
                  <tr>
                    <th />
                    {summary.columns.map((column) => (
                      <th key={column.status} scope="col">
                        {column.label}
                        <br />
                        <span className="people-meta">
                          {byStatus[column.status] ?? 0} personne{(byStatus[column.status] ?? 0) > 1 ? 's' : ''}
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {lines('Par définition', summary.facts)}
                  {lines('Contreparties de cet événement', summary.benefits)}
                </tbody>
              </table>
            </div>
            <p className="people-meta types-note">
              Quelqu'un qui a deux statuts suit la règle de celui qui passe devant: Artiste, Responsable, Prestataire,
              Staff, Bénévole. Ses bracelets et ses vêtements s'additionnent. Tout peut ensuite changer personne par
              personne, dans Logistique.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
