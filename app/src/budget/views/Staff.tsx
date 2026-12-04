/**
 * Budget > Staff: the paid people, by pôle. A « calcul tout fait » per pôle for the posts not
 * yet entered, the precise cost per person (hours from the planning, negotiated in gross, net
 * or employer cost, own rates), the contract's path (to DPAE and payslip), the grid by function
 * and the contract profiles. Feeds the 641 / 645 / 621 lines of each pôle.
 */

import { useState, type ChangeEvent } from 'react';

import { useLoadedPlan } from '../../store/store.tsx';
import { planPeople } from '../links.ts';
import { readStaff } from '../imports.ts';
import { hoursGap, newId, poleStaff, STAFF_STATUS, staffItemQty, type Fonction, type Profile, type StaffPerson, type StaffPole } from '../model.ts';
import type { ViewProps } from '../BudgetScreen.tsx';
import { eur, eur2, num, NumField, Select, TextField } from '../useBudget.tsx';

const UNITS = ['heure', 'jour', 'cachet', 'service', 'forfait'] as const;
const STATUS_TONE: Record<StaffPerson['status'], string> = { avalider: 'estime', valide: 'devis', dpae: 'engage', envoye: 'engage', signe: 'engage', bulletin: 'facture', paye: 'paye' };

export function StaffView({ api, open, opened }: ViewProps) {
  const { doc, facts } = api;
  const { plan } = useLoadedPlan();
  const [importPole, setImportPole] = useState(doc.poles[0]?.id ?? '');
  const [note, setNote] = useState<string | null>(null);
  const people = planPeople(plan);
  const poles = [...doc.poles].sort((a, b) => a.sort - b.sort);

  const addPerson = (pole: StaffPole, ref: string): void => {
    const who = people.find((p) => p.ref === ref);
    const kind = doc.profiles.find((x) => x.id === pole.profil)?.kind;
    const p: StaffPerson = {
      id: newId('S'),
      pole: pole.id,
      personRef: who?.ref,
      name: who?.name ?? 'Nouvelle personne',
      role: '',
      profil: pole.profil,
      items: [{ unit: pole.env.unit, qty: pole.env.qty, tarif: pole.env.tarif, fromPlanning: !!who && pole.env.unit === 'heure' }],
      basis: kind === 'facture' ? 'ht' : pole.env.basis,
      status: 'avalider',
      note: '',
      sort: Math.max(0, ...doc.staff.map((s) => s.sort)) + 1,
    };
    api.save('staff', p);
    open({ kind: 'staff', id: p.id });
  };
  const setPole = (pole: StaffPole, patch: Partial<StaffPole>): void => api.save('staff_pole', { ...pole, ...patch });
  const setEnv = (pole: StaffPole, patch: Partial<StaffPole['env']>): void => setPole(pole, { env: { ...pole.env, ...patch } });
  const addPole = (): void => {
    const pole: StaffPole = { id: newId('SP'), name: 'Nouveau pôle', profil: doc.profiles[0]?.id ?? 'adm', expected: 0, env: { unit: 'heure', qty: 16, tarif: 15, basis: 'brut' }, sort: poles.length };
    api.save('staff_pole', pole);
    setNote('Pôle ajouté. Pour qu’il compte dans les dépenses, liez une ligne au Staff (fiche d’une ligne, « Lié à l’outil ») ou utilisez les lignes déjà créées.');
  };
  const setProfile = (pr: Profile, patch: Partial<Profile>): void => api.save('profile', { ...pr, ...patch });
  const setFonction = (f: Fonction, patch: Partial<Fonction>): void => api.save('fonction', { ...f, ...patch });
  const importFile = async (e: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const pole = doc.poles.find((p) => p.id === importPole);
    if (!file || !pole) return;
    try {
      const { staff, unmatched } = readStaff(await file.text(), people, pole.id, pole.profil);
      const base = Math.max(0, ...doc.staff.map((s) => s.sort)) + 1;
      await api.saveAll(staff.map((s, i) => ({ kind: 'staff' as const, data: { ...s, sort: base + i } })));
      setNote(`${staff.length} personne(s) importée(s) dans « ${pole.name} »${unmatched.length ? `. Pas trouvées dans l’outil (à relier à la main) : ${unmatched.join(', ')}` : ', toutes reliées à leur fiche'}.`);
    } catch (error) {
      api.setProblem((error as Error).message);
    }
  };

  return (
    <>
      <p className="bud-note">
        Réservé aux régisseurs. Chaque personne rémunérée est reliée à sa fiche (Personnes) : ses heures peuvent venir du planning, et un écart entre heures payées et
        heures au planning est signalé.
      </p>
      {note && (
        <p className="bud-note">
          {note}{' '}
          <button className="btn is-small" onClick={() => setNote(null)}>
            OK
          </button>
        </p>
      )}
      {poles.map((pole) => {
        const ps = poleStaff(doc, facts, pole);
        const kind = doc.profiles.find((x) => x.id === pole.profil)?.kind ?? 'salaire';
        const feeds = doc.lines.filter((l) => l.link?.source === 'staff' && l.link.pole === pole.id);
        const taken = new Set(doc.staff.map((s) => s.personRef).filter(Boolean));
        return (
          <div key={pole.id} className="screen-card">
            <div className="bud-toolbar">
              <TextField value={pole.name} onCommit={(v) => setPole(pole, { name: v || pole.name })} className="is-title" />
              <span style={{ flex: 1 }} />
              <b>{eur(ps.tot.cout)}</b> <span className="bud-faint">coût total du pôle</span>
            </div>
            <div className="bud-env">
              <b>Calcul tout fait</b> pour les postes pas encore saisis :{' '}
              <Select value={pole.profil} options={doc.profiles.map((p) => [p.id, p.name] as const)} onChange={(v) => setPole(pole, { profil: v })} />{' '}
              <NumField value={pole.env.qty} onCommit={(v) => setEnv(pole, { qty: v ?? 0 })} width={60} /> <Select value={pole.env.unit} options={UNITS.map((u) => [u, `${u}s`] as const)} onChange={(v) => setEnv(pole, { unit: v })} /> ×{' '}
              <NumField value={pole.env.tarif} onCommit={(v) => setEnv(pole, { tarif: v ?? 0 })} width={70} /> €{' '}
              {kind === 'salaire' ? (
                <Select
                  value={pole.env.basis === 'ht' ? 'brut' : pole.env.basis}
                  options={[
                    ['brut', 'brut'],
                    ['net', 'net'],
                    ['cout', 'coût total'],
                  ]}
                  onChange={(v) => setEnv(pole, { basis: v })}
                />
              ) : (
                'HT'
              )}{' '}
              par personne, soit <b>{eur(ps.env.cout)}</b> · postes prévus : <NumField value={pole.expected} onCommit={(v) => setPole(pole, { expected: Math.max(0, Math.round(v ?? 0)) })} width={50} />
            </div>
            <div className="bud-scroll">
              <table className="bud-table">
                <thead>
                  <tr>
                    <th>Personne</th>
                    <th>Contrat</th>
                    <th>Base de calcul</th>
                    <th className="bud-r">Net</th>
                    <th className="bud-r" title="Retenues sur le salaire : brut moins net">Cotis. salariales</th>
                    <th className="bud-r">Brut</th>
                    <th className="bud-r">Charges patronales</th>
                    <th className="bud-r">Frais, factures</th>
                    <th className="bud-r">Coût total</th>
                    <th>Statut</th>
                  </tr>
                </thead>
                <tbody>
                  {ps.costs.map(({ p, c }) => {
                    const g = hoursGap(doc, facts, p);
                    return (
                      <tr key={p.id} className={`is-click ${opened?.kind === 'staff' && opened.id === p.id ? 'is-sel' : ''}`} onClick={() => open({ kind: 'staff', id: p.id })}>
                        <td>
                          {p.name} {p.personRef ? <span className="chip is-link">⛓ fiche</span> : <span className="chip is-warn">pas reliée</span>}
                          <div className="bud-faint">
                            {p.role}
                            {p.via ? ` · facturé via ${doc.staff.find((x) => x.id === p.via)?.name ?? '?'}` : ''}
                          </div>
                        </td>
                        <td className="bud-faint">
                          {doc.profiles.find((x) => x.id === p.profil)?.name}
                          {p.fonction ? ` · ${doc.fonctions.find((f) => f.id === p.fonction)?.name ?? ''}` : ''}
                          {p.sal != null || p.pat != null ? ' · taux propres' : ''}
                        </td>
                        <td className="bud-calc">
                          {p.items.map((it) => `${it.def ? 'défraiement ' : ''}${num(staffItemQty(it, p, facts))} ${it.unit}${it.fromPlanning ? ' (planning)' : ''} × ${eur2(it.tarif)}`).join(' + ')} {p.basis !== 'ht' && p.basis !== 'brut' ? `(${p.basis === 'net' ? 'net' : 'coût total'})` : ''}
                          {g && Math.abs(g.declared - g.planned) > 1 && <div className="chip is-warn">planning : {num(Math.round(g.planned * 10) / 10)} h</div>}
                        </td>
                        <td className="bud-r">{c.kind === 'salaire' ? eur(c.net) : ''}</td>
                        <td className="bud-r">{c.kind === 'salaire' ? eur(c.salC) : ''}</td>
                        <td className="bud-r">{c.kind === 'salaire' ? eur(c.brut) : ''}</td>
                        <td className="bud-r">{c.kind === 'salaire' ? eur(c.pat) : ''}</td>
                        <td className="bud-r">{c.frais + c.ht ? eur(c.frais + c.ht) : ''}</td>
                        <td className="bud-r">
                          <b>{eur(c.cout)}</b>
                        </td>
                        <td>
                          <span className="bud-st">
                            <i className={`bud-sw is-${STATUS_TONE[p.status]}`} />
                            {STAFF_STATUS[p.status]}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                  {ps.missing > 0 && (
                    <tr className="is-missing">
                      <td colSpan={3}>
                        <i>
                          {ps.missing} poste{ps.missing > 1 ? 's' : ''} pas encore saisi{ps.missing > 1 ? 's' : ''}
                        </i>{' '}
                        <span className="bud-faint">au calcul tout fait</span>
                      </td>
                      <td className="bud-r">{kind === 'salaire' ? eur(ps.env.net * ps.missing) : ''}</td>
                      <td className="bud-r">{kind === 'salaire' ? eur(ps.env.salC * ps.missing) : ''}</td>
                      <td className="bud-r">{kind === 'salaire' ? eur(ps.env.brut * ps.missing) : ''}</td>
                      <td className="bud-r">{kind === 'salaire' ? eur(ps.env.pat * ps.missing) : ''}</td>
                      <td className="bud-r">{ps.env.frais + ps.env.ht ? eur((ps.env.frais + ps.env.ht) * ps.missing) : ''}</td>
                      <td className="bud-r">
                        <b>{eur(ps.env.cout * ps.missing)}</b>
                      </td>
                      <td>
                        <span className="bud-st">
                          <i className="bud-sw is-estime" />
                          Prévu
                        </span>
                      </td>
                    </tr>
                  )}
                  <tr className="is-total">
                    <td colSpan={3}>
                      {ps.people.length} saisie(s) sur {pole.expected} prévue(s)
                    </td>
                    <td className="bud-r">{eur(ps.tot.net)}</td>
                    <td className="bud-r">{eur(ps.tot.salC)}</td>
                    <td className="bud-r">{eur(ps.tot.brut)}</td>
                    <td className="bud-r">{eur(ps.tot.pat)}</td>
                    <td className="bud-r">{eur(ps.tot.frais + ps.tot.ht)}</td>
                    <td className="bud-r">{eur(ps.tot.cout)}</td>
                    <td />
                  </tr>
                </tbody>
              </table>
            </div>
            <div className="bud-toolbar">
              <span className="bud-faint">Ajouter :</span>
              <Select value="" options={[['', 'une personne de l’outil…'], ...people.filter((p) => !taken.has(p.ref)).map((p) => [p.ref, `${p.name}${p.kind === 'benevole' ? ' (bénévole)' : ''}`] as const)]} onChange={(v) => v && addPerson(pole, v)} />
              <button className="btn is-small" onClick={() => addPerson(pole, '')}>
                + Quelqu’un hors de l’outil
              </button>
              <span style={{ flex: 1 }} />
              <span className="bud-faint">
                Alimente : {feeds.map((l) => <button key={l.id} className="bud-link" onClick={() => open({ kind: 'line', id: l.id })}>{`${l.label} (${l.link?.useLinked ? 'valeur du Staff' : `fixé ${eur(l.amount)}`})`}</button>)}
                {feeds.length === 0 && 'aucune ligne : liez-en une dans Dépenses'}
              </span>
            </div>
          </div>
        );
      })}
      <div className="bud-row">
        <button className="btn is-small" onClick={addPole}>
          + Pôle rémunéré
        </button>
      </div>

      <div className="bud-grid g2">
        <div className="screen-card bud-pad">
          <h3>Grille par fonction</h3>
          <p className="panel-sub">Un taux horaire par fonction. Choisir une fonction dans la fiche d’une personne applique son taux ; une exception reste possible.</p>
          <table className="bud-table">
            <thead>
              <tr>
                <th>Fonction</th>
                <th className="bud-r">Taux / h</th>
                <th>En</th>
                <th>Profil</th>
              </tr>
            </thead>
            <tbody>
              {doc.fonctions.map((f) => (
                <tr key={f.id}>
                  <td>
                    <TextField value={f.name} onCommit={(v) => setFonction(f, { name: v || f.name })} />
                  </td>
                  <td className="bud-r">
                    <NumField value={f.rate} onCommit={(v) => setFonction(f, { rate: v ?? 0 })} width={70} /> €
                  </td>
                  <td>
                    <Select
                      value={f.basis}
                      options={[
                        ['cout', 'coût employeur'],
                        ['brut', 'brut'],
                      ]}
                      onChange={(v) => setFonction(f, { basis: v })}
                    />
                  </td>
                  <td>
                    <Select value={f.profil} options={doc.profiles.map((p) => [p.id, p.name] as const)} onChange={(v) => setFonction(f, { profil: v })} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <button className="btn is-small bud-mt" onClick={() => api.save('fonction', { id: newId('F'), name: 'Nouvelle fonction', rate: 15, basis: 'brut', profil: doc.profiles[0]?.id ?? 'adm' })}>
            + Fonction
          </button>
        </div>
        <div className="screen-card bud-pad">
          <h3>Profils de rémunération</h3>
          <p className="panel-sub">Les taux par défaut de chaque type de contrat. Taux d’exemple du prévisionnel : à faire valider par l’administratrice.</p>
          <table className="bud-table">
            <thead>
              <tr>
                <th>Profil</th>
                <th className="bud-r">Cotis. salariales</th>
                <th className="bud-r">Charges patronales</th>
                <th className="bud-r">Frais / contrat</th>
                <th className="bud-r">Frais de facturation</th>
              </tr>
            </thead>
            <tbody>
              {doc.profiles.map((pr) => (
                <tr key={pr.id}>
                  <td>
                    <TextField value={pr.name} onCommit={(v) => setProfile(pr, { name: v || pr.name })} />
                    <div className="bud-faint">{pr.kind === 'facture' ? 'sur facture' : 'salaire'}</div>
                  </td>
                  <td className="bud-r">{pr.kind === 'salaire' ? <NumField value={pr.sal} percent onCommit={(v) => setProfile(pr, { sal: v ?? 0 })} width={55} /> : '·'}</td>
                  <td className="bud-r">{pr.kind === 'salaire' ? <NumField value={pr.pat} percent onCommit={(v) => setProfile(pr, { pat: v ?? 0 })} width={55} /> : '·'}</td>
                  <td className="bud-r">
                    <NumField value={pr.fraisContrat} onCommit={(v) => setProfile(pr, { fraisContrat: v ?? 0 })} width={55} /> €
                  </td>
                  <td className="bud-r">
                    <NumField value={pr.fee} percent onCommit={(v) => setProfile(pr, { fee: v ?? 0 })} width={55} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="screen-card bud-pad">
        <h3>Importer une liste de personnes rémunérées</h3>
        <p className="panel-sub">Un CSV avec au moins « Nom », et si possible « E-mail », « Équipe », « Heures », « Taux horaire ». L’e-mail relie chaque personne à sa fiche de l’outil.</p>
        <div className="bud-row">
          Dans le pôle <Select value={importPole} options={doc.poles.map((p) => [p.id, p.name] as const)} onChange={setImportPole} />
          <label className="btn is-small">
            Choisir le fichier CSV…
            <input type="file" accept=".csv,text/csv" hidden onChange={(e) => void importFile(e)} />
          </label>
        </div>
      </div>
    </>
  );
}
