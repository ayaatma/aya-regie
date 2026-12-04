/**
 * Creating somebody who never filled a form, since 2026-11-04: who they are and how to reach them,
 * then their fiche opens. No mail leaves. An address already in the plan is refused, a name already
 * there is a warning, since two real people may share one.
 */

import { useEffect, useState } from 'react';

import { twinOf, type NewPerson, type Plan } from '../engine.ts';

export function AddPersonDialog({
  plan,
  label,
  note,
  onCreate,
  onClose,
}: {
  plan: Plan;
  /** « Bénévole », « Staff », a guest type: what is being created. */
  label: string;
  note?: string;
  onCreate(person: NewPerson): void;
  onClose(): void;
}) {
  const [person, setPerson] = useState<NewPerson>({ firstName: '', lastName: '', email: '', phone: '' });
  const set = (over: Partial<NewPerson>): void => setPerson((p) => ({ ...p, ...over }));
  const named = `${person.firstName}${person.lastName}`.trim() !== '';
  const twin = twinOf(plan, person);
  const refused = twin?.sameAddress === true;
  const canCreate = named && !refused;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="dialog-backdrop is-front" onClick={onClose}>
      <form
        className="dialog is-small"
        role="dialog"
        aria-label={`Ajouter: ${label}`}
        onClick={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          if (canCreate) onCreate(person);
        }}
      >
        <h2 className="dialog-title">Ajouter: {label}</h2>
        <p className="panel-sub">{note ?? 'Sans formulaire. Aucun mail ne part, la suite se règle sur sa fiche.'}</p>
        <div className="rules-grid">
          <label className="rule">
            <span className="rule-label">Prénom</span>
            <input className="select" name="new-first" autoComplete="off" autoFocus value={person.firstName} onChange={(e) => set({ firstName: e.target.value })} />
          </label>
          <label className="rule">
            <span className="rule-label">Nom</span>
            <input className="select" name="new-last" autoComplete="off" value={person.lastName} onChange={(e) => set({ lastName: e.target.value })} />
          </label>
          <label className="rule">
            <span className="rule-label">Adresse e-mail</span>
            <input className="select" name="new-email" type="email" autoComplete="off" value={person.email} onChange={(e) => set({ email: e.target.value })} />
          </label>
          <label className="rule">
            <span className="rule-label">Téléphone</span>
            <input className="select" name="new-phone" type="tel" autoComplete="off" value={person.phone} onChange={(e) => set({ phone: e.target.value })} />
          </label>
        </div>
        {twin && (
          <p className={refused ? 'issue' : 'people-meta'}>
            {refused
              ? `Cette adresse est déjà celle de ${twin.name} (${twin.status}): il y aurait deux fiches pour une personne.`
              : `${twin.name} (${twin.status}) porte déjà ce nom. Créer quand même, si ce sont deux personnes.`}
          </p>
        )}
        <div className="fiche-actions">
          <button type="submit" className="btn is-primary" disabled={!canCreate}>
            Créer la fiche
          </button>
          <button type="button" className="btn" onClick={onClose}>
            Annuler
          </button>
        </div>
      </form>
    </div>
  );
}
