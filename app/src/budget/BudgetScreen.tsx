/**
 * Le Budget, 2026-11-19: the group's frame. One component for every tab of the group, so they
 * share the scenario picker, the alerts and the fiche on the right.
 *
 * Reserved to the régisseurs by the database (migration 78, writable_events): every member of
 * this application is one, a Responsable or a code reaches none of it.
 */

import { useCallback, useMemo, useState } from 'react';

import { useLoadedPlan } from '../store/store.tsx';
import { lotoMode } from '../engine.ts';
import { docItems } from './budgetStore.ts';
import { alerts, defaultDoc, type BudgetDoc } from './model.ts';
import { useBudget, type BudgetApi } from './useBudget.tsx';
import { ArtistDrawer, LineDrawer, LotDrawer, MerchDrawer, PieceDrawer, StaffDrawer } from './drawers.tsx';
import { SyntheseView } from './views/Synthese.tsx';
import { BudgetLinesView } from './views/Budget.tsx';
import { StaffView } from './views/Staff.tsx';
import { ArtistsView } from './views/Artists.tsx';
import { MerchView } from './views/Merch.tsx';
import { LotsView } from './views/Lots.tsx';
import { TresoView } from './views/Treso.tsx';
import { ScenariosView } from './views/Scenarios.tsx';
import { SoirView } from './views/Soir.tsx';
import { BilanView } from './views/Bilan.tsx';
import { ParamsView } from './views/Params.tsx';
import { RefsView } from './views/Refs.tsx';

export type BudgetView =
  | 'budget-synthese'
  | 'budget-depenses'
  | 'budget-staff'
  | 'budget-artistes'
  | 'budget-merch'
  | 'budget-lots'
  | 'budget-refs'
  | 'budget-treso'
  | 'budget-scenarios'
  | 'budget-soir'
  | 'budget-bilan'
  | 'budget-params';

export const BUDGET_TABS: Array<{ id: BudgetView; label: string }> = [
  { id: 'budget-synthese', label: 'Synthèse' },
  { id: 'budget-depenses', label: 'Budget' },
  { id: 'budget-staff', label: 'Staff' },
  { id: 'budget-artistes', label: 'Contrats artistes' },
  { id: 'budget-merch', label: 'Merch' },
  { id: 'budget-lots', label: 'Lots du loto' },
  { id: 'budget-refs', label: 'Prévisionnels' },
  { id: 'budget-treso', label: 'Trésorerie' },
  { id: 'budget-scenarios', label: 'Scénarios' },
  { id: 'budget-soir', label: 'Soir J' },
  { id: 'budget-bilan', label: 'Bilan' },
  { id: 'budget-params', label: 'Paramètres' },
];

export type Open = { kind: 'line' | 'piece' | 'staff' | 'artist' | 'merch' | 'lot'; id: string } | null;

/** What every view receives. */
export interface ViewProps {
  api: BudgetApi & { doc: BudgetDoc };
  open: (o: Open) => void;
  opened: Open;
  go: (screen: string) => void;
}

// A fiche asked from another tab (an alert, a link): picked up by the next mount.
let pendingOpen: Open = null;

export function BudgetScreen({ view: asked, onGo }: { view: BudgetView; onGo: (screen: string) => void }) {
  const api = useBudget();
  const { plan } = useLoadedPlan();
  // Out of the Mode Loto Tekno the lots tab is gone; a view remembered on it opens the Synthèse.
  const loto = lotoMode(plan);
  const view: BudgetView = asked === 'budget-lots' && !loto ? 'budget-synthese' : asked;
  const [opened, setOpened] = useState<Open>(() => {
    const p = pendingOpen;
    pendingOpen = null;
    return p;
  });
  const [starting, setStarting] = useState(false);
  const close = useCallback(() => setOpened(null), []);
  const go = useCallback(
    (screen: string, then?: Open) => {
      pendingOpen = then ?? null;
      onGo(screen);
    },
    [onGo],
  );
  const doc = api.doc;
  const warnings = useMemo(() => (doc ? alerts(doc, api.facts) : []), [doc, api.facts]);

  if (doc === undefined) {
    return (
      <div className={`screen is-wide ${opened ? 'has-drawer' : ''}`}>
        <div className="screen-main">
          <div className="screen-body">{api.problem ? <p className="issue">{api.problem}</p> : <p className="panel-sub">Lecture du budget…</p>}</div>
        </div>
      </div>
    );
  }

  if (doc === null) {
    const start = async (): Promise<void> => {
      setStarting(true);
      try {
        await api.saveAll(docItems(defaultDoc(plan.startISO, { loto, eventName: plan.name })));
      } catch (error) {
        api.setProblem((error as Error).message);
      } finally {
        setStarting(false);
      }
    };
    return (
      <div className={`screen is-wide ${opened ? 'has-drawer' : ''}`}>
        <div className="screen-main">
          <div className="screen-body">
            <div className="screen-card bud-pad bud-start">
              <h2>Le budget de l’événement</h2>
              <p>
                Le prévisionnel, les devis et les factures, les salaires, les contrats des artistes, le merch, {loto ? 'les lots du loto, ' : ''}la trésorerie, les caisses du soir et le bilan, au même
                endroit. Réservé aux régisseurs.
              </p>
              <p className="panel-sub">
                Le démarrage pose les postes, les profils de rémunération, la grille par fonction, quatre scénarios et les lignes déjà liées à l’outil (catering,
                vêtements, artistes, staff, merch, SACEM, bar). Les montants, les tarifs et les pièces s’ajoutent ensuite, à la main ou par import des feuilles
                existantes (onglets Budget, Staff et Paramètres).
              </p>
              {api.problem && <p className="issue">{api.problem}</p>}
              <button className="btn is-primary" disabled={starting} onClick={() => void start()}>
                {starting ? 'Création…' : 'Démarrer le budget'}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const full = { ...api, doc };
  const props: ViewProps = { api: full, open: setOpened, opened, go: (s) => go(s) };
  const scenarios = [...doc.scenarios].sort((a, b) => a.sort - b.sort);
  const bad = warnings.filter((w) => w.level === 'bad').length;

  return (
    <div className={`screen is-wide ${opened ? 'has-drawer' : ''}`}>
      <div className="screen-main">
        <div className="toolbar">
          <strong>{BUDGET_TABS.find((t) => t.id === view)?.label}</strong>
          <span className="toolbar-sep" />
          <span className="panel-sub bud-seg-label">Scénario</span>
          <div className="bud-seg" role="group" aria-label="Scénario">
            {scenarios.map((s) => (
              <button key={s.id} aria-pressed={api.scenId === s.id} onClick={() => api.setScenId(s.id)} title={s.trend ? 'Calculé depuis les ventes HelloAsso, projetées avec la part vendue au même moment l’an dernier.' : undefined}>
                {s.name}
                {s.trend ? ' ⛓' : ''}
              </button>
            ))}
          </div>
          <span style={{ flex: 1 }} />
          {warnings.length > 0 && (
            <button className={`chip ${bad ? 'is-bad' : 'is-warn'}`} onClick={() => go('budget-synthese')} title="Voir la liste dans la Synthèse">
              {warnings.length} point{warnings.length > 1 ? 's' : ''} à surveiller
            </button>
          )}
          <button className="btn is-small" onClick={() => void api.reload()} title="Relire le budget (les changements d’un autre régisseur)">
            Actualiser
          </button>
        </div>
        <div className="screen-body bud-body">
          {api.problem && (
            <p className="issue">
              {api.problem}{' '}
              <button className="btn is-small" onClick={() => api.setProblem(null)}>
                OK
              </button>
            </p>
          )}
          {view === 'budget-synthese' && <SyntheseView {...props} alerts={warnings} goOpen={go} />}
          {view === 'budget-depenses' && <BudgetLinesView {...props} />}
          {view === 'budget-staff' && <StaffView {...props} />}
          {view === 'budget-artistes' && <ArtistsView {...props} />}
          {view === 'budget-merch' && <MerchView {...props} />}
          {view === 'budget-lots' && <LotsView {...props} />}
          {view === 'budget-refs' && <RefsView {...props} />}
          {view === 'budget-treso' && <TresoView {...props} />}
          {view === 'budget-scenarios' && <ScenariosView {...props} />}
          {view === 'budget-soir' && <SoirView {...props} />}
          {view === 'budget-bilan' && <BilanView {...props} />}
          {view === 'budget-params' && <ParamsView {...props} />}
        </div>
      </div>
      {opened?.kind === 'line' && <LineDrawer {...props} id={opened.id} onClose={close} />}
      {opened?.kind === 'piece' && <PieceDrawer {...props} id={opened.id} onClose={close} />}
      {opened?.kind === 'staff' && <StaffDrawer {...props} id={opened.id} onClose={close} />}
      {opened?.kind === 'artist' && <ArtistDrawer {...props} id={opened.id} onClose={close} />}
      {opened?.kind === 'merch' && <MerchDrawer {...props} id={opened.id} onClose={close} />}
      {opened?.kind === 'lot' && <LotDrawer {...props} id={opened.id} onClose={close} />}
    </div>
  );
}

export function goWithOpen(go: (screen: string) => void, screen: string): void {
  go(screen);
}
