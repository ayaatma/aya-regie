/**
 * The artists' costs on one line each (2026-12-05): « Transport des artistes », « Hébergement des
 * artistes », « Location technique des artistes », « Accommodations spéciales des artistes », each
 * holding every act. An event with a line-up gets the four it lacks, and the lines per act made from
 * 2026-11-24 to 2026-12-04 are PROPOSED for merging: the régie validates (Annuler takes it back).
 * Shown on Dépenses and on Contrats artistes.
 */

import { useEffect, useState } from 'react';

import { artistCostLinesMissing, artistLinesMerge, type BudgetLine } from '../model.ts';
import type { ViewProps } from '../BudgetScreen.tsx';

/** One creation at a time per event, whichever view asked, until the budget reloads. */
const creating = new Set<string>();

export function ArtistLinesNotice({ api }: { api: ViewProps['api'] }) {
  const { doc, facts } = api;
  const [note, setNote] = useState<string | null>(null);
  const [later, setLater] = useState(false);
  const missing = artistCostLinesMissing(doc, facts);
  const missingKey = missing.map((l) => l.label).join('|');
  useEffect(() => {
    if (!missing.length || creating.has(api.eventId)) return;
    creating.add(api.eventId);
    void api
      .saveAll(missing.map((data) => ({ kind: 'line' as const, data })))
      .then(() => setNote(`Ligne(s) ajoutée(s) pour les coûts des artistes : ${missing.map((l) => `« ${l.label} »`).join(', ')}.`))
      .finally(() => creating.delete(api.eventId));
    // Only a change in what is missing asks again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api.eventId, missingKey]);

  const m = artistLinesMerge(doc, facts);
  const merge = async (): Promise<void> => {
    await api.saveAll([...m.lines.map((data) => ({ kind: 'line' as const, data })), ...m.pieces.map((data) => ({ kind: 'piece' as const, data }))]);
    for (const l of m.from) api.remove('line', l.id);
    const refs = m.lines.filter((l) => l.ref != null);
    setNote(
      `${m.from.length} ligne(s) par acte regroupée(s), ${m.pieces.length} pièce(s) déplacée(s) avec leur acte.` +
        (refs.length ? ` Références : ${refs.map((l: BudgetLine) => `« ${l.label} » ${l.ref!.toLocaleString('fr-FR')} €`).join(', ')}.` : ''),
    );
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
      {m.from.length > 0 && !later && (
        <div className="bud-note">
          <b>Regrouper les coûts des artistes, une ligne par coût ?</b> {m.from.length} ligne(s) par acte restent d’avant (
          {m.from
            .slice(0, 6)
            .map((l) => `« ${l.label} »`)
            .join(', ')}
          {m.from.length > 6 ? '…' : ''}). Elles rejoindraient « Transport des artistes », « Hébergement des artistes » et les autres : leurs pièces suivent avec l’acte indiqué,
          leurs références s’ajoutent, leurs notes suivent. Le détail par acte se lit ensuite dans la fiche de la ligne et dans Contrats artistes.{' '}
          <button className="btn is-small is-primary" onClick={() => void merge()}>
            Regrouper
          </button>{' '}
          <button className="btn is-small" onClick={() => setLater(true)}>
            Plus tard
          </button>
        </div>
      )}
    </>
  );
}
