/**
 * « Supprimer le créneau », since 2026-11-19: from the Info sélection pane or the Suppr key on a
 * selected créneau. Until then a créneau went away only with its last place.
 *
 * Nobody leaves silently: the window names every bénévole, Staff and Responsable standing in it,
 * and says they go back to « Disponibles » (`deleteShift` drops their places, it moves nobody
 * elsewhere). A locked place stops it, as it stops removing that one place. Ctrl+Z undoes it.
 */

import { useLoadedPlan } from '../store/store.tsx';
import { deleteShift } from '../store/setupEdits.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';

export function DeleteShiftDialog({ shiftKey, onClose, onDeleted }: { shiftKey: string; onClose(): void; onDeleted?(): void }) {
  const { plan, index, report, edit } = useLoadedPlan();
  const shift = index.shiftByKey.get(shiftKey);
  const detail = report.shifts.find((s) => s.key === shiftKey);
  if (!shift || !detail) return null;

  const where = `${detail.polePath}, ${index.label(shift.start)}`;
  const locked = plan.assignments.filter((a) => a.shiftKey === shiftKey && a.locked).map((a) => index.volunteerName(a.volunteerKey));
  const people = [...detail.stars.map((s) => s.name), ...detail.orgas.map((o) => o.name)];

  if (locked.length > 0) {
    return (
      <ConfirmDialog title="Créneau verrouillé" confirmLabel="Compris" onConfirm={() => undefined} onClose={onClose}>
        <p>
          {locked.length === 1 ? `La place de ${locked[0]} est verrouillée` : `Les places de ${locked.join(', ')} sont verrouillées`} sur {where}. Déverrouillez-les
          avant de supprimer le créneau.
        </p>
      </ConfirmDialog>
    );
  }

  return (
    <ConfirmDialog
      title="Supprimer le créneau"
      confirmLabel="Supprimer"
      onConfirm={() => {
        edit((p) => deleteShift(p, shiftKey), `créneau supprimé sur ${where}`);
        onDeleted?.();
      }}
      onClose={onClose}
    >
      <p>Supprimer le créneau {where} ?</p>
      {people.length === 0 ? (
        <p>Personne n'y est placé.</p>
      ) : (
        <>
          <p>{people.length === 1 ? 'Cette personne perd sa place et retourne dans « Disponibles » :' : `Ces ${people.length} personnes perdent leur place et retournent dans « Disponibles » :`}</p>
          <ul>
            {people.map((name, i) => (
              <li key={i}>{name}</li>
            ))}
          </ul>
        </>
      )}
      <p className="panel-sub">Ctrl+Z annule.</p>
    </ConfirmDialog>
  );
}
