/**
 * « ← » at the top of a selection pane, back to what was selected before (2026-11-02). See
 * `selectionHistory.ts`. It names where it goes, so going back is never a guess.
 */

export function BackButton({ label, onBack }: { label: string; onBack(): void }) {
  return (
    <button
      className="panel-tab is-back"
      title={`Revenir à ${label} (bouton précédent de la souris, ou Alt+←)`}
      aria-label={`Revenir à ${label}`}
      onClick={onBack}
    >
      <span aria-hidden>←</span> <span className="panel-back-name">{label}</span>
    </button>
  );
}
