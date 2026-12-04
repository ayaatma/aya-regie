/**
 * Réglages > Données personnelles, since 2026-11-17 (security plan point 16).
 *
 * The retention the régisseur set that day: « Mets tout à 2 ans, et nom/historique des plannings à
 * 5 ans ». The base applies it by itself every night (`private.apply_retention`, migration 70): at
 * 2 years after the end of the event the contacts, health, diets, answers, notes, codes, mails and
 * journal go; at 5 years the event itself. What the base cannot reach are the photos, which are
 * files: this card deletes them once the 2 years are past, on a click.
 */

import { useEffect, useState } from 'react';

import { countEventPhotos, photosAvailable, removeEventPhotos } from '../photos/photoStore.ts';
import { useLoadedPlan, usePlan } from '../store/store.tsx';
import { SetupSection } from './SetupSection.tsx';

export const PERSONAL_YEARS = 2;
export const EVENT_YEARS = 5;

const inYears = (from: Date, years: number): Date => {
  const at = new Date(from);
  at.setFullYear(at.getFullYear() + years);
  return at;
};

const day = (at: Date): string => at.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

export function RetentionCard() {
  const { id: eventId } = usePlan();
  const { plan } = useLoadedPlan();
  const ends = new Date(new Date(plan.startISO).getTime() + plan.lengthHours * 3600_000);
  const personalUntil = inYears(ends, PERSONAL_YEARS);
  const eventUntil = inYears(ends, EVENT_YEARS);
  const due = Date.now() > personalUntil.getTime();

  const [photos, setPhotos] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);

  useEffect(() => {
    if (!due || !photosAvailable || eventId === null) return;
    countEventPhotos(eventId).then(setPhotos, (cause: unknown) => setMessage({ text: String(cause instanceof Error ? cause.message : cause), bad: true }));
  }, [due, eventId]);

  const purge = () => {
    if (eventId === null) return;
    setBusy(true);
    removeEventPhotos(eventId)
      .then((n) => {
        setPhotos(0);
        setMessage({ text: `${n} photo${n > 1 ? 's' : ''} effacée${n > 1 ? 's' : ''}.`, bad: false });
      })
      .catch((cause: unknown) => setMessage({ text: String(cause instanceof Error ? cause.message : cause), bad: true }))
      .finally(() => setBusy(false));
  };

  return (
    <SetupSection title="Données personnelles">
      <p className="people-meta">
        Conservation (RGPD), comptée depuis la fin de l'événement, le {day(ends)} :
      </p>
      <ul className="retention-list">
        <li>
          <strong>{PERSONAL_YEARS} ans</strong>, jusqu'au {day(personalUntil)} : coordonnées, contacts d'urgence, santé,
          régimes, réponses au formulaire, notes, codes d'accès, mails envoyés, journal et photos.
        </li>
        <li>
          <strong>{EVENT_YEARS} ans</strong>, jusqu'au {day(eventUntil)} : les noms et l'historique des plannings. Ensuite
          l'événement entier est supprimé.
        </li>
      </ul>
      <p className="people-meta">
        La base applique ces durées seule, chaque nuit. Pour une demande d'effacement d'une personne : sa fiche, «
        Statut et code d'accès », en mode édition, « Effacer cette personne ».
      </p>
      {due && photosAvailable && photos !== null && photos > 0 && (
        <div className="fiche-actions">
          <span className="people-meta">
            Délai dépassé : {photos} photo{photos > 1 ? 's' : ''} encore stockée{photos > 1 ? 's' : ''}.
          </span>
          <button className="btn is-danger" disabled={busy} onClick={purge}>
            {busy ? 'Effacement…' : 'Effacer les photos'}
          </button>
        </div>
      )}
      {message && <p className={`alert ${message.bad ? 'is-bad' : 'is-ok'}`}>{message.text}</p>}
    </SetupSection>
  );
}
