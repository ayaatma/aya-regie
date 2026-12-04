/**
 * La compta de l'association, 2026-11-22 (étape 1). A level above the events: the association's
 * bank accounts, their statements, the reconciliation, the projects, the members. Its own page,
 * never mixed with an event's screens: the top bar says where one is (« Aya Régie · <association>
 * · Compta de l'association ») and how to go back.
 *
 * Synthèse, Projets and Membres are here; Comptes bancaires (import and rapprochement) is in
 * Rapprochement.tsx.
 */

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { PeerDots, PeersBar, peerSpots } from '../components/Collaboration.tsx';
import { SavePoints } from '../components/SavePoints.tsx';
import { EcrituresView, PlanComptableView, ResultatView, TresoAssocView } from './Books.tsx';

import { Kpi } from '../budget/useBudget.tsx';
import {
  addMember,
  comptaTable,
  attachEvent,
  freeEvents,
  listMembers,
  removeMember,
  renameAssociation,
  ROLE_HINT,
  ROLE_LABEL,
  setMemberRole,
  type AssocEvent,
  type AssocMember,
  type AssocRole,
  type Association,
} from './comptaStore.ts';
import { accountStates, byProject, frDate, money, years } from './model.ts';
import { projectName } from './names.ts';
import { newId } from '../budget/model.ts';
import { PrevuView } from './PrevuView.tsx';
import { RapprochementView } from './Rapprochement.tsx';
import { useCompta, type ComptaApi } from './useCompta.ts';

type Tab = 'synthese' | 'comptes' | 'ecritures' | 'resultat' | 'treso' | 'prevu' | 'projets' | 'plan' | 'membres' | 'sauvegardes';
const TABS: Array<[Tab, string]> = [
  ['synthese', 'Synthèse'],
  ['comptes', 'Banque'],
  // Étape 3, 2026-11-24: the books as the trésorière keeps them.
  ['ecritures', 'Écritures'],
  ['resultat', 'Résultat'],
  ['treso', 'Trésorerie'],
  ['prevu', 'Prévu / réalisé'],
  ['projets', 'Projets'],
  ['plan', 'Plan comptable'],
  ['membres', 'Membres'],
  ['sauvegardes', 'Sauvegardes'],
];

export function ComptaScreen({ association, onLeave, leaveLabel }: { association: Association; onLeave: () => void; leaveLabel: string }) {
  const api = useCompta(association.id, association.role === 'tresorier');
  const [tab, setTabState] = useState<Tab>('synthese');
  const setTab = (t: Tab): void => {
    setTabState(t);
    api.setScreen(t);
  };
  const spots = peerSpots(api.peers);
  const table = useMemo(() => comptaTable(association.id), [association.id]);
  const [name, setName] = useState(association.name);

  // A first visit by a trésorier: the association's own running costs get their project.
  const { loading, doc, canWrite, write } = api;
  useEffect(() => {
    if (!loading && canWrite && doc.projects.length === 0) void write([{ kind: 'project', data: { id: newId('PR'), name: 'Fonctionnement de l’association', sort: 0 } }]);
  }, [loading, canWrite, doc.projects.length, write]);

  const open = doc.lines.filter((l) => !l.assign && !l.source).length;
  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-brand" title={`${name} : compta de l’association`}>
          <img className="brand-logo" src="/favicon-192.png" alt="" />
          Aya Régie<span>{name} · Compta de l’association</span>
        </div>
        <nav className="tabs" aria-label="Compta de l’association">
          {TABS.map(([id, label]) => (
            <button key={id} className="tab" aria-current={tab === id} onClick={() => setTab(id)}>
              {label}
              <PeerDots spots={spots.filter((s) => s.screen === id)} />
              {id === 'comptes' && open > 0 && <span className="tab-badge is-quiet">{open}</span>}
            </button>
          ))}
        </nav>
        <div className="topbar-right">
          <PeersBar peers={api.peers} remote={api.remote} screenLabel={(s) => TABS.find((t) => t[0] === s)?.[1] ?? null} where="sur cette compta" />
          <span className={`save-state ${api.saving ? 'is-dirty' : ''}`} title={api.saving ? 'Enregistrement en cours' : api.savedAt ? 'Tout est enregistré' : 'Aucune modification depuis l’ouverture'}>
            {api.saving ? '⌛ ...' : api.savedAt ? `🔗 à ${new Date(api.savedAt).toTimeString().slice(0, 5)}` : ''}
          </span>
          <span className="chip" title={ROLE_HINT[association.role]}>
            {ROLE_LABEL[association.role]}
          </span>
          <button className="btn is-small" onClick={() => void api.reload()} title="Relire la compta (les changements d’une autre personne)">
            Actualiser
          </button>
          <button className="btn is-small" onClick={onLeave}>
            ← {leaveLabel}
          </button>
        </div>
      </header>
      {api.problem ? (
        <div className="banner is-error">
          {api.problem}
          <div className="banner-actions">
            <button className="btn" onClick={() => api.setProblem(null)}>
              OK
            </button>
          </div>
        </div>
      ) : (
        <div />
      )}
      <div className="screen is-wide">
        <div className="screen-main">
          <div className="toolbar">
            <strong>{TABS.find((t) => t[0] === tab)![1]}</strong>
          </div>
          <div className="screen-body bud-body">
            {api.loading ? (
              <p className="bud-faint">Lecture de la compta…</p>
            ) : (
              <>
                {tab === 'synthese' && <SyntheseView api={api} go={setTab} />}
                {tab === 'comptes' && <RapprochementView api={api} />}
                {tab === 'ecritures' && <EcrituresView api={api} org={name} />}
                {tab === 'resultat' && <ResultatView api={api} />}
                {tab === 'treso' && <TresoAssocView api={api} />}
                {tab === 'plan' && <PlanComptableView api={api} />}
                {tab === 'prevu' && <PrevuView api={api} />}
                {tab === 'projets' && <ProjetsView api={api} association={association} name={name} onRename={setName} />}
                {tab === 'membres' && <MembresView association={association} />}
                {tab === 'sauvegardes' && (
                  <SavePoints
                    table={table}
                    scope="compta"
                    owner={{ id: association.id, name }}
                    canWrite={api.canWrite}
                    onRestored={() => {
                      void api.reload();
                      api.changed();
                    }}
                  />
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Synthèse
// ---------------------------------------------------------------------------

function SyntheseView({ api, go }: { api: ComptaApi; go: (t: Tab) => void }) {
  const { doc } = api;
  const ys = years(doc);
  const [year, setYear] = useState(ys[0] ?? String(new Date().getFullYear()));
  const states = accountStates(doc);
  const rows = useMemo(() => byProject(doc, year).sort((a, b) => (a.projectId === null ? 1 : b.projectId === null ? -1 : projectName(api, a.projectId).localeCompare(projectName(api, b.projectId), 'fr'))), [doc, year, api]);
  const open = doc.lines.filter((l) => !l.assign);
  const total = states.reduce((t, s) => t + (s.balance ?? 0), 0);

  if (doc.accounts.length === 0) {
    return (
      <div className="screen-card bud-pad">
        <h3>Pas encore de relevé</h3>
        <p className="panel-sub">
          La compta de l’association part des relevés bancaires. Dans « Banque », importez les PDF de vos relevés : chaque compte est créé à son premier relevé, puis chaque ligne est
          rapprochée d’une pièce d’un événement ou classée dans un projet.
        </p>
        <button className="btn is-primary" onClick={() => go('comptes')}>
          Aller aux comptes bancaires
        </button>
      </div>
    );
  }

  return (
    <>
      <div className="bud-grid g4">
        <Kpi title="Trésorerie de l’association" value={money(total)}>
          {states.length} compte{states.length > 1 ? 's' : ''}, au dernier relevé de chacun
        </Kpi>
        <div className="is-click" onClick={() => go('comptes')}>
          <Kpi title="Lignes à rapprocher" value={open.length} tone={open.length ? 'neg' : undefined}>
            {money(open.reduce((t, l) => t + l.amount, 0))} au total
          </Kpi>
        </div>
      </div>

      <div className="screen-card">
        <div className="bud-toolbar">
          <b>Comptes</b>
        </div>
        <table className="bud-table">
          <thead>
            <tr>
              <th>Compte</th>
              <th>Banque</th>
              <th className="bud-r">Solde</th>
              <th>Au</th>
              <th className="bud-r">Relevés</th>
              <th className="bud-r">À rapprocher</th>
            </tr>
          </thead>
          <tbody>
            {states.map((s) => (
              <tr key={s.account.id}>
                <td>
                  <b>{s.account.name}</b> <span className="bud-faint">n° …{s.account.number.slice(-4)}</span>
                </td>
                <td className="bud-faint">{s.account.bank}</td>
                <td className="bud-r">{s.balance === null ? '–' : money(s.balance)}</td>
                <td>{frDate(s.at ?? undefined)}</td>
                <td className="bud-r">{s.statements}</td>
                <td className={`bud-r ${s.open ? 'bud-neg' : ''}`}>{s.open || '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="screen-card">
        <div className="bud-toolbar">
          <b>Par projet</b>
          <span className="bud-faint">Ce qui est entré et sorti des comptes, par projet, selon la date de l’opération. Les virements entre vos comptes ne comptent pour aucun projet.</span>
          <span style={{ flex: 1 }} />
          <span className="bud-faint">Exercice</span>
          <div className="bud-seg">
            {(ys.length ? ys : [year]).map((y) => (
              <button key={y} aria-pressed={y === year} onClick={() => setYear(y)}>
                {y}
              </button>
            ))}
          </div>
        </div>
        <table className="bud-table">
          <thead>
            <tr>
              <th>Projet</th>
              <th className="bud-r">Entré</th>
              <th className="bud-r">Sorti</th>
              <th className="bud-r">Solde</th>
              <th className="bud-r">Lignes</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.projectId ?? 'none'} className={r.projectId === null ? 'is-muted' : ''}>
                <td>{projectName(api, r.projectId)}</td>
                <td className="bud-r bud-pos">{r.credit ? money(r.credit) : '–'}</td>
                <td className="bud-r">{r.debit ? money(-r.debit) : '–'}</td>
                <td className={`bud-r ${r.credit - r.debit < 0 ? 'bud-neg' : 'bud-pos'}`}>{money(r.credit - r.debit)}</td>
                <td className="bud-r">{r.lines}</td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={5} className="bud-faint">
                  Aucune opération en {year}.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Projets
// ---------------------------------------------------------------------------

function ProjetsView({ api, association, name, onRename }: { api: ComptaApi; association: Association; name: string; onRename: (n: string) => void }) {
  const { doc, canWrite } = api;
  const [free, setFree] = useState<AssocEvent[]>([]);
  const [newName, setNewName] = useState('');
  const [assocName, setAssocName] = useState(name);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    if (canWrite) void freeEvents().then(setFree);
  }, [canWrite, api.assocEvents.length]);

  const add = (e: FormEvent): void => {
    e.preventDefault();
    const n = newName.trim();
    if (!n) return;
    void api.write([{ kind: 'project', data: { id: newId('PR'), name: n, sort: doc.projects.length } }]);
    setNewName('');
  };
  const attach = async (eventId: string, on: boolean): Promise<void> => {
    try {
      await attachEvent(association.id, eventId, on);
      await api.reload();
      setFree(await freeEvents());
    } catch (error) {
      setNote((error as Error).message);
    }
  };
  const used = (projectId: string): number => doc.lines.filter((l) => l.assign?.k === 'project' && l.assign.projectId === projectId).length;

  return (
    <>
      {note && (
        <p className="bud-note">
          {note}{' '}
          <button className="btn is-small" onClick={() => setNote(null)}>
            OK
          </button>
        </p>
      )}
      <div className="screen-card bud-pad">
        <h3>L’association</h3>
        {canWrite ? (
          <form
            className="bud-row"
            onSubmit={(e) => {
              e.preventDefault();
              const n = assocName.trim();
              if (!n || n === name) return;
              void renameAssociation(association.id, n)
                .then(() => onRename(n))
                .catch((error: Error) => setNote(error.message));
            }}
          >
            <input className="bud-input" value={assocName} onChange={(e) => setAssocName(e.target.value)} aria-label="Nom de l’association" />
            <button className="btn is-small" disabled={!assocName.trim() || assocName.trim() === name}>
              Renommer
            </button>
          </form>
        ) : (
          <p>{name}</p>
        )}
      </div>

      <div className="screen-card">
        <div className="bud-toolbar">
          <b>Les événements de l’outil</b>
          <span className="bud-faint">Chacun est un projet. Ses pièces et ses encaissements sont ceux de son onglet Compta.</span>
        </div>
        <table className="bud-table">
          <tbody>
            {api.assocEvents.map((e) => (
              <tr key={e.id}>
                <td>
                  <b>{e.name}</b> {e.startsAt && <span className="bud-faint">{frDate(e.startsAt.slice(0, 10))}</span>}
                </td>
                <td className="bud-faint">{api.events.find((x) => x.eventId === e.id)?.doc ? 'budget commencé' : 'pas de budget'}</td>
                <td className="bud-r">
                  {canWrite && (
                    <button className="btn is-small" onClick={() => window.confirm(`Détacher « ${e.name} » de l’association ? Ses lignes de relevé déjà rapprochées le restent.`) && void attach(e.id, false)}>
                      Détacher
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {api.assocEvents.length === 0 && (
              <tr>
                <td className="bud-faint">Aucun événement rattaché.</td>
              </tr>
            )}
          </tbody>
        </table>
        {canWrite && free.length > 0 && (
          <div className="bud-toolbar">
            <span className="bud-faint">Rattacher un événement dont vous êtes dans l’administration :</span>
            {free.map((e) => (
              <button key={e.id} className="btn is-small" onClick={() => void attach(e.id, true)}>
                + {e.name}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="screen-card">
        <div className="bud-toolbar">
          <b>Les autres projets</b>
          <span className="bud-faint">Les activités de l’association qui ne sont pas des événements de l’outil, et son fonctionnement.</span>
        </div>
        <table className="bud-table">
          <tbody>
            {doc.projects.map((p) => (
              <tr key={p.id} className={p.archived ? 'is-muted' : ''}>
                <td>
                  {canWrite ? (
                    <input
                      className="bud-input"
                      defaultValue={p.name}
                      aria-label="Nom du projet"
                      onBlur={(e) => {
                        const n = e.target.value.trim();
                        if (n && n !== p.name) void api.write([{ kind: 'project', data: { ...p, name: n } }]);
                      }}
                    />
                  ) : (
                    p.name
                  )}
                </td>
                <td className="bud-faint">
                  {used(p.id)} ligne{used(p.id) > 1 ? 's' : ''} de relevé
                </td>
                <td className="bud-r">
                  {canWrite && (
                    <button className="btn is-small" onClick={() => void api.write([{ kind: 'project', data: { ...p, archived: !p.archived } }])} title={p.archived ? 'Le proposer de nouveau dans les choix' : 'Ne plus le proposer dans les choix ; ses lignes restent'}>
                      {p.archived ? 'Réactiver' : 'Archiver'}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {canWrite && (
          <form className="bud-toolbar" onSubmit={add}>
            <input className="bud-input" placeholder="Nouveau projet" value={newName} onChange={(e) => setNewName(e.target.value)} />
            <button className="btn is-small is-primary" disabled={!newName.trim()}>
              Ajouter
            </button>
          </form>
        )}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Membres
// ---------------------------------------------------------------------------

function MembresView({ association }: { association: Association }) {
  const [members, setMembers] = useState<AssocMember[] | null>(null);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<AssocRole>('bureau');
  const [note, setNote] = useState<string | null>(null);
  const canWrite = association.role === 'tresorier';
  const refresh = (): void => {
    listMembers(association.id)
      .then(setMembers)
      .catch((error: Error) => setNote(error.message));
  };
  useEffect(refresh, [association.id]);
  const run = (p: Promise<unknown>): void => {
    p.then(refresh).catch((error: Error) => setNote(error.message));
  };

  return (
    <>
      {note && (
        <p className="bud-note">
          {note}{' '}
          <button className="btn is-small" onClick={() => setNote(null)}>
            OK
          </button>
        </p>
      )}
      <div className="screen-card">
        <div className="bud-toolbar">
          <b>Membres de la compta</b>
          <span className="bud-faint">
            {ROLE_LABEL.tresorier} : {ROLE_HINT.tresorier}. {ROLE_LABEL.bureau} : {ROLE_HINT.bureau}. La régie d’un événement voit seulement, dans sa Trésorerie, les lignes de relevé de son événement.
          </span>
        </div>
        <table className="bud-table">
          <tbody>
            {(members ?? []).map((m) => (
              <tr key={m.userId}>
                <td>
                  {m.email} {m.isMe && <span className="chip">vous</span>}
                  <div className="bud-faint">{m.lastSignIn ? `dernière connexion le ${frDate(m.lastSignIn.slice(0, 10))}` : 'jamais connecté·e'}</div>
                </td>
                <td>
                  {canWrite ? (
                    <select className="bud-input" value={m.role} onChange={(e) => run(setMemberRole(association.id, m.userId, e.target.value as AssocRole))}>
                      <option value="tresorier">{ROLE_LABEL.tresorier}</option>
                      <option value="bureau">{ROLE_LABEL.bureau}</option>
                    </select>
                  ) : (
                    ROLE_LABEL[m.role]
                  )}
                </td>
                <td className="bud-r">
                  {canWrite && !m.isMe && (
                    <button className="btn is-small" onClick={() => window.confirm(`Retirer ${m.email} de la compta de l’association ?`) && run(removeMember(association.id, m.userId))}>
                      Retirer
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {members === null && (
              <tr>
                <td className="bud-faint">Lecture…</td>
              </tr>
            )}
          </tbody>
        </table>
        {canWrite && (
          <form
            className="bud-toolbar"
            onSubmit={(e) => {
              e.preventDefault();
              if (!email.trim()) return;
              addMember(association.id, email, role)
                .then((text) => {
                  setNote(text);
                  setEmail('');
                  refresh();
                })
                .catch((error: Error) => setNote(error.message));
            }}
          >
            <input className="bud-input" type="email" placeholder="adresse e-mail du compte" value={email} onChange={(e) => setEmail(e.target.value)} style={{ minWidth: 260 }} />
            <select className="bud-input" value={role} onChange={(e) => setRole(e.target.value as AssocRole)}>
              <option value="bureau">{ROLE_LABEL.bureau}</option>
              <option value="tresorier">{ROLE_LABEL.tresorier}</option>
            </select>
            <button className="btn is-small is-primary" disabled={!email.trim()}>
              Ajouter
            </button>
          </form>
        )}
      </div>
    </>
  );
}
