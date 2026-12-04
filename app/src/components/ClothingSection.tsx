/**
 * One person's garments, since 2026-11-04: planned or not, the size, the cut. Each change is the
 * régisseur's disagreement with the status and the form, one click from undone. Read on the fiche
 * out of the mode édition since 2026-11-05, green where it is not the default; the fields are also
 * the cells of Logistique > Vêtements (`ClothingLineFields`).
 */

import { CLOTHING_CUT_LABEL, clothingLineLabel, clothingLinesOf, type ClothingCut, type ClothingLine, type TicketingRow } from '../engine.ts';
import { clearClothingChoice, setClothingChoice } from '../store/clothingEdits.ts';
import { useLoadedPlan } from '../store/store.tsx';
import { BackArrow } from './DoorFields.tsx';

/** A garment taken off by hand reads as such: it is the same green as any other difference. */
export const clothingLineText = (line: ClothingLine): string =>
  line.wanted ? clothingLineLabel(line) : `Sans ${line.type.label}`;

export function ClothingSection({ row, who, editing }: { row: TicketingRow; who: string; editing: boolean }) {
  const { plan, edit } = useLoadedPlan();
  const lines = clothingLinesOf(plan, row.kind, row.key, row.statuses.map((s) => s.status));
  if (lines.length === 0) return null;
  if (!editing) {
    const shown = lines.filter((line) => line.wanted || line.byHand);
    return (
      <div className="panel-section panel-divider">
        <p className="panel-section-title">Vêtements</p>
        {shown.length === 0 && <p className="people-meta">Aucun</p>}
        {shown.map((line) => (
          <p key={line.type.key} className="clothing-line">
            <span className={line.byHand ? 'benefit-value is-changed' : 'benefit-value'} title={line.byHand ? 'Différent de ce que donnent le statut et le formulaire' : undefined}>
              {clothingLineText(line)}
            </span>
            <ClothingWarnings line={line} />
            {line.byHand && (
              <BackArrow
                title="Revenir à ce que donnent le statut et le formulaire"
                onBack={() => edit((p) => clearClothingChoice(p, row.kind, row.key, line.type.key), `${line.type.label} de ${who}`)}
              />
            )}
          </p>
        ))}
      </div>
    );
  }
  return (
    <div className="panel-section panel-divider">
      <p className="panel-section-title">Vêtements</p>
      {lines.map((line) => (
        <ClothingLineFields key={line.type.key} row={row} who={who} line={line} />
      ))}
    </div>
  );
}

function ClothingWarnings({ line }: { line: ClothingLine }) {
  return (
    <>
      {line.refusedOnForm && <span className="people-meta">A répondu n'en vouloir aucun.</span>}
      {line.missingSize && (
        <span className="chip is-warn">
          Taille manquante{line.unreadAnswer !== '' ? `, réponse « ${line.unreadAnswer} » non comprise` : ''}
        </span>
      )}
      {line.missingCut && <span className="chip is-warn">Coupe manquante</span>}
    </>
  );
}

export function ClothingLineFields({ row, who, line, bare = false }: { row: TicketingRow; who: string; line: ClothingLine; bare?: boolean }) {
  const { edit } = useLoadedPlan();
  const { type } = line;
  const name = (part: string): string => `clothing-${part}-${row.kind}-${row.key}-${type.key}`;
  const choose = (over: Parameters<typeof setClothingChoice>[4], what: string): void =>
    edit((p) => setClothingChoice(p, row.kind, row.key, type.key, over), `${what} de ${who}`);
  return (
    <div className={`clothing-line${line.byHand ? ' is-by-hand' : ''}`}>
      <label className="checkline">
        <input
          type="checkbox"
          name={name('wanted')}
          checked={line.wanted}
          aria-label={bare ? `${type.label} de ${who}` : undefined}
          className={line.byHand ? 'is-manual' : undefined}
          onChange={(event) => choose({ wanted: event.target.checked }, type.label)}
        />
        {!bare && type.label}
      </label>
      {line.wanted && (
        <>
          <select
            className="select"
            name={name('size')}
            value={line.size}
            aria-label={`Taille de ${type.label}`}
            onChange={(event) => choose({ size: event.target.value === '' ? null : event.target.value }, 'taille')}
          >
            <option value="">Taille…</option>
            {[...type.sizes, ...(line.size !== '' && !type.sizes.includes(line.size) ? [line.size] : [])].map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
          {type.gendered && (
            <select
              className="select"
              name={name('cut')}
              value={line.cut ?? ''}
              aria-label={`Coupe de ${type.label}`}
              onChange={(event) => choose({ cut: event.target.value === '' ? null : (event.target.value as ClothingCut) }, 'coupe')}
            >
              <option value="">Coupe…</option>
              {(Object.keys(CLOTHING_CUT_LABEL) as ClothingCut[]).map((cut) => (
                <option key={cut} value={cut}>
                  {CLOTHING_CUT_LABEL[cut]}
                </option>
              ))}
            </select>
          )}
        </>
      )}
      {line.byHand && (
        <BackArrow
          title="Revenir à ce que donnent le statut et le formulaire"
          onBack={() => edit((p) => clearClothingChoice(p, row.kind, row.key, type.key), `${type.label} de ${who}`)}
        />
      )}
      <ClothingWarnings line={line} />
    </div>
  );
}
