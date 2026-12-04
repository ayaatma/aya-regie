/**
 * Personnes > Accueil spécifique, 2026-11-18. The régisseur's words: « Public avec besoin de
 * validation » (places sold cheaper against a proof, a low quotient familial, that the régie marks
 * valid once received) and « les PMR mais aussi les personnes aveugles/malvoyantes ou
 * sourdes/malentendantes », accompanied at the door and after, written to before the event, and
 * seen by the Responsable of the accessibility pole.
 *
 * Both lists are filled by the reading of HelloAsso (Suivi > Ventes reads the same): a tariff ticked
 * below puts its buyers on « Tarifs à justifier »; an answer to a question ticked below puts its
 * author on « Accessibilité », where the régie reads it and picks the need by hand (the answer is
 * free text on most forms) or sets it aside. Somebody else is added by hand after a search in
 * HelloAsso. Decisions of 2026-11-18 in .claude/memory/project_todo_2026_11_18.md.
 *
 * PERSONAL AND HEALTH DATA: nothing here is in the plan, its history or its exports. The rows are
 * deleted `retentionDays` after the event (migration 77).
 */

import { useCallback, useEffect, useMemo, useState } from 'react';

import { useLoadedPlan, usePlan } from '../store/store.tsx';
import {
  addByHand,
  fillPublicMail,
  loadSpecial,
  PROOF_LABEL,
  PUBLIC_PLACEHOLDERS,
  removeFromList,
  saveSetting,
  searchHelloAsso,
  sendPublicMail,
  specialAvailable,
  syncSpecial,
  updateGuest,
  type Found,
  type GuestChange,
  type NeedCategory,
  type ProofState,
  type PublicMail,
  type SpecialData,
  type SpecialGuest,
  type SpecialSetting,
} from './specialStore.ts';

const PROOF_STATES: ProofState[] = ['a_valider', 'valide', 'refuse'];
const ADDRESS = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;

const nameOf = (g: { firstName: string; lastName: string }): string => `${g.firstName} ${g.lastName}`.trim() || 'Sans nom';
const byName = (a: SpecialGuest, b: SpecialGuest): number =>
  `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`, 'fr', { sensitivity: 'base' });
const shortDate = (iso: string): string =>
  new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const slugOf = (label: string): string =>
  label
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'besoin';

export function SpecialScreen() {
  const { id: eventId } = usePlan();
  const [data, setData] = useState<SpecialData | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [writing, setWriting] = useState(false);

  const reload = useCallback(async () => {
    if (eventId === null) return;
    try {
      setData(await loadSpecial(eventId));
      setProblem(null);
    } catch (error) {
      setProblem((error as Error).message);
    }
  }, [eventId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  /** A change shown at once, written, and read back if the base refused it. */
  const change = async (itemId: string, patch: GuestChange): Promise<void> => {
    if (eventId === null) return;
    setData((d) => d && { ...d, guests: d.guests.map((g) => (g.itemId === itemId ? { ...g, ...patch } : g)) });
    try {
      await updateGuest(eventId, itemId, patch);
    } catch (error) {
      setProblem((error as Error).message);
      await reload();
    }
  };

  const changeSetting = async (next: SpecialSetting): Promise<void> => {
    if (eventId === null) return;
    setData((d) => d && { ...d, setting: next });
    try {
      await saveSetting(eventId, next);
    } catch (error) {
      setProblem((error as Error).message);
      await reload();
    }
  };

  const run = async (what: () => Promise<string | void>): Promise<void> => {
    setBusy(true);
    setProblem(null);
    setNote(null);
    try {
      const said = await what();
      if (said) setNote(said);
      await reload();
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const sync = (): Promise<void> =>
    run(async () => {
      const done = await syncSpecial(eventId!);
      if (!done.accueil) return 'Ventes lues, mais la fonction helloasso déployée ne connaît pas encore l’accueil spécifique.';
      if ('erreur' in done.accueil) throw new Error(done.accueil.erreur);
      return `HelloAsso lu : ${done.accueil.justificatifs} personne(s) à tarif justifié, ${done.accueil.besoins} réponse(s) à lire ou lue(s).`;
    });

  if (eventId === null) return null;
  if (!data) {
    return (
      <div className="screen is-wide">
        <div className="screen-main">
          <div className="screen-body">{problem ? <p className="issue">{problem}</p> : <p className="panel-sub">Lecture…</p>}</div>
        </div>
      </div>
    );
  }

  const mailsOf = (itemId: string): PublicMail[] => data.mails.filter((m) => m.itemId === itemId);
  const toggle = (itemId: string): void =>
    setPicked((set) => {
      const next = new Set(set);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  const pickAll = (ids: string[]): void =>
    setPicked((set) => {
      const all = ids.every((id) => set.has(id));
      const next = new Set(set);
      for (const id of ids) {
        if (all) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  const pickedGuests = data.guests.filter((g) => picked.has(g.itemId) && !g.cancelled).sort(byName);

  return (
    <div className="screen is-wide">
      <div className="screen-main">
        <div className="toolbar">
          <strong>Accueil spécifique</strong>
          <span className="toolbar-sep" />
          {data.connected ? (
            <button className="btn" disabled={busy} onClick={() => void sync()} title="Relit HelloAsso (les ventes avec)">
              {busy ? 'Lecture…' : 'Mettre à jour depuis HelloAsso'}
            </button>
          ) : (
            <span className="toolbar-note">
              {specialAvailable ? 'HelloAsso se relie dans Suivi, Ventes.' : 'Démonstration : des personnes inventées, rien ne part.'}
            </span>
          )}
          <span className="toolbar-sep" />
          <button className="btn is-primary" disabled={pickedGuests.length === 0} onClick={() => setWriting(true)}>
            Écrire aux personnes cochées ({pickedGuests.length})
          </button>
          <span className="toolbar-note">Données personnelles effacées {data.setting.retentionDays} jours après l'événement.</span>
        </div>

        <div className="screen-body special">
          {problem && <p className="issue">{problem}</p>}
          {note && <p className="sales-note">{note}</p>}

          <ProofSection
            data={data}
            picked={picked}
            onToggle={toggle}
            onPickAll={pickAll}
            onChange={change}
            onRemove={(g) => void run(async () => removeFromList(eventId, g, 'proof'))}
            mailsOf={mailsOf}
          />
          <AccessSection
            data={data}
            picked={picked}
            onToggle={toggle}
            onPickAll={pickAll}
            onChange={change}
            onRemove={(g) => void run(async () => removeFromList(eventId, g, 'access'))}
            mailsOf={mailsOf}
          />
          <AddByHand
            data={data}
            onAdd={(found, list) =>
              run(async () => {
                await addByHand(eventId, found, list, data.guests.find((g) => g.itemId === found.itemId));
                return `Ajout de ${nameOf(found)} à « ${list === 'proof' ? 'Tarifs à justifier' : 'Accessibilité'} ».`;
              })
            }
          />
          <SettingsCard data={data} onChange={(next) => void changeSetting(next)} />
        </div>
      </div>
      {writing && (
        <WriteDialog
          eventId={eventId}
          guests={pickedGuests}
          onClose={() => {
            setWriting(false);
            void reload();
          }}
        />
      )}
    </div>
  );
}

interface SectionProps {
  data: SpecialData;
  picked: Set<string>;
  onToggle(itemId: string): void;
  onPickAll(ids: string[]): void;
  onChange(itemId: string, patch: GuestChange): Promise<void>;
  onRemove(guest: SpecialGuest): void;
  mailsOf(itemId: string): PublicMail[];
}

function PickAll({ ids, picked, onPickAll }: { ids: string[]; picked: Set<string>; onPickAll(ids: string[]): void }) {
  const all = ids.length > 0 && ids.every((id) => picked.has(id));
  return <input type="checkbox" aria-label="Tout cocher" checked={all} disabled={ids.length === 0} onChange={() => onPickAll(ids)} />;
}

/** A note typed freely, written when the field is left. */
function NoteField({ guest, onChange }: { guest: SpecialGuest; onChange: SectionProps['onChange'] }) {
  const [text, setText] = useState(guest.note);
  useEffect(() => setText(guest.note), [guest.note]);
  return (
    <input
      className="select special-note"
      aria-label={`Note sur ${nameOf(guest)}`}
      placeholder="Note"
      maxLength={4000}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => text !== guest.note && void onChange(guest.itemId, { note: text })}
    />
  );
}

function MailsCell({ mails }: { mails: PublicMail[] }) {
  if (mails.length === 0) return <span className="people-meta">aucun</span>;
  const last = mails[0]!;
  return (
    <span className={last.outcome === 'echec' ? 'is-bad' : ''} title={mails.map((m) => `${shortDate(m.sentAt)} · ${m.subject}${m.outcome === 'echec' ? ` (échec : ${m.error})` : ''}`).join('\n')}>
      {mails.length} · {last.outcome === 'echec' ? 'échec ' : ''}
      {shortDate(last.sentAt)}
    </span>
  );
}

function WhoCell({ guest }: { guest: SpecialGuest }) {
  return (
    <td>
      <strong>{nameOf(guest)}</strong>
      {guest.cancelled && <span className="chip is-bad special-chip">Annulé sur HelloAsso</span>}
      <div className="people-meta">
        {guest.email || 'pas d’adresse'}
        {guest.tariff ? ` · ${guest.tariff}` : ''}
      </div>
    </td>
  );
}

function ProofSection({ data, picked, onToggle, onPickAll, onChange, onRemove, mailsOf }: SectionProps) {
  const [filter, setFilter] = useState<ProofState | 'tous'>('tous');
  const all = data.guests.filter((g) => g.proof).sort(byName);
  const shown = filter === 'tous' ? all : all.filter((g) => g.proofState === filter);
  const count = (s: ProofState): number => all.filter((g) => g.proofState === s && !g.cancelled).length;
  return (
    <section className="card">
      <div className="guests-head">
        <h2>
          Tarifs à justifier <span className="people-meta">({all.length})</span>
        </h2>
        <div className="sales-ranges" role="group" aria-label="Filtrer par état">
          <button type="button" className={`btn is-small${filter === 'tous' ? ' is-primary' : ''}`} aria-pressed={filter === 'tous'} onClick={() => setFilter('tous')}>
            Tous
          </button>
          {PROOF_STATES.map((s) => (
            <button key={s} type="button" className={`btn is-small${filter === s ? ' is-primary' : ''}`} aria-pressed={filter === s} onClick={() => setFilter(s)}>
              {PROOF_LABEL[s]} ({count(s)})
            </button>
          ))}
        </div>
      </div>
      <p className="panel-sub">
        Les personnes qui ont pris un tarif vendu contre un justificatif. Passez-les en « Validé » quand le justificatif reçu
        convient. Les tarifs concernés se cochent dans les réglages, plus bas.
      </p>
      {data.setting.proofTariffs.length === 0 && all.length === 0 ? (
        <p className="panel-sub">Aucun tarif coché pour l'instant.</p>
      ) : shown.length === 0 ? (
        <p className="panel-sub">Personne ici.</p>
      ) : (
        <table className="guests-list special-list">
          <thead>
            <tr>
              <th>
                <PickAll ids={shown.filter((g) => !g.cancelled).map((g) => g.itemId)} picked={picked} onPickAll={onPickAll} />
              </th>
              <th>Personne</th>
              <th>Justificatif</th>
              <th>Note</th>
              <th>Mails</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {shown.map((g) => (
              <tr key={g.itemId} className={g.cancelled ? 'is-cancelled' : ''}>
                <td>
                  <input type="checkbox" aria-label={`Cocher ${nameOf(g)}`} disabled={g.cancelled} checked={picked.has(g.itemId)} onChange={() => onToggle(g.itemId)} />
                </td>
                <WhoCell guest={g} />
                <td>
                  <div className="special-states" role="group" aria-label={`Justificatif de ${nameOf(g)}`}>
                    {PROOF_STATES.map((s) => (
                      <button
                        key={s}
                        type="button"
                        className={`btn is-small special-state is-${s}${g.proofState === s ? ' is-on' : ''}`}
                        aria-pressed={g.proofState === s}
                        onClick={() => void onChange(g.itemId, { proofState: s })}
                      >
                        {PROOF_LABEL[s]}
                      </button>
                    ))}
                  </div>
                </td>
                <td>
                  <NoteField guest={g} onChange={onChange} />
                </td>
                <td>
                  <MailsCell mails={mailsOf(g.itemId)} />
                </td>
                <td>
                  {g.manualProof && (
                    <button className="btn is-icon is-danger" title={`Retirer ${nameOf(g)} de cette liste`} aria-label={`Retirer ${nameOf(g)}`} onClick={() => onRemove(g)}>
                      ✕
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function CategoryChips({ guest, categories, onChange }: { guest: SpecialGuest; categories: NeedCategory[]; onChange: SectionProps['onChange'] }) {
  return (
    <div className="special-cats" role="group" aria-label={`Besoin de ${nameOf(guest)}`}>
      {categories.map((c) => {
        const on = guest.accessCategories.includes(c.key);
        return (
          <button
            key={c.key}
            type="button"
            className={`btn is-small special-cat${on ? ' is-on' : ''}`}
            aria-pressed={on}
            onClick={() =>
              void onChange(guest.itemId, {
                accessCategories: on ? guest.accessCategories.filter((k) => k !== c.key) : [...guest.accessCategories, c.key],
              })
            }
          >
            {c.label}
          </button>
        );
      })}
    </div>
  );
}

function AccessSection({ data, picked, onToggle, onPickAll, onChange, onRemove, mailsOf }: SectionProps) {
  const all = data.guests.filter((g) => g.access);
  const unread = all.filter((g) => !g.accessIgnored && g.accessCategories.length === 0).sort(byName);
  const read = all.filter((g) => !g.accessIgnored && g.accessCategories.length > 0).sort(byName);
  const aside = all.filter((g) => g.accessIgnored).sort(byName);
  const rows = [...unread, ...read];
  const known = new Set(data.setting.categories.map((c) => c.key));
  const counts = data.setting.categories
    .map((c) => ({ label: c.label, n: read.filter((g) => !g.cancelled && g.accessCategories.includes(c.key)).length }))
    .filter((c) => c.n > 0);
  return (
    <section className="card">
      <div className="guests-head">
        <h2>
          Accessibilité <span className="people-meta">({rows.length})</span>
        </h2>
        {unread.length > 0 && <span className="chip is-warn">{unread.length} réponse(s) à lire</span>}
      </div>
      <p className="panel-sub">
        Les personnes qui ont décrit un besoin lié à un handicap. Lisez la réponse et choisissez le ou les besoins, ou « Pas
        de besoin » pour l'écarter. {counts.length > 0 && counts.map((c) => `${c.label} : ${c.n}`).join(' · ')}
      </p>
      {data.setting.questions.length === 0 && all.length === 0 ? (
        <p className="panel-sub">Aucune question du formulaire HelloAsso n'est lue pour l'instant : cochez-la dans les réglages, plus bas.</p>
      ) : rows.length === 0 ? (
        <p className="panel-sub">Personne pour l'instant.</p>
      ) : (
        <table className="guests-list special-list">
          <thead>
            <tr>
              <th>
                <PickAll ids={rows.filter((g) => !g.cancelled).map((g) => g.itemId)} picked={picked} onPickAll={onPickAll} />
              </th>
              <th>Personne</th>
              <th>Sa réponse</th>
              <th>Besoin</th>
              <th>Note</th>
              <th>Mails</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((g) => (
              <tr key={g.itemId} className={`${g.cancelled ? 'is-cancelled' : ''}${g.accessCategories.length === 0 ? ' is-unread' : ''}`}>
                <td>
                  <input type="checkbox" aria-label={`Cocher ${nameOf(g)}`} disabled={g.cancelled} checked={picked.has(g.itemId)} onChange={() => onToggle(g.itemId)} />
                </td>
                <WhoCell guest={g} />
                <td className="special-answer">{g.accessAnswer || <span className="people-meta">ajout à la main</span>}</td>
                <td>
                  <CategoryChips guest={g} categories={data.setting.categories} onChange={onChange} />
                  {g.accessCategories.filter((k) => !known.has(k)).length > 0 && <span className="people-meta">+ un besoin retiré des réglages</span>}
                </td>
                <td>
                  <NoteField guest={g} onChange={onChange} />
                </td>
                <td>
                  <MailsCell mails={mailsOf(g.itemId)} />
                </td>
                <td className="special-actions">
                  {g.manualAccess ? (
                    <button className="btn is-icon is-danger" title={`Retirer ${nameOf(g)} de cette liste`} aria-label={`Retirer ${nameOf(g)}`} onClick={() => onRemove(g)}>
                      ✕
                    </button>
                  ) : (
                    <button className="btn is-small" title="Sa réponse ne demande rien : l'écarter de la liste" onClick={() => void onChange(g.itemId, { accessIgnored: true })}>
                      Pas de besoin
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {aside.length > 0 && (
        <details className="special-aside">
          <summary>Réponses écartées ({aside.length})</summary>
          <ul>
            {aside.map((g) => (
              <li key={g.itemId}>
                <strong>{nameOf(g)}</strong> : « {g.accessAnswer} »{' '}
                <button type="button" className="btn is-link" onClick={() => void onChange(g.itemId, { accessIgnored: false })}>
                  Remettre
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function AddByHand({ data, onAdd }: { data: SpecialData; onAdd(found: Found, list: 'proof' | 'access'): Promise<void> }) {
  const { id: eventId } = usePlan();
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<Found[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const search = async (): Promise<void> => {
    if (eventId === null || query.trim().length < 2) return;
    setBusy(true);
    setProblem(null);
    try {
      setFound(await searchHelloAsso(eventId, query));
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const on = (itemId: string): SpecialGuest | undefined => data.guests.find((g) => g.itemId === itemId);
  return (
    <section className="card">
      <h2>Ajouter quelqu'un de HelloAsso</h2>
      <p className="panel-sub">
        Pour une personne venue par un autre tarif, ou qui a signalé son besoin autrement. La recherche lit les billets sur
        HelloAsso ; seule la personne ajoutée est gardée.
      </p>
      <span className="setup-confirm">
        <input
          className="select"
          placeholder="Nom, prénom ou adresse"
          aria-label="Chercher une personne sur HelloAsso"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void search()}
        />
        <button className="btn" disabled={busy || query.trim().length < 2 || (!data.connected && specialAvailable)} onClick={() => void search()}>
          {busy ? 'Recherche…' : 'Chercher'}
        </button>
      </span>
      {problem && <p className="issue">{problem}</p>}
      {found && found.length === 0 && <p className="panel-sub">Aucun billet à ce nom.</p>}
      {found && found.length > 0 && (
        <ul className="special-found">
          {found.map((f) => {
            const already = on(f.itemId);
            return (
              <li key={f.itemId}>
                <span>
                  <strong>{nameOf(f)}</strong> <span className="people-meta">{[f.email, f.tariff].filter(Boolean).join(' · ')}</span>
                </span>
                <button className="btn is-small" disabled={already?.proof} onClick={() => void onAdd(f, 'proof')}>
                  {already?.proof ? 'Déjà en Tarifs à justifier' : 'Tarifs à justifier'}
                </button>
                <button className="btn is-small" disabled={already?.access} onClick={() => void onAdd(f, 'access')}>
                  {already?.access ? 'Déjà en Accessibilité' : 'Accessibilité'}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function SettingsCard({ data, onChange }: { data: SpecialData; onChange(next: SpecialSetting): void }) {
  const { plan } = useLoadedPlan();
  const s = data.setting;
  const [newCat, setNewCat] = useState('');
  const [days, setDays] = useState(String(s.retentionDays));
  useEffect(() => setDays(String(s.retentionDays)), [s.retentionDays]);
  const flip = (list: string[], value: string): string[] => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);
  const tariffs = useMemo(() => [...new Set([...data.tariffs, ...s.proofTariffs])].sort((a, b) => a.localeCompare(b, 'fr')), [data.tariffs, s.proofTariffs]);
  const questions = useMemo(() => [...new Set([...s.questionsSeen, ...s.questions])], [s.questionsSeen, s.questions]);
  const addCategory = (): void => {
    const label = newCat.trim();
    if (label === '') return;
    let key = slugOf(label);
    while (s.categories.some((c) => c.key === key)) key = `${key}-2`;
    onChange({ ...s, categories: [...s.categories, { key, label }] });
    setNewCat('');
  };
  return (
    <details className="card special-settings">
      <summary>
        <h2>Réglages de l'accueil spécifique</h2>
      </summary>

      <h3>Tarifs vendus contre un justificatif</h3>
      {tariffs.length === 0 ? (
        <p className="panel-sub">Aucun tarif connu : lisez d'abord les ventes de HelloAsso (Suivi, Ventes).</p>
      ) : (
        <div className="special-checks">
          {tariffs.map((t) => (
            <label key={t}>
              <input type="checkbox" checked={s.proofTariffs.includes(t)} onChange={() => onChange({ ...s, proofTariffs: flip(s.proofTariffs, t) })} /> {t}
            </label>
          ))}
        </div>
      )}

      <h3>Questions du formulaire qui disent un besoin</h3>
      <p className="panel-sub">Les questions que HelloAsso a montrées à la dernière lecture. Une réponse vide, « non » ou « rien » ne met personne sur la liste.</p>
      {questions.length === 0 ? (
        <p className="panel-sub">Aucune question lue pour l'instant : lancez « Mettre à jour depuis HelloAsso ».</p>
      ) : (
        <div className="special-checks">
          {questions.map((q) => (
            <label key={q}>
              <input type="checkbox" checked={s.questions.includes(q)} onChange={() => onChange({ ...s, questions: flip(s.questions, q) })} /> {q}
            </label>
          ))}
        </div>
      )}
      <p className="people-meta">Un changement de tarif ou de question compte à la prochaine lecture de HelloAsso.</p>

      <h3>Besoins</h3>
      <ul className="special-cat-list">
        {s.categories.map((c) => (
          <li key={c.key}>
            <input
              className="select"
              aria-label="Nom du besoin"
              value={c.label}
              onChange={(e) => onChange({ ...s, categories: s.categories.map((x) => (x.key === c.key ? { ...x, label: e.target.value } : x)) })}
            />
            <button
              className="btn is-icon is-danger"
              title={`Retirer ${c.label}`}
              aria-label={`Retirer ${c.label}`}
              onClick={() => onChange({ ...s, categories: s.categories.filter((x) => x.key !== c.key) })}
            >
              ✕
            </button>
          </li>
        ))}
      </ul>
      <span className="setup-confirm">
        <input className="select" placeholder="Nouveau besoin" value={newCat} onChange={(e) => setNewCat(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addCategory()} />
        <button className="btn" disabled={newCat.trim() === ''} onClick={addCategory}>
          Ajouter
        </button>
      </span>

      <h3>Qui voit la liste</h3>
      <p className="panel-sub">
        Les Responsables des pôles cochés (et de leurs sous-pôles) voient les deux listes sur leur page personnelle : nom,
        adresse, tarif, justificatif, besoin, réponse et note. Sans rien pouvoir changer.
      </p>
      <div className="special-checks">
        {plan.poles.map((p) => (
          <label key={p.key}>
            <input type="checkbox" checked={s.poles.includes(p.key)} onChange={() => onChange({ ...s, poles: flip(s.poles, p.key) })} /> {p.path}
          </label>
        ))}
      </div>

      <h3>Conservation</h3>
      <span className="setup-confirm">
        <label>
          Effacer ces données{' '}
          <input
            className="select special-days"
            type="number"
            min={1}
            max={730}
            value={days}
            onChange={(e) => setDays(e.target.value)}
            onBlur={() => {
              const n = Math.round(Number(days));
              if (Number.isFinite(n) && n >= 1 && n <= 730 && n !== s.retentionDays) onChange({ ...s, retentionDays: n });
              else setDays(String(s.retentionDays));
            }}
          />{' '}
          jours après la fin de l'événement
        </label>
      </span>
    </details>
  );
}

function WriteDialog({ eventId, guests, onClose }: { eventId: string; guests: SpecialGuest[]; onClose(): void }) {
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('Bonjour {prenom},\n\n');
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<PublicMail[] | null>(null);
  const reachable = guests.filter((g) => ADDRESS.test(g.email));
  const unreachable = guests.filter((g) => !ADDRESS.test(g.email));
  const first = reachable[0];
  const ready = subject.trim() !== '' && body.trim() !== '' && reachable.length > 0;

  const send = async (): Promise<void> => {
    setSending(true);
    const out: PublicMail[] = [];
    for (const g of reachable) {
      out.push(await sendPublicMail(eventId, g, subject, body));
      setDone([...out]);
    }
    setSending(false);
  };

  const failed = (done ?? []).filter((m) => m.outcome === 'echec');
  return (
    <div className="dialog-backdrop" onClick={sending ? undefined : onClose}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label="Écrire aux personnes cochées" onClick={(e) => e.stopPropagation()}>
        <h2 className="dialog-title">
          Écrire à {reachable.length} personne{reachable.length > 1 ? 's' : ''}
        </h2>
        <div className="dialog-body free-mail">
          <div className="dialog-mail-edit">
            <p className="registration-mail-head">À {reachable.map(nameOf).join(', ') || 'personne'}</p>
            {unreachable.length > 0 && <p className="people-meta is-bad">Pas d’adresse valable, pas de mail pour : {unreachable.map(nameOf).join(', ')}.</p>}
            <input
              className="select"
              aria-label="Objet du message"
              placeholder="Objet"
              maxLength={200}
              value={subject}
              disabled={done !== null}
              onChange={(e) => setSubject(e.target.value.replace(/[\r\n]/g, ' '))}
            />
            <textarea className="select" aria-label="Texte du message" value={body} disabled={done !== null} onChange={(e) => setBody(e.target.value)} />
            <p className="people-meta">
              Champs utilisables :{' '}
              {PUBLIC_PLACEHOLDERS.map((p) => (
                <button key={p.token} type="button" className="btn is-small" title={p.label} disabled={done !== null} onClick={() => setBody((t) => `${t}${p.token}`)}>
                  {p.token}
                </button>
              ))}
            </p>
          </div>
          {first && (
            <div className="dialog-preview">
              <p className="registration-mail-head">
                Pour {nameOf(first)} · Objet : <strong>{fillPublicMail(subject, first)}</strong>
              </p>
              <pre className="registration-mail-body">{fillPublicMail(body, first)}</pre>
            </div>
          )}
        </div>
        {done && (
          <p className={failed.length > 0 ? 'alert is-bad' : 'perso-ok'}>
            {done.length - failed.length} envoyé(s) sur {reachable.length}
            {failed.length > 0 && ` · échec pour ${failed.map((m) => nameOf(reachable.find((g) => g.itemId === m.itemId)!)).join(', ')} : ${failed[0]!.error}`}
          </p>
        )}
        <div className="registration-actions dialog-actions">
          {done === null && (
            <button type="button" className="btn is-primary" disabled={!ready || sending} onClick={() => void send()}>
              Envoyer
            </button>
          )}
          <button type="button" className="btn" disabled={sending} onClick={onClose}>
            {done ? 'Fermer' : 'Annuler'}
          </button>
        </div>
      </div>
    </div>
  );
}
