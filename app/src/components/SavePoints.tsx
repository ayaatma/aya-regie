/**
 * « Sauvegardes de la Compta » (2026-11-24, answers 12b and 12c): make a save point, list them,
 * restore one (after a preview of what changes, and a save point of the present), export the
 * Compta to a .json file and restore from one. The same card for an event's Compta (Paramètres)
 * and for la compta de l'association (its « Sauvegardes » tab). See persistence/snapshots.ts.
 */

import { useCallback, useEffect, useState, type ChangeEvent } from 'react';

import { downloadText } from './download.ts';
import { getSupabase, supabaseConfigured } from '../persistence/supabaseClient.ts';
import { nameOf } from '../persistence/supabaseLive.ts';
import {
  deleteSnapshot,
  exportName,
  listSnapshots,
  makeExport,
  planRestore,
  planText,
  readExport,
  readSnapshot,
  restoreRows,
  saveSnapshot,
  type ExportScope,
  type RawRow,
  type RowTable,
  type SnapshotMeta,
} from '../persistence/snapshots.ts';

async function whoAmI(): Promise<string | null> {
  if (!supabaseConfigured) return null;
  try {
    const { data } = await getSupabase().auth.getUser();
    return data.user ? nameOf(data.user) : null;
  } catch {
    return null;
  }
}

const when = (iso: string): string => {
  const d = new Date(iso);
  return `${d.toLocaleDateString('fr-FR')} à ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

export function SavePoints({
  table,
  scope,
  owner,
  canWrite,
  onRestored,
}: {
  table: RowTable;
  scope: ExportScope;
  owner: { id: string; name: string };
  canWrite: boolean;
  /** The screen reads the Compta again (and tells the others). */
  onRestored: () => void;
}) {
  const [list, setList] = useState<SnapshotMeta[] | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState<{ what: string; rows: RawRow[]; text: string } | null>(null);

  const refresh = useCallback(async () => {
    try {
      setList(await listSnapshots(table));
    } catch (error) {
      setProblem((error as Error).message);
    }
  }, [table]);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const run = async (label: string, what: () => Promise<string | void>): Promise<void> => {
    setBusy(label);
    setProblem(null);
    try {
      const said = await what();
      if (said) setNote(said);
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setBusy(null);
      void refresh();
    }
  };

  const make = (): Promise<void> =>
    run('Sauvegarde…', async () => {
      const meta = await saveSnapshot(table, name || `Sauvegarde du ${when(new Date().toISOString())}`, await whoAmI());
      setName('');
      return `Point de sauvegarde « ${meta.name} » : ${meta.count} donnée(s) gardée(s).`;
    });

  const preview = (meta: SnapshotMeta): Promise<void> =>
    run('Lecture…', async () => {
      const { rows, current } = await readSnapshot(table, meta.id);
      setPending({ what: `« ${meta.name} »`, rows, text: planText(planRestore(current, rows)) });
    });

  const fromFile = (e: ChangeEvent<HTMLInputElement>): void => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    void run('Lecture…', async () => {
      const exp = readExport(await file.text(), scope);
      const elsewhere = exp.owner.id !== owner.id ? ` Attention : ce fichier vient de « ${exp.owner.name} », pas de « ${owner.name} ».` : '';
      const current = await table.readAll();
      setPending({ what: `l’export du ${when(exp.at)}`, rows: exp.rows, text: planText(planRestore(current, exp.rows)) + elsewhere });
    });
  };

  const confirm = (): Promise<void> =>
    run('Restauration…', async () => {
      if (!pending) return;
      const { before, plan } = await restoreRows(table, pending.rows, pending.what, await whoAmI());
      setPending(null);
      onRestored();
      return `Compta remise dans l’état de ${pending.what} (${planText(plan)}). Pour revenir en arrière : « ${before.name} ».`;
    });

  const exportNow = (): Promise<void> =>
    run('Export…', async () => {
      const rows = await table.readAll();
      downloadText(exportName(owner.name), makeExport(scope, owner, rows), 'application/json');
      return 'Export téléchargé : à ranger sur le Drive partagé. « Restaurer depuis un export » le remet en place.';
    });

  return (
    <div className="screen-card bud-pad savepoints">
      <h3>Sauvegardes de la Compta</h3>
      <p className="panel-sub">
        Un point de sauvegarde garde l’état de la Compta à un instant, à part du planning (qui a ses propres versions). Restaurer remet cet état, après avoir gardé l’état
        présent dans un autre point de sauvegarde : on peut toujours revenir en arrière.
      </p>
      {problem && <p className="bud-note is-bad">{problem}</p>}
      {note && (
        <p className="bud-note">
          {note}{' '}
          <button className="btn is-small" onClick={() => setNote(null)}>
            OK
          </button>
        </p>
      )}
      {pending && (
        <div className="bud-note savepoints-confirm">
          Restaurer {pending.what} : {pending.text}.
          <div className="bud-row bud-mt">
            <button className="btn is-small is-primary" disabled={busy !== null} onClick={() => void confirm()}>
              Restaurer
            </button>
            <button className="btn is-small" onClick={() => setPending(null)}>
              Annuler
            </button>
          </div>
        </div>
      )}
      {canWrite && (
        <div className="bud-row">
          <input className="select" style={{ flex: 1, minWidth: 220 }} placeholder="Nom du point de sauvegarde (avant le vote du budget…)" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void make()} />
          <button className="btn is-small is-primary" disabled={busy !== null} onClick={() => void make()}>
            💾 Sauvegarder maintenant
          </button>
        </div>
      )}
      <table className="bud-table bud-mt">
        <tbody>
          {(list ?? []).map((m) => (
            <tr key={m.id}>
              <td>
                {m.name}
                <div className="bud-faint">
                  {when(m.at)}
                  {m.by ? ` · ${m.by}` : ''} · {m.count} donnée(s)
                </div>
              </td>
              <td className="bud-r">
                {canWrite && (
                  <span className="bud-ndf-acts">
                    <button className="btn is-small" disabled={busy !== null} onClick={() => void preview(m)}>
                      Restaurer…
                    </button>
                    <button
                      className="btn is-small"
                      disabled={busy !== null}
                      onClick={() => {
                        if (window.confirm(`Supprimer le point de sauvegarde « ${m.name} » ?`)) void run('Suppression…', async () => deleteSnapshot(table, m));
                      }}
                    >
                      Supprimer
                    </button>
                  </span>
                )}
              </td>
            </tr>
          ))}
          {list !== null && list.length === 0 && (
            <tr>
              <td className="bud-faint">Aucun point de sauvegarde pour l’instant.</td>
            </tr>
          )}
        </tbody>
      </table>
      <div className="bud-row bud-mt">
        <button className="btn is-small" disabled={busy !== null} onClick={() => void exportNow()}>
          Exporter la Compta (.json)
        </button>
        {canWrite && (
          <label className="btn is-small">
            Restaurer depuis un export…
            <input type="file" accept=".json,application/json" hidden onChange={fromFile} />
          </label>
        )}
        {busy && <span className="bud-faint">{busy}</span>}
      </div>
      <p className="panel-sub bud-mt">L’envoi automatique de l’export sur le Drive partagé viendra quand Google Workspace sera en place.</p>
    </div>
  );
}
