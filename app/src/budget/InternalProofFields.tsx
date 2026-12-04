/**
 * The bon de caisse's fields (2026-11-24), shared by a budget piece's fiche and a line of the
 * association's cash box: why there is no receipt, who paid, the second member who validates,
 * and the print of the bon to sign and file. See internalProof.ts.
 */

import { useId } from 'react';

import { internalMissing, type InternalProof } from './internalProof.ts';
import { TextField } from './useBudget.tsx';

const today = (): string => new Date().toISOString().slice(0, 10);

export function InternalProofFields({ value, onChange, people, onPrint, disabled }: { value: InternalProof; onChange: (ip: InternalProof) => void; people: readonly string[]; onPrint: () => void; disabled?: boolean }) {
  const list = useId();
  const missing = internalMissing(value);
  const set = (patch: Partial<InternalProof>): void => onChange({ ...value, ...patch });
  return (
    <div className="bud-internal">
      <datalist id={list}>
        {people.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
      <div className="bud-kv">
        <span>Motif (pourquoi pas de ticket)</span>
        {disabled ? <span>{value.reason}</span> : <TextField value={value.reason} onCommit={(v) => set({ reason: v.trim() })} placeholder="marché, vendeur sans ticket, horodateur…" />}
        <span>Payé par</span>
        {disabled ? <span>{value.by}</span> : <TextField value={value.by} list={list} onCommit={(v) => set({ by: v.trim() })} placeholder="prénom nom" />}
        <span>Validé par</span>
        {disabled ? (
          <span>{value.validatedBy}</span>
        ) : (
          <TextField value={value.validatedBy ?? ''} list={list} onCommit={(v) => set({ validatedBy: v.trim() || undefined, validatedAt: v.trim() ? (value.validatedAt ?? today()) : undefined })} placeholder="un deuxième membre" />
        )}
        {value.validatedBy && (
          <>
            <span>Validé le</span>
            {disabled ? <span>{value.validatedAt}</span> : <TextField type="date" value={value.validatedAt ?? ''} onCommit={(v) => set({ validatedAt: v || undefined })} />}
          </>
        )}
      </div>
      <div className="bud-row bud-mt">
        {missing.length ? <span className="chip is-warn">Manque : {missing.join(', ')}</span> : <span className="chip is-ok">Bon validé</span>}
        <span style={{ flex: 1 }} />
        <button className="btn is-small" onClick={onPrint} title="Le bon à imprimer, à faire signer par les deux personnes, puis à classer avec les pièces">
          Imprimer le bon de caisse
        </button>
      </div>
      <p className="bud-faint bud-mt">La dépense compte dans les comptes comme les autres. Le bon signé se classe ensuite comme un justificatif papier (ou se dépose en photo).</p>
    </div>
  );
}
