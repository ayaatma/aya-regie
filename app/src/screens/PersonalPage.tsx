/**
 * La page personnelle, 2026-10-26: what every code opens, a bénévole's, a Staff's or a
 * Responsable's. Built for a phone held in one hand, since that is where it is read.
 *
 * THE LAYOUT THE RÉGISSEUR ASKED FOR. The photo small at the top left with the name beside it;
 * an orange line asking for one when there is none (the person frames it themselves: the régie
 * cannot reframe a picture it never saw); « Vue Planning » centred, which opens the timeline;
 * then three tabs: Résumé (poles, créneaux, total, the responsable's photo a tap away, tickets
 * and bracelets), Pratique (address, venue, text, FAQ, emergency) and Info perso (what the person
 * entered; « Signaler un changement / une erreur / une demande » sits above « Vue Planning »).
 *
 * TU, everywhere on this page: the association's own voice, as in its mails.
 */

import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';

import type { PageMate, SpecialGuestReadable, VolunteerSchedule } from '../persistence/types.ts';
import { PhotoCropper } from '../components/PhotoCropper.tsx';
import { SourceLink } from '../components/SourceLink.tsx';
import { Question, WhatsappLinks } from './pageParts.tsx';
import { PersonalTimeline } from './PersonalTimeline.tsx';
import { conduitesOfMission, inWords, joinCreneaux, leadPeople, missionsOf, ms, polesOf, poleConduites, upcoming } from './personalPage.ts';
import { InfoChip, PersonalConduiteProvider, usePersonalConduite, type PersonalConduite } from '../conduite/personalConduite.tsx';

/** « 123 456 789 012 », as the game's mail writes it. */
const groupedByThree = (numero: string): string => numero.replace(/(\d{3})(?=\d)/g, '$1 ');

/** "samedi 20 mars" and "14h00". */
export function when(iso: string): { day: string; clock: string } {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return { day: 'date inconnue', clock: '' };
  return {
    day: at.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }),
    clock: at.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
  };
}

export const hoursBetween = (from: string, to: string): number => Math.max(0, (ms(to) - ms(from)) / 3600_000);

/** "4 h" and "4 h 30". */
export function duration(hours: number): string {
  const whole = Math.floor(hours);
  const minutes = Math.round((hours - whole) * 60);
  return minutes === 0 ? `${whole} h` : `${whole} h ${String(minutes).padStart(2, '0')}`;
}

const STATUS_LABEL = { benevole: 'Bénévole', staff: 'Staff', responsable: 'Responsable', prestataire: 'Prestataire' } as const;

/** Somebody the page can show: a face, a name, a number to call when there is one. */
export interface Person {
  nom: string;
  photo?: string;
  telephone?: string;
  staff?: boolean;
  responsable?: boolean;
}

export interface PersonalPageProps {
  schedule: VolunteerSchedule;
  /** Signed URL per photo hash, from person-photo; empty when not (yet) read. */
  photoUrls?: Record<string, string>;
  /** Why the photos could not be read, if they could not. */
  photoProblem?: string | null;
  onForget(): void;
  onAnswer?: (key: string, answer: 'oui' | 'non' | 'souci', comment?: string) => Promise<string | null>;
  /** Sends a framed square as the person's own photo. Absent: no upload offered. */
  onPhoto?: (square: Blob) => Promise<void>;
  /** « Signaler une erreur ». Resolves to an error sentence, or null. */
  onReport?: (comment: string) => Promise<string | null>;
  /** A Responsable's way on to the whole planning. */
  onPlanning?: () => void;
  /** For the tests: the moment taken as now. */
  now?: number;
  /** The conduites this person may read (2026-11-17). Absent: no « 📝 Info » anywhere. */
  conduite?: PersonalConduite;
  /** Accueil spécifique, for a Responsable of a pole the régie ticked (2026-11-18). Absent: no tab. */
  special?: SpecialGuestReadable[];
}

type Tab = 'resume' | 'pratique' | 'perso' | 'accueil';

export function PersonalPage(props: PersonalPageProps) {
  return (
    <PersonalConduiteProvider value={props.conduite}>
      <PersonalPageBody {...props} />
    </PersonalConduiteProvider>
  );
}

function PersonalPageBody(props: PersonalPageProps) {
  const { photoUrls = {}, onPhoto } = props;
  // Créneaux in a row of one pole read as one mission, as the grid draws one box (2026-10-28).
  const schedule = useMemo(() => joinCreneaux(props.schedule), [props.schedule]);
  const [view, setView] = useState<'fiche' | 'planning'>('fiche');
  const [tab, setTab] = useState<Tab>('resume');
  const [shown, setShown] = useState<Person | null>(null);
  const [picked, setPicked] = useState<File | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const top = useRef(0);

  // Back from the timeline lands where the person was on the fiche.
  useEffect(() => {
    if (view === 'fiche') window.scrollTo?.(0, top.current);
    else window.scrollTo?.(0, 0);
  }, [view]);

  const statut = schedule.statut ?? 'benevole';
  const ownPhoto = schedule.photo ? photoUrls[schedule.photo] : undefined;
  const fullName = `${schedule.benevole.prenom} ${schedule.benevole.nom}`.trim();
  const surnom = (schedule.benevole.surnom ?? '').trim();

  const pickPhoto = (): void => fileInput.current?.click();
  const onFile = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0] ?? null;
    event.target.value = '';
    if (file) setPicked(file);
  };

  const cropper = picked && onPhoto && (
    <PhotoCropper
      name={schedule.benevole.prenom}
      self
      load={() => Promise.resolve(picked)}
      onCancel={() => setPicked(null)}
      onDone={async (square) => {
        await onPhoto(square);
        setPicked(null);
      }}
    />
  );
  const input = (
    <input ref={fileInput} type="file" accept="image/*" hidden onChange={onFile} aria-label="Choisir ma photo" />
  );
  const card = shown && <PersonCard person={shown} url={shown.photo ? photoUrls[shown.photo] : undefined} onClose={() => setShown(null)} />;

  if (view === 'planning') {
    return (
      <>
        <PersonalTimeline schedule={schedule} photoUrls={photoUrls} onBack={() => setView('fiche')} onPerson={setShown} now={props.now} />
        {card}
      </>
    );
  }

  return (
    <div className="benevole perso">
      <header className="perso-head">
        <button
          type="button"
          className={`perso-avatar${ownPhoto ? '' : ' is-empty'}`}
          aria-label={ownPhoto ? 'Voir ma photo' : 'Ajouter ma photo'}
          onClick={() => (ownPhoto ? setShown({ nom: fullName, photo: schedule.photo }) : onPhoto && pickPhoto())}
        >
          {ownPhoto ? <img src={ownPhoto} alt="" /> : <span>{initials(fullName)}</span>}
        </button>
        <div className="perso-who">
          <strong>{fullName}</strong>
          {surnom !== '' && <span className="perso-surnom">« {surnom} »</span>}
          <span className="benevole-sub">
            {STATUS_LABEL[statut]}
            {ownPhoto && onPhoto && (
              <>
                {' · '}
                <button type="button" className="btn is-link" onClick={pickPhoto}>
                  Changer ma photo
                </button>
              </>
            )}
          </span>
        </div>
        <button type="button" className="btn is-small" onClick={props.onForget}>
          Changer de code
        </button>
      </header>
      {input}

      {!ownPhoto && (
        <div className="perso-nophoto">
          <p>
            Pas de photo pour ton profil : merci d'uploader une photo, ça nous aidera à nous identifier plus facilement
            entre nous si besoin.
          </p>
          {onPhoto && (
            <button type="button" className="btn" onClick={pickPhoto}>
              Ajouter ma photo
            </button>
          )}
        </div>
      )}
      {props.photoProblem && <p className="benevole-note">{props.photoProblem}</p>}

      <NextMission schedule={schedule} now={props.now} />

      {(schedule.questions ?? []).length > 0 && (
        <section className="benevole-questions" aria-label="Questions de l'organisation">
          {(schedule.questions ?? []).map((q) => (
            <Question
              key={q.key}
              question={q}
              hours={statut === 'benevole' ? schedule.benevole.heures_demandees : totalHours(schedule)}
              onAnswer={props.onAnswer}
            />
          ))}
        </section>
      )}

      {(schedule.jeux ?? []).map((jeu) => (
        <section key={`${jeu.label}-${jeu.numero}`} className="card benevole-game" aria-label={jeu.label}>
          <strong>{jeu.label}</strong>
          <p>
            Ton numéro : <span className="benevole-game-number">{groupedByThree(jeu.numero)}</span>
          </p>
          <p className="benevole-sub">À saisir avec l'adresse {jeu.email}, la seule que le jeu accepte avec ce numéro.</p>
          {jeu.lien.startsWith('https://') && (
            <a className="btn is-primary" href={jeu.lien} target="_blank" rel="noopener noreferrer">
              Ouvrir le jeu
            </a>
          )}
        </section>
      ))}

      <WhatsappLinks whatsapp={schedule.whatsapp} />

      {props.onReport && <ReportBox onReport={props.onReport} />}

      <div className="perso-main-actions">
        <button
          type="button"
          className="btn is-primary perso-planning-btn"
          onClick={() => {
            top.current = window.scrollY ?? 0;
            setView('planning');
          }}
        >
          Vue Planning
        </button>
        {props.onPlanning && (
          <button type="button" className="btn" onClick={props.onPlanning}>
            Planning complet de l'événement
          </button>
        )}
      </div>

      <nav className="perso-tabs" role="tablist" aria-label="Ma fiche">
        {(
          [
            ['resume', 'Résumé'],
            ['pratique', 'Pratique'],
            ['perso', 'Info perso'],
            ...(props.special ? ([['accueil', 'Accueil spécifique']] as const) : []),
          ] as ReadonlyArray<readonly [Tab, string]>
        ).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={`perso-tab${tab === id ? ' is-on' : ''}`} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </nav>

      {tab === 'resume' && <Summary schedule={schedule} photoUrls={photoUrls} onPerson={setShown} />}
      {tab === 'pratique' && <Practical schedule={schedule} />}
      {tab === 'perso' && <Personal schedule={schedule} />}
      {tab === 'accueil' && props.special && <SpecialWelcome people={props.special} />}

      <SourceLink className="source-link perso-source" />

      {cropper}
      {card}
    </div>
  );
}

const initials = (name: string): string =>
  name
    .split(/\s+/)
    .filter((w) => w !== '')
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');

const totalHours = (schedule: VolunteerSchedule): number =>
  schedule.creneaux.reduce((sum, c) => sum + hoursBetween(c.debut, c.fin), 0);

/** A face: the photo when there is one, the initials otherwise. */
export function Face({ person, url, size = 28 }: { person: Person; url?: string; size?: number }) {
  return (
    <span className="perso-face" style={{ width: size, height: size, fontSize: Math.round(size * 0.4) }}>
      {url ? <img src={url} alt="" /> : initials(person.nom)}
    </span>
  );
}

/** A name to tap, which opens the person's photo. */
export function PersonChip({ person, url, onPerson }: { person: Person; url?: string; onPerson(person: Person): void }) {
  return (
    <button type="button" className="perso-chip" onClick={() => onPerson(person)}>
      <Face person={person} url={url} size={22} />
      <span>
        {person.nom}
        {person.staff && <span className="perso-chip-mark"> · Staff</span>}
      </span>
    </button>
  );
}

/** The photo large, the name, and the number to call for a responsable. */
function PersonCard({ person, url, onClose }: { person: Person; url?: string; onClose(): void }) {
  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div className="dialog is-small perso-card" role="dialog" aria-modal="true" aria-label={person.nom} onClick={(e) => e.stopPropagation()}>
        <div className="perso-card-photo">{url ? <img src={url} alt={`Photo de ${person.nom}`} /> : <span>{initials(person.nom)}</span>}</div>
        <strong>{person.nom}</strong>
        {person.responsable && <span className="benevole-sub">Responsable</span>}
        {person.staff && <span className="benevole-sub">Staff</span>}
        {!url && <span className="benevole-sub">Pas encore de photo.</span>}
        <span className="setup-confirm">
          {person.telephone && person.telephone.trim() !== '' && (
            <a className="btn is-primary" href={`tel:${person.telephone.replace(/\s/g, '')}`}>
              Appeler
            </a>
          )}
          <button type="button" className="btn" onClick={onClose}>
            Fermer
          </button>
        </span>
      </div>
    </div>
  );
}

/** « Ta prochaine mission dans 2 h 15 », on the day only. */
function NextMission({ schedule, now }: { schedule: VolunteerSchedule; now?: number }) {
  const [clock, setClock] = useState(() => now ?? Date.now());
  useEffect(() => {
    if (now !== undefined) return;
    const timer = window.setInterval(() => setClock(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, [now]);
  const found = useMemo(() => upcoming(missionsOf(schedule), clock), [schedule, clock]);
  if (!found) return null;
  const at = when(found.ongoing ? found.mission.fin : found.mission.debut).clock;
  return (
    <p className="perso-next" role="status">
      {found.ongoing ? (
        <>
          En ce moment : <strong>{found.mission.label}</strong>, jusqu'à {at}
        </>
      ) : (
        <>
          Ta prochaine mission dans <strong>{inWords(found.minutes)}</strong> : {found.mission.label}, à {at}
        </>
      )}
    </p>
  );
}

// ---------------------------------------------------------------------------
// Résumé
// ---------------------------------------------------------------------------

export const matesOf = (equipe: readonly PageMate[] | undefined, avec: readonly string[]): Person[] =>
  equipe ? equipe.map((m) => ({ nom: m.nom, photo: m.photo, staff: m.staff })) : avec.map((nom) => ({ nom }));

/**
 * The bracelets held, each with a small « ℹ️ » when the régie described it (2026-11-17): one tap
 * shows what it gives under the line, another hides it.
 */
function BraceletLine({ labels, info }: { labels: readonly string[]; info: Readonly<Record<string, string>> }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <li>
      Bracelet{labels.length > 1 ? 's' : ''} :{' '}
      {labels.map((label, i) => (
        <span key={label}>
          {i > 0 && ', '}
          <strong>{label}</strong>
          {(info[label] ?? '').trim() !== '' && (
            <button
              type="button"
              className="bracelet-info-btn"
              aria-expanded={open === label}
              title={`À quoi sert le bracelet ${label}`}
              onClick={() => setOpen((current) => (current === label ? null : label))}
            >
              ℹ️
            </button>
          )}
        </span>
      ))}
      {open !== null && (info[open] ?? '') !== '' && (
        <span className="bracelet-info">
          <strong>{open}</strong> : {info[open]}
        </span>
      )}
    </li>
  );
}

function Summary({ schedule, photoUrls, onPerson }: { schedule: VolunteerSchedule; photoUrls: Record<string, string>; onPerson(p: Person): void }) {
  const missions = missionsOf(schedule);
  const conduite = usePersonalConduite();
  const poleTexts = conduite ? poleConduites(conduite.entries) : [];
  const total = missions.reduce((sum, m) => sum + hoursBetween(m.debut, m.fin), 0);
  const poles = polesOf(schedule);
  const statut = schedule.statut ?? 'benevole';
  const droits = schedule.droits;
  const arrival = schedule.presence?.montage ? when(schedule.presence.montage) : null;
  const departure = schedule.presence?.demontage ? when(schedule.presence.demontage) : null;

  return (
    <section className="perso-panel" role="tabpanel" aria-label="Résumé">
      {poles.length > 0 && (
        <p className="perso-poles">
          <span className="perso-label">{poles.length > 1 ? 'Tes pôles' : 'Ton pôle'}</span> {poles.join(' · ')}
        </p>
      )}
      {poleTexts.length > 0 && (
        // The poles' conduites, 2026-11-17: one chip each, named after the pole.
        <div className="perso-conduites">
          {poleTexts.map((entry) => (
            <InfoChip key={entry.cle} entries={[entry]} title={`Info ${entry.titre ?? ''}`} label={`Info ${entry.titre ?? ''}`} />
          ))}
        </div>
      )}
      {/* A Staff or a Responsable with no créneau is not told so (2026-11-02): it only confused them. */}
      {(missions.length > 0 || statut === 'benevole') && (
        <p className="perso-total">
          {missions.length === 0
            ? `Pas encore de créneau (${schedule.benevole.heures_demandees} h demandées).`
            : `${missions.length} créneau${missions.length > 1 ? 'x' : ''}, ${duration(total)} au total`}
        </p>
      )}

      {(schedule.responsabilites ?? []).length > 0 && (
        <>
          <h2 className="benevole-h2">Tu es responsable de</h2>
          <ul className="benevole-list benevole-reperes">
            {(schedule.responsabilites ?? []).map((r) => (
              <li key={`${r.pole}-${r.debut}`} className="benevole-repere">
                <span className="benevole-pole">{r.pole}</span>{' '}
                <span className="benevole-day">
                  {r.debut && r.fin ? `${when(r.debut).day}, ${when(r.debut).clock} à ${when(r.fin).clock}` : "toute la durée de l'événement"}
                </span>
                {r.equipe && (
                  // Who works there and when, with the number to call (2026-11-02).
                  <ul className="perso-lead">
                    {r.equipe.length === 0 && <li className="benevole-sub">Personne de placé pour l'instant.</li>}
                    {leadPeople(r.equipe).map(({ mate, spans }) => {
                      const person: Person = { nom: mate.nom, photo: mate.photo || undefined, telephone: mate.telephone, staff: mate.staff };
                      return (
                        <li key={`${mate.nom}-${mate.telephone}`} className="perso-lead-row">
                          <PersonChip person={person} url={mate.photo ? photoUrls[mate.photo] : undefined} onPerson={onPerson} />
                          <span className="perso-lead-time">
                            {spans.map((s) => `${when(s.debut).clock} à ${when(s.fin).clock}`).join(', ')}
                          </span>
                          {mate.telephone.trim() !== '' && (
                            <a className="btn is-small" href={`tel:${mate.telephone.replace(/\s/g, '')}`}>
                              Appeler
                            </a>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      {missions.length === 0 && statut === 'benevole' && (
        <p className="benevole-note">
          C'est normal tant que la répartition n'est pas terminée : tu recevras un message quand elle le sera, et cette page
          l'affichera.
        </p>
      )}

      {missions.length > 0 && (
        <ol className="benevole-list">
          {missions.map((m) => {
            const start = when(m.debut);
            const end = when(m.fin);
            const creneau = m.moment === 'exploit' && !m.evenement ? schedule.creneaux[m.index] : undefined;
            const mates = creneau ? matesOf(creneau.equipe, creneau.avec) : [];
            return (
              <li key={`${m.moment}-${m.debut}-${m.label}`} className={`benevole-shift is-${m.moment}`}>
                <div className="benevole-when">
                  <span className="benevole-day">{start.day}</span>
                  <span className="benevole-clock">
                    {start.clock} à {end.clock}
                  </span>
                  <span className="benevole-length">{duration(hoursBetween(m.debut, m.fin))}</span>
                </div>
                <div className="benevole-pole">
                  {m.label}
                  {m.moment !== 'exploit' && <span className="benevole-avec"> {m.moment === 'montage' ? 'Montage' : 'Démontage'}</span>}
                  {m.evenement && <span className="benevole-avec"> Général</span>}
                  {conduite && (
                    <>
                      {' '}
                      <InfoChip entries={conduitesOfMission(conduite.entries, m, schedule)} title={m.label} />
                    </>
                  )}
                </div>
                {creneau && creneau.responsables.length > 0 && (
                  <div className="perso-chips">
                    <span className="perso-label">Responsable{creneau.responsables.length > 1 ? 's' : ''}</span>
                    {creneau.responsables.map((chef) => {
                      const person: Person = { nom: chef.nom, photo: chef.photo, telephone: chef.telephone, responsable: true };
                      return (
                        <span key={chef.nom} className="benevole-chef">
                          <PersonChip person={person} url={chef.photo ? photoUrls[chef.photo] : undefined} onPerson={onPerson} />
                          {chef.telephone !== '' && (
                            // A tap, not a number to copy out: the line somebody needs at 3 in the
                            // morning with one hand free.
                            <a className="btn is-small" href={`tel:${chef.telephone.replace(/\s/g, '')}`}>
                              Appeler
                            </a>
                          )}
                        </span>
                      );
                    })}
                  </div>
                )}
                {mates.length > 0 && (
                  <div className="perso-chips">
                    <span className="perso-label">Avec</span>
                    {mates.map((mate, i) => (
                      <PersonChip key={`${mate.nom}-${i}`} person={mate} url={mate.photo ? photoUrls[mate.photo] : undefined} onPerson={onPerson} />
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}

      {(arrival || departure) && (
        <ul className="benevole-list benevole-reperes perso-presence">
          {arrival && (
            <li className="benevole-repere">
              <span className="benevole-pole">Arrivée au montage</span> <span className="benevole-day">{arrival.day}</span>{' '}
              <span className="benevole-clock">{arrival.clock}</span>
            </li>
          )}
          {departure && (
            <li className="benevole-repere">
              <span className="benevole-pole">Départ du démontage</span> <span className="benevole-day">{departure.day}</span>{' '}
              <span className="benevole-clock">{departure.clock}</span>
            </li>
          )}
        </ul>
      )}

      <h2 className="benevole-h2">Tickets et accès</h2>
      {droits ? (
        <ul className="perso-droits">
          <li>
            <strong>{droits.boissons}</strong> ticket{droits.boissons > 1 ? 's' : ''} boisson
          </li>
          {droits.repas_moments ? (
            // By moment since 2026-11-02: the exploit's meals are tickets, the phases' are served there.
            <>
              {droits.repas_moments.exploit > 0 && (
                <li>
                  <strong>{droits.repas_moments.exploit}</strong> ticket{droits.repas_moments.exploit > 1 ? 's' : ''} repas
                </li>
              )}
              {droits.repas_moments.montage > 0 && (
                <li>
                  <strong>{droits.repas_moments.montage}</strong> repas au montage
                </li>
              )}
              {droits.repas_moments.demontage > 0 && (
                <li>
                  <strong>{droits.repas_moments.demontage}</strong> repas au démontage
                </li>
              )}
              {droits.repas > 0 && droits.repas_detail.length > 0 && (
                <li className="benevole-sub">{droits.repas_detail.join(', ')}</li>
              )}
            </>
          ) : (
            <li>
              <strong>{droits.repas}</strong> repas
              {droits.repas_detail.length > 0 && <span className="benevole-sub"> ({droits.repas_detail.join(', ')})</span>}
            </li>
          )}
          {droits.billet !== '' && (
            <li>
              Entrée : <strong>{droits.billet}</strong>
            </li>
          )}
          {droits.bracelets.length > 0 && <BraceletLine labels={droits.bracelets} info={droits.bracelets_info ?? {}} />}
          {(droits.vetements ?? []).length > 0 && (
            <li>
              Vêtement{droits.vetements!.length > 1 ? 's' : ''} : <strong>{droits.vetements!.join(' · ')}</strong>
            </li>
          )}
        </ul>
      ) : (
        <p className="benevole-note">Tes tickets et tes accès s'afficheront ici dès que la régie les aura calculés.</p>
      )}

      <p className="benevole-note">
        Ce planning peut encore changer d'ici l'événement. Rouvre cette page la veille pour être sûr ou sûre de l'avoir à jour.
      </p>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Pratique
// ---------------------------------------------------------------------------

function Practical({ schedule }: { schedule: VolunteerSchedule }) {
  const p = schedule.pratique;
  if (!p) return <p className="benevole-note">Les infos pratiques ne sont pas encore disponibles.</p>;
  const start = when(p.debut);
  const end = when(p.fin);
  const sameDay = start.day === end.day;
  const nothingTyped = p.adresse.trim() === '' && p.lieu.trim() === '' && p.texte.trim() === '' && p.faq.length === 0;
  return (
    <section className="perso-panel" role="tabpanel" aria-label="Pratique">
      <h2 className="benevole-h2">{p.evenement}</h2>
      <p>
        <span className="benevole-day">{start.day}</span> de {start.clock} {sameDay ? 'à' : `au ${end.day}`} {end.clock}
      </p>
      {(p.lieu.trim() !== '' || p.adresse.trim() !== '') && (
        <div className="card perso-place">
          {p.lieu.trim() !== '' && <strong>{p.lieu}</strong>}
          {p.adresse.trim() !== '' && (
            <>
              <p className="perso-text">{p.adresse}</p>
              <a
                className="btn"
                href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${p.lieu} ${p.adresse}`.trim())}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                Itinéraire
              </a>
            </>
          )}
        </div>
      )}
      {p.texte.trim() !== '' && <p className="perso-text">{p.texte}</p>}
      {p.urgence_tel.trim() !== '' && (
        <div className="card perso-urgence">
          <strong>En cas d'urgence</strong>
          <span>{p.urgence_nom.trim() !== '' ? p.urgence_nom : 'La régie'}</span>
          <a className="btn is-primary" href={`tel:${p.urgence_tel.replace(/\s/g, '')}`}>
            Appeler le {p.urgence_tel}
          </a>
        </div>
      )}
      {p.faq.length > 0 && (
        <>
          <h2 className="benevole-h2">Questions fréquentes</h2>
          <div className="perso-faq">
            {p.faq.map((q, i) => (
              <details key={`${i}-${q.question}`}>
                <summary>{q.question}</summary>
                <p className="perso-text">{q.reponse}</p>
              </details>
            ))}
          </div>
        </>
      )}
      {nothingTyped && <p className="benevole-note">La régie n'a pas encore rempli les infos pratiques.</p>}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Info perso
// ---------------------------------------------------------------------------

function Personal({ schedule }: { schedule: VolunteerSchedule }) {
  const p = schedule.perso;

  if (!p) return <p className="benevole-note">Tes informations ne sont pas encore disponibles.</p>;
  const yesNo = (value: boolean | undefined): string => (value ? 'oui' : 'non');
  const rows: Array<[string, string]> = [
    ['Prénom', p.prenom],
    ['Nom', p.nom],
    ['Surnom', p.surnom],
    ['E-mail', p.email],
    ['Téléphone', p.telephone],
    ['Régime', p.regime],
    ['Allergies', p.allergies],
    ["Contact d'urgence", p.contact_urgence],
    ...(p.heures_demandees !== undefined ? ([['Heures proposées', `${String(p.heures_demandees).replace('.', ',')} h`]] as Array<[string, string]>) : []),
    ...(p.choix && p.choix.length > 0 ? ([['Pôles souhaités', p.choix.join(', ')]] as Array<[string, string]>) : []),
    ...(p.disponibilites !== undefined ? ([['Disponibilités', p.disponibilites]] as Array<[string, string]>) : []),
    ...(p.montage !== undefined ? ([['Montage', yesNo(p.montage)]] as Array<[string, string]>) : []),
    ...(p.demontage !== undefined ? ([['Démontage', yesNo(p.demontage)]] as Array<[string, string]>) : []),
  ];

  return (
    <section className="perso-panel" role="tabpanel" aria-label="Info perso">
      <dl className="perso-infos">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value.trim() === '' ? <span className="benevole-sub">non renseigné</span> : value}</dd>
          </div>
        ))}
      </dl>


      {(schedule.remarques ?? []).length > 0 && (
        <>
          <h2 className="benevole-h2">Tes signalements</h2>
          <ul className="perso-remarques">
            {(schedule.remarques ?? []).map((r, i) => (
              <li key={`${r.le}-${i}`}>
                <span className="benevole-sub">
                  {when(r.le).day}, {r.traite ? 'pris en compte' : 'en attente'}
                </span>
                <span>{r.texte}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/**
 * « Signaler un changement / une erreur / une demande », since 2026-11-02 at the top of the page,
 * just above « Vue Planning », whatever the tab: the one way a person talks back to the régie,
 * and it was hidden at the bottom of « Info perso ». Renamed the same day because what people
 * send is as often a change or a request as an error. Same `person_remark` row as before.
 */
export const REPORT_LABEL = 'Signaler un changement / une erreur / une demande';

const PROOF_WORD: Record<'a_valider' | 'valide' | 'refuse', string> = { a_valider: 'à valider', valide: 'validé', refuse: 'refusé' };

/**
 * Accueil spécifique on a Responsable's page, 2026-11-18: the people to welcome, read only. The
 * régie fills it (Personnes > Accueil spécifique) and ticks the poles that see it.
 */
function SpecialWelcome({ people }: { people: readonly SpecialGuestReadable[] }) {
  const access = people.filter((p) => p.besoins !== null);
  const proof = people.filter((p) => p.justificatif !== null);
  const who = (p: SpecialGuestReadable): string => `${p.prenom} ${p.nom}`.trim() || 'Sans nom';
  return (
    <section className="perso-panel perso-special" role="tabpanel" aria-label="Accueil spécifique">
      <p className="benevole-sub">Données personnelles : à ne pas copier ni transmettre. Elles sont effacées après l'événement.</p>
      <h2 className="benevole-h2">Accessibilité ({access.length})</h2>
      {access.length === 0 ? (
        <p className="benevole-sub">Personne pour l'instant.</p>
      ) : (
        <ul className="perso-special-list">
          {access.map((p, i) => (
            <li key={`a-${i}`}>
              <strong>{who(p)}</strong>
              {(p.besoins ?? []).length > 0 ? <span className="chip">{(p.besoins ?? []).join(', ')}</span> : <span className="chip is-warn">besoin à préciser</span>}
              {p.reponse && <p>« {p.reponse} »</p>}
              {p.note && <p className="benevole-sub">Note : {p.note}</p>}
              {p.email && (
                <a className="benevole-sub" href={`mailto:${p.email}`}>
                  {p.email}
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
      <h2 className="benevole-h2">Tarifs à justifier ({proof.length})</h2>
      {proof.length === 0 ? (
        <p className="benevole-sub">Personne pour l'instant.</p>
      ) : (
        <ul className="perso-special-list">
          {proof.map((p, i) => (
            <li key={`p-${i}`}>
              <strong>{who(p)}</strong>
              <span className={`chip${p.justificatif === 'valide' ? ' is-ok' : p.justificatif === 'refuse' ? ' is-bad' : ' is-warn'}`}>
                Justificatif {PROOF_WORD[p.justificatif!]}
              </span>
              {p.tarif && <span className="benevole-sub">{p.tarif}</span>}
              {p.note && <p className="benevole-sub">Note : {p.note}</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ReportBox({ onReport }: { onReport(comment: string): Promise<string | null> }) {
  const [writing, setWriting] = useState(false);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  const send = async (): Promise<void> => {
    if (comment.trim() === '') return;
    setBusy(true);
    const failed = await onReport(comment.trim());
    setBusy(false);
    setProblem(failed);
    if (failed === null) {
      setSent(true);
      setWriting(false);
      setComment('');
    }
  };

  return (
    <div className="perso-report">
      {sent && <p className="perso-ok">Merci, la régie a bien reçu ton message.</p>}
      {writing ? (
        <div className="benevole-question-souci">
          <textarea
            className="select"
            aria-label="Ton message pour la régie"
            placeholder="Dis-nous ce qui change, ce qui est faux ou ce que tu demandes."
            maxLength={1000}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
          <div className="benevole-question-buttons">
            <button type="button" className="btn is-primary" disabled={busy || comment.trim() === ''} onClick={() => void send()}>
              {busy ? 'Envoi…' : 'Envoyer'}
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => setWriting(false)}>
              Annuler
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          className="btn perso-report-btn"
          onClick={() => {
            setSent(false);
            setWriting(true);
          }}
        >
          {REPORT_LABEL}
        </button>
      )}
      {problem && <p className="alert is-bad">{problem}</p>}
    </div>
  );
}
