/**
 * What a volunteer sees: their own shifts, and nothing else.
 *
 * This is the only screen in the tool reachable without an account, and it is the one most
 * people will ever open. It is read by somebody standing up, on a phone, possibly at 3 in the
 * morning, possibly on a bad connection, to answer one question: where am I supposed to be, and
 * who do I call if something is wrong.
 *
 * Four decisions.
 *
 * THE CODE IS THE ONLY CREDENTIAL, and the filtering happens in Postgres, not here.
 * `get_volunteer_schedule` is SECURITY DEFINER, takes the code as its argument and returns one
 * person's shifts. A wrong code returns nothing rather than returning everything for the browser
 * to filter, which is the difference between a restriction and a curtain.
 *
 * NOBODY ELSE'S CONTACT DETAILS. Other volunteers on the same shift appear as "Marie D.", so
 * somebody knows who they are working with and cannot use this to collect a hundred and twenty
 * phone numbers. The only numbers here are the pole organisers', who are the people to call.
 *
 * THE CODE IS REMEMBERED IN THIS BROWSER. A volunteer types it once, in October, and on the
 * night the page opens straight onto their shifts. Nothing else is stored, and "changer de code"
 * clears it.
 *
 * ONE PAGE FOR EVERY CODE since 2026-10-26, a Responsable's included: they find their own fiche
 * here, and « Planning complet » takes them on to the whole planning. See PersonalPage.tsx.
 *
 * NO SHIFTS IS A NORMAL ANSWER, not an error. Between the form closing and the first solve,
 * everybody is in that state, and a screen that treats it as a failure would generate a hundred
 * messages to the régisseur in one afternoon.
 */

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';

import { useStore } from '../storeContext.ts';
import { log } from '../log/logger.ts';
import { isResponsableDoor, type ConduiteIndexEntry, type SpecialGuestReadable, type VolunteerSchedule } from '../persistence/types.ts';
import type { PersonalConduite } from '../conduite/personalConduite.tsx';
import { PersonalPage } from './PersonalPage.tsx';
import { POV_REFUSAL, isPov } from '../pov.ts';

/** The page itself, under its old name for the tests and the Responsables' view. */
export const VolunteerShifts = PersonalPage;
export { Question } from './pageParts.tsx';

const CODE_KEY = 'lototekno:code';

const readCode = (): string => {
  // The personal link of a mail carries the code, and wins over one remembered here: a phone
  // shared in a family opens on the person the mail was for.
  const linked = new URLSearchParams(window.location.search).get('code')?.trim().toUpperCase() ?? '';
  if (linked !== '') return linked;
  try {
    return window.localStorage.getItem(CODE_KEY) ?? '';
  } catch {
    // A private window, or storage the browser refuses. Typing the code again is the fallback.
    return '';
  }
};

const writeCode = (code: string): void => {
  // A « Vue POV » tab is the régisseur looking, not this person opening their page here.
  if (isPov()) return;
  try {
    if (code === '') window.localStorage.removeItem(CODE_KEY);
    else window.localStorage.setItem(CODE_KEY, code);
  } catch {
    // Not being able to remember the code costs one retype, and nothing else.
  }
};

/**
 * The code leaves the address bar once this browser remembers it, since 2026-11-17 (security plan
 * item 8). A personal link left as it was ended up in the history, in a screenshot, in a link
 * shared from the bar, and the code is the key to the page. `?code=` stays, empty, so a reload
 * still opens this door, and the code then comes back from this browser's memory.
 *
 * Only after the page was found: a code that matched nothing has nothing to protect. Never in a
 * « Vue POV » tab, which remembers nothing and would lose the person on its first reload.
 */
const dropCodeFromAddress = (): void => {
  if (isPov() || typeof window === 'undefined') return;
  const params = new URLSearchParams(window.location.search);
  if ((params.get('code') ?? '') === '') return;
  params.set('code', '');
  const { pathname, hash } = window.location;
  window.history.replaceState(window.history.state, '', `${pathname}?${params.toString()}${hash}`);
};

export function VolunteerView({
  initialCode = '',
  onLeave,
  onResponsable,
}: {
  /** A code handed over by the responsables' page, which found a bénévole or a Staff behind it. */
  initialCode?: string;
  onLeave(): void;
  /**
   * The whole planning, for a Responsable's code: since 2026-10-26 a Responsable lands on their
   * own page like everybody, and goes on from there. The planning checks the code again.
   */
  onResponsable(code: string): void;
}) {
  const store = useStore();
  const [code, setCode] = useState(() => initialCode || readCode());
  const [typed, setTyped] = useState('');
  const [schedule, setSchedule] = useState<VolunteerSchedule | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'unknown' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [photoUrls, setPhotoUrls] = useState<Record<string, string>>({});
  const [photoProblem, setPhotoProblem] = useState<string | null>(null);
  // The conduites this code may read, 2026-11-17: listed once the page is found.
  const [conduites, setConduites] = useState<{ code: string; entries: ConduiteIndexEntry[] } | null>(null);
  // Accueil spécifique, 2026-11-18: only for a Responsable of a pole the régie ticked.
  const [special, setSpecial] = useState<SpecialGuestReadable[] | null>(null);
  const conduite = useMemo<PersonalConduite | undefined>(
    () =>
      conduites && store.conduite
        ? { entries: conduites.entries, owner: conduites.code, load: (entry) => store.conduite!(conduites.code, entry.type, entry.cle) }
        : undefined,
    [conduites, store],
  );

  const look = useCallback(
    (wanted: string) => {
      if (!store.volunteerSchedule || wanted === '') return;
      setState('loading');
      setError(null);
      store
        .volunteerSchedule(wanted)
        .then((found) => {
          if (!found) {
            setState('unknown');
            setSchedule(null);
            return;
          }
          writeCode(wanted);
          dropCodeFromAddress();
          // A database before migration 49 answers a Responsable with their status only: no page
          // to show, so straight on to the planning, as before.
          if (isResponsableDoor(found) && !found.benevole) {
            onResponsable(wanted);
            return;
          }
          setSchedule(found as VolunteerSchedule);
          setState('idle');
          store.conduiteIndex?.(wanted)
            .then((entries) => setConduites(entries && entries.length > 0 ? { code: wanted, entries } : null))
            .catch(() => setConduites(null));
          store.specialGuests?.(wanted)
            .then((list) => setSpecial(list))
            .catch(() => setSpecial(null));
        })
        .catch((cause: unknown) => {
          setError(cause instanceof Error ? cause.message : String(cause));
          setState('error');
          log.warn('planning', 'Consultation bénévole en échec.');
        });
    },
    [store, onResponsable],
  );

  // A code already in this browser opens straight onto the page, which is the whole point of
  // remembering it.
  useEffect(() => {
    if (code !== '') look(code);
  }, [code, look]);

  // The faces, once the page is there: its own photo and the people it shows. A database or a
  // function not deployed yet leaves initials, and the page says nothing about it.
  const readPhotos = useCallback(() => {
    if (!store.pagePhotos || code === '') return;
    store
      .pagePhotos(code)
      .then((found) => {
        setPhotoUrls(found?.urls ?? {});
        setPhotoProblem(null);
      })
      .catch(() => setPhotoUrls({}));
  }, [store, code]);
  const hasPage = schedule !== null;
  useEffect(() => {
    if (hasPage) readPhotos();
  }, [hasPage, readPhotos]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const wanted = typed.trim().toUpperCase();
    if (wanted === '') return;
    setCode(wanted);
    look(wanted);
  };

  const forget = () => {
    writeCode('');
    setCode('');
    setTyped('');
    setSchedule(null);
    setPhotoUrls({});
    setState('idle');
    // Somebody else may type their code next on this phone: nothing of this one stays.
    setConduites(null);
    setSpecial(null);
  };

  if (!store.volunteerSchedule) {
    return (
      <div className="centered">
        <div className="card">
          <h1>Ma page</h1>
          <p>Ce mode de stockage ne donne pas accès aux pages personnelles.</p>
          <button className="btn" onClick={onLeave}>
            Retour
          </button>
        </div>
      </div>
    );
  }

  if (!schedule) {
    return (
      <div className="centered">
        <div className="card">
          <h1>Ma page</h1>
          <p>
            Entre le code d'accès qui t'a été envoyé. Il est personnel et ne change pas, que tu sois bénévole, Staff ou
            Responsable.
          </p>

          {state === 'unknown' && (
            <p className="alert is-bad">Ce code ne correspond à personne. Vérifie-le, ou demande-le à la régie.</p>
          )}
          {state === 'error' && <p className="alert is-bad">{error}</p>}

          <form className="inline-form" onSubmit={submit}>
            <input
              className="text-input is-code"
              value={typed}
              onChange={(event) => setTyped(event.target.value.toUpperCase())}
              placeholder="Code d'accès"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              // ORGANISER_CODE_LENGTH: a Staff's or a Responsable's code is typed here too.
              maxLength={14}
              required
            />
            <button className="btn is-primary" type="submit" disabled={state === 'loading'}>
              {state === 'loading' ? 'Recherche…' : 'Ouvrir ma page'}
            </button>
          </form>

          <p className="panel-sub">
            <button className="btn is-link" onClick={onLeave}>
              Je suis de la régie
            </button>
          </p>
        </div>
      </div>
    );
  }

  const pov = isPov();
  const answer = store.answerStep
    ? async (key: string, reply: 'oui' | 'non' | 'souci', comment = ''): Promise<string | null> => {
        if (pov) return POV_REFUSAL;
        try {
          const done = await store.answerStep!(code, key, reply, comment);
          if (!done) return 'Réponse refusée : ce lien ne correspond plus à une question en cours. Recharge la page.';
          look(code);
          return null;
        } catch (cause) {
          log.warn('planning', 'Réponse bénévole en échec.');
          return cause instanceof Error ? cause.message : String(cause);
        }
      }
    : undefined;

  const report = store.reportFicheError
    ? async (comment: string): Promise<string | null> => {
        if (pov) return POV_REFUSAL;
        try {
          const done = await store.reportFicheError!(code, comment);
          if (!done) return "Ton message n'a pas pu être envoyé. Recharge la page et réessaie.";
          look(code);
          return null;
        } catch (cause) {
          log.warn('planning', 'Signalement en échec.');
          return cause instanceof Error ? cause.message : String(cause);
        }
      }
    : undefined;

  const photo = store.putPagePhoto
    ? async (square: Blob): Promise<void> => {
        if (pov) throw new Error(POV_REFUSAL);
        const url = await store.putPagePhoto!(code, square);
        if (url && schedule.photo) setPhotoUrls((urls) => ({ ...urls, [schedule.photo!]: url }));
        readPhotos();
      }
    : undefined;

  return (
    <>
      {pov && <PovBanner name={`${schedule.benevole.prenom} ${schedule.benevole.nom}`.trim()} />}
      <PersonalPage
      schedule={schedule}
      photoUrls={photoUrls}
      photoProblem={photoProblem}
      onForget={forget}
      onAnswer={answer}
      onReport={report}
      onPhoto={photo}
      onPlanning={schedule.statut === 'responsable' ? () => onResponsable(code) : undefined}
      conduite={conduite}
      special={special ?? undefined}
      />
    </>
  );
}

/** Says, above the page, that the régisseur is looking through somebody else's code. */
export function PovBanner({ name }: { name: string }) {
  return (
    <div className="banner pov-banner" role="status">
      <span>
        <strong>Vue POV</strong> · la page de {name || 'cette personne'}, telle qu'elle la voit. Rien de ce qui est fait ici
        n'est envoyé en son nom.
      </span>
    </div>
  );
}
