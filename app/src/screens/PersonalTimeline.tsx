/**
 * « Vue Planning » of the personal page, 2026-10-26: the person's day as a vertical agenda.
 *
 * VERTICAL, NOT A FORCED LANDSCAPE. A browser cannot lock a phone's orientation (Safari on the
 * iPhone not at all), and a horizontal strip of eighteen hours is unreadable held upright. So
 * the hours run down the screen and the thumb scrolls them; turned sideways, the same columns
 * simply widen, and a line suggests it without insisting.
 *
 * A RESPONSABLE GETS A FOURTH, « En charge », since 2026-11-02: the créneaux of the poles they run
 * in their window, each with who is in it (a tap lists them, a name calls them), and their own
 * window as a block among their créneaux.
 *
 * THREE COLUMNS beside the hours: the person's own créneaux (a tap shows who works with them and
 * the responsable), the acts and when they play, and the general repères of the régie. The
 * montage and the démontage are chips above, shown only to somebody who has something there.
 *
 * HORIZONTAL ON A COMPUTER, since 2026-11-17: « mettre le planning en vertical uniquement quand
 * la vue est sous portable, et en horizontal sur PC, selon la taille de la fenêtre ». The same
 * columns become rows, the hours run across and fill the window (never under MIN_PX_PER_HOUR,
 * scrolling sideways beyond). The switch is `useIsPhone`, the window's width: a narrow window on
 * a computer gets the agenda, and so does a phone turned sideways.
 */

import { useEffect, useMemo, useRef, useState } from 'react';

import { useIsPhone } from '../components/useIsPhone.ts';
import { InfoChip, usePersonalConduite } from '../conduite/personalConduite.tsx';
import type { ConduiteIndexEntry } from '../persistence/types.ts';
import { conduitesOfMission } from './personalPage.ts';

import type { VolunteerSchedule } from '../persistence/types.ts';
import { PersonChip, duration, hoursBetween, matesOf, when, type Person } from './PersonalPage.tsx';
import { leadShifts, momentsOf, ms, spanOf, type Moment } from './personalPage.ts';
import type { LeadMate } from '../persistence/types.ts';

const PX_PER_HOUR = 64;
const HOUR = 3600_000;

const MOMENT_LABEL: Record<Moment, string> = { montage: 'Montage', exploit: 'Événement', demontage: 'Démontage' };

interface Item {
  key: string;
  from: number;
  to: number;
  label: string;
  sub?: string;
  /** For the person's own blocks: what a tap opens. */
  open?: () => void;
  instant?: boolean;
  /** The conduites of this mission (2026-11-17): a « 📝 Info » beside it. */
  info?: ConduiteIndexEntry[];
}

/** Side by side when two items overlap: the lane of each, and how many lanes the column needs. */
function lanes(items: readonly Item[]): { lane: Map<string, number>; count: number } {
  const lane = new Map<string, number>();
  const ends: number[] = [];
  for (const item of [...items].sort((a, b) => a.from - b.from)) {
    const end = item.instant ? item.from + 0.4 * HOUR : item.to;
    let i = ends.findIndex((e) => e <= item.from);
    if (i < 0) i = ends.push(end) - 1;
    else ends[i] = end;
    lane.set(item.key, i);
  }
  return { lane, count: Math.max(1, ends.length) };
}

function clockOf(at: number): string {
  return new Date(at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}

export function PersonalTimeline({
  schedule,
  photoUrls,
  onBack,
  onPerson,
  now,
}: {
  schedule: VolunteerSchedule;
  photoUrls: Record<string, string>;
  onBack(): void;
  onPerson(person: Person): void;
  now?: number;
}) {
  const moments = momentsOf(schedule);
  const [moment, setMoment] = useState<Moment>(() => {
    // Open on the moment of the next thing to do, the event itself otherwise.
    const at = now ?? Date.now();
    const next = [...schedule.creneaux.map((c) => ({ m: 'exploit' as Moment, fin: c.fin })), ...schedule.phases.map((p) => ({ m: p.phase as Moment, fin: p.fin }))]
      .filter((x) => ms(x.fin) > at)
      .sort((a, b) => ms(a.fin) - ms(b.fin))[0];
    return next?.m ?? 'exploit';
  });
  const [detail, setDetail] = useState<number | null>(null);
  const [leadOpen, setLeadOpen] = useState<{ pole: string; debut: string; fin: string; people: LeadMate[] } | null>(null);
  const [portrait, setPortrait] = useState(false);
  const [clock, setClock] = useState(() => now ?? Date.now());
  const conduite = usePersonalConduite();

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(orientation: portrait) and (max-width: 600px)');
    const update = (): void => setPortrait(query.matches);
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);
  useEffect(() => {
    if (now !== undefined) return;
    const timer = window.setInterval(() => setClock(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, [now]);

  const span = spanOf(schedule, moment);

  const { mine, artists, general, lead } = useMemo(() => {
    const mine: Item[] =
      moment === 'exploit'
        ? [
            ...schedule.creneaux.map((c, i): Item => ({
              key: `c${i}`,
              from: ms(c.debut),
              to: ms(c.fin),
              label: c.libelle || c.pole,
              sub: c.libelle ? c.pole : undefined,
              open: () => setDetail(i),
              info: conduite ? conduitesOfMission(conduite.entries, { moment: 'exploit', debut: c.debut, fin: c.fin, label: '', index: i }, schedule) : undefined,
            })),
            // The exploit's événements, since 2026-10-29: on the same line as the créneaux.
            ...(schedule.evenements ?? []).map((e, i): Item => ({ key: `e${i}`, from: ms(e.debut), to: ms(e.fin), label: e.label, sub: 'Événement' })),
          ]
        : schedule.phases
            .map((p, i) => ({ p, i }))
            .filter(({ p }) => p.phase === moment)
            .map(({ p, i }) => ({
              key: `p${i}`,
              from: ms(p.debut),
              to: ms(p.fin),
              label: p.evenement !== '' ? p.evenement : p.pole,
              sub: p.evenement !== '' ? p.pole : undefined,
              info: conduite ? conduitesOfMission(conduite.entries, { moment, debut: p.debut, fin: p.fin, label: '', index: i }, schedule) : undefined,
            }));
    const presence = moment === 'exploit' ? null : (schedule.presence?.[moment] ?? null);
    if (presence) {
      const at = ms(presence);
      mine.push({ key: 'presence', from: at, to: at, label: moment === 'montage' ? 'Arrivée' : 'Départ', instant: true });
    }
    const roles = moment === 'exploit' ? (schedule.responsabilites ?? []) : [];
    for (const [i, r] of roles.entries()) {
      // The window held, among the person's own blocks; the whole event when it has no hours.
      const from = r.debut ? ms(r.debut) : schedule.pratique ? ms(schedule.pratique.debut) : NaN;
      const to = r.fin ? ms(r.fin) : schedule.pratique ? ms(schedule.pratique.fin) : NaN;
      if (Number.isFinite(from) && Number.isFinite(to)) mine.push({ key: `r${i}`, from, to, label: 'Responsable', sub: r.pole });
    }
    const lead: Item[] = leadShifts(roles.flatMap((r) => r.equipe ?? [])).map((shift, i) => ({
      key: `l${i}`,
      from: ms(shift.debut),
      to: ms(shift.fin),
      // The sous-pôle alone: the column is narrow, and the pole is the Responsable's own.
      label: shift.pole.split(' / ').pop() ?? shift.pole,
      sub: shift.people.map((p) => p.nom).join(', '),
      open: () => setLeadOpen(shift),
    }));
    const artists: Item[] =
      moment === 'exploit' ? (schedule.artistes ?? []).map((a, i) => ({ key: `a${i}`, from: ms(a.debut), to: ms(a.fin), label: a.nom })) : [];
    const general: Item[] = (schedule.reperes ?? [])
      // Only what falls inside the drawn stretch: see spanOf.
      .filter((r) => r.moment === moment && (!span || (ms(r.debut) < span.to && ms(r.fin ?? r.debut) >= span.from)))
      .map((r, i) => ({ key: `r${i}`, from: ms(r.debut), to: r.fin ? ms(r.fin) : ms(r.debut), label: r.label, instant: r.fin === null }));
    return { mine, artists, general, lead };
  }, [schedule, moment, span?.from, span?.to, conduite]);

  const opened = detail === null ? null : schedule.creneaux[detail];
  const phone = useIsPhone();

  return (
    <div className={`benevole perso-timeline${phone ? '' : ' is-wide'}`}>
      <header className="perso-timeline-head">
        <button type="button" className="btn" onClick={onBack}>
          ← Retour
        </button>
        <strong>Mon planning</strong>
      </header>

      {moments.length > 1 && (
        <nav className="perso-tabs is-moments" aria-label="Moment">
          {moments.map((m) => (
            <button key={m} type="button" className={`perso-tab${m === moment ? ' is-on' : ''}`} aria-pressed={m === moment} onClick={() => setMoment(m)}>
              {MOMENT_LABEL[m]}
            </button>
          ))}
        </nav>
      )}

      {portrait && phone && <p className="benevole-note perso-rotate">Astuce : tourne ton téléphone pour voir le planning plus large.</p>}

      {!span ? (
        <p className="benevole-note">Rien à afficher pour ce moment.</p>
      ) : (
        phone ? (
          <Agenda span={span} mine={mine} lead={lead} artists={artists} general={general} now={clock} />
        ) : (
          <Band span={span} mine={mine} lead={lead} artists={artists} general={general} now={clock} />
        )
      )}

      <p className="perso-legend">
        <span className="perso-key is-mine" /> Mes créneaux
        {lead.length > 0 && (
          <>
            <span className="perso-key is-lead" /> En charge
          </>
        )}
        {artists.length > 0 && (
          <>
            <span className="perso-key is-artist" /> Artistes
          </>
        )}
        {general.length > 0 && (
          <>
            <span className="perso-key is-general" /> Général
          </>
        )}
      </p>

      {leadOpen && (
        <div className="dialog-backdrop perso-sheet-backdrop" onClick={() => setLeadOpen(null)}>
          <div className="dialog is-small perso-sheet" role="dialog" aria-modal="true" aria-label={leadOpen.pole} onClick={(e) => e.stopPropagation()}>
            <h2 className="dialog-title">{leadOpen.pole}</h2>
            <p>
              <span className="benevole-day">{when(leadOpen.debut).day}</span>, {when(leadOpen.debut).clock} à {when(leadOpen.fin).clock}
            </p>
            <div className="perso-chips">
              {leadOpen.people.map((mate, i) => (
                <PersonChip
                  key={`${mate.nom}-${i}`}
                  person={{ nom: mate.nom, photo: mate.photo || undefined, telephone: mate.telephone, staff: mate.staff }}
                  url={mate.photo ? photoUrls[mate.photo] : undefined}
                  onPerson={onPerson}
                />
              ))}
            </div>
            <span className="setup-confirm">
              <button type="button" className="btn" onClick={() => setLeadOpen(null)}>
                Fermer
              </button>
            </span>
          </div>
        </div>
      )}

      {opened && (
        <div className="dialog-backdrop perso-sheet-backdrop" onClick={() => setDetail(null)}>
          <div className="dialog is-small perso-sheet" role="dialog" aria-modal="true" aria-label={opened.pole} onClick={(e) => e.stopPropagation()}>
            <h2 className="dialog-title">{opened.pole}</h2>
            <p>
              <span className="benevole-day">{when(opened.debut).day}</span>, {when(opened.debut).clock} à {when(opened.fin).clock} (
              {duration(hoursBetween(opened.debut, opened.fin))})
            </p>
            {opened.responsables.length > 0 && (
              <div className="perso-chips">
                <span className="perso-label">Responsable{opened.responsables.length > 1 ? 's' : ''}</span>
                {opened.responsables.map((chef) => (
                  <PersonChip
                    key={chef.nom}
                    person={{ nom: chef.nom, photo: chef.photo, telephone: chef.telephone, responsable: true }}
                    url={chef.photo ? photoUrls[chef.photo] : undefined}
                    onPerson={onPerson}
                  />
                ))}
              </div>
            )}
            {matesOf(opened.equipe, opened.avec).length > 0 ? (
              <div className="perso-chips">
                <span className="perso-label">Avec</span>
                {matesOf(opened.equipe, opened.avec).map((mate, i) => (
                  <PersonChip key={`${mate.nom}-${i}`} person={mate} url={mate.photo ? photoUrls[mate.photo] : undefined} onPerson={onPerson} />
                ))}
              </div>
            ) : (
              <p className="benevole-sub">Personne d'autre sur ce créneau pour l'instant.</p>
            )}
            <span className="setup-confirm">
              <button type="button" className="btn" onClick={() => setDetail(null)}>
                Fermer
              </button>
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

/** The rows of the horizontal timeline, each named on the left. */
const ROW_LABEL: Record<string, string> = { mine: 'Mes créneaux', lead: 'En charge', artist: 'Artistes', general: 'Général' };
const LABEL_W = 110;
const LANE_H = 54;
const MIN_PX_PER_HOUR = 56;

/** The computer's timeline, 2026-11-17: the agenda's columns as rows, the hours across. */
function Band({
  span,
  mine,
  lead = [],
  artists,
  general,
  now,
}: {
  span: { from: number; to: number };
  mine: readonly Item[];
  lead?: readonly Item[];
  artists: readonly Item[];
  general: readonly Item[];
  now: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setRoom(el.clientWidth));
    observer.observe(el);
    setRoom(el.clientWidth);
    return () => observer.disconnect();
  }, []);

  const hours = Math.max(1, Math.round((span.to - span.from) / HOUR));
  const px = Math.max(MIN_PX_PER_HOUR, room > 0 ? (room - LABEL_W - 8) / hours : PX_PER_HOUR);
  const x = (at: number): number => ((at - span.from) / HOUR) * px;
  const width = hours * px;
  const rows = [
    { id: 'mine', items: mine },
    ...(lead.length > 0 ? [{ id: 'lead', items: lead }] : []),
    ...(artists.length > 0 ? [{ id: 'artist', items: artists }] : []),
    ...(general.length > 0 ? [{ id: 'general', items: general }] : []),
  ];
  const ticks = Array.from({ length: hours + 1 }, (_, i) => {
    const at = span.from + i * HOUR;
    const date = new Date(at);
    const dayStart = i === 0 || date.getHours() === 0;
    return {
      at,
      left: i * px,
      clock: `${String(date.getHours()).padStart(2, '0')}h`,
      day: dayStart ? date.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric' }) : '',
    };
  });

  return (
    <div ref={box} className="perso-band-scroll">
      <div className="perso-band" style={{ width: LABEL_W + width, ['--hour' as string]: `${px}px`, ['--label-w' as string]: `${LABEL_W}px` }}>
        <div className="perso-band-ruler" style={{ marginLeft: LABEL_W, width }}>
          {ticks.map((t) => (
            <span key={t.at} className="perso-band-tick" style={{ left: t.left }}>
              {t.day !== '' && <span className="perso-hour-day">{t.day}</span>}
              {t.clock}
            </span>
          ))}
        </div>
        {rows.map((row) => {
          const { lane, count } = lanes(row.items);
          return (
            <div key={row.id} className={`perso-band-row is-${row.id}`}>
              <span className="perso-band-label">{ROW_LABEL[row.id]}</span>
              <div className="perso-band-track" style={{ width, height: count * LANE_H }}>
                {row.items.map((item) => {
                  const left = x(item.from);
                  const style = {
                    left,
                    top: (lane.get(item.key) ?? 0) * LANE_H + 2,
                    height: LANE_H - 4,
                    ...(item.instant ? {} : { width: Math.max(22, x(item.to) - left - 2) }),
                  };
                  const body = (
                    <>
                      <span className="perso-item-time">
                        {item.instant ? clockOf(item.from) : `${clockOf(item.from)} à ${clockOf(item.to)}`}
                      </span>
                      <span className="perso-item-label">{item.label}</span>
                      {item.sub && <span className="perso-item-sub">{item.sub}</span>}
                    </>
                  );
                  const chip = item.info && item.info.length > 0 && (
                    <InfoChip
                      key={`${item.key}-info`}
                      entries={item.info}
                      title={item.label}
                      className="is-floating"
                      style={{ top: style.top + 3, left: left + (style.width ?? 0) - 4 }}
                    />
                  );
                  return [
                    item.open ? (
                      <button key={item.key} type="button" className={`perso-item is-${row.id}`} style={style} title={item.label} onClick={item.open}>
                        {body}
                      </button>
                    ) : (
                      <div key={item.key} className={`perso-item is-${row.id}${item.instant ? ' is-instant' : ''}`} style={style} title={item.label}>
                        {body}
                      </div>
                    ),
                    chip,
                  ];
                })}
              </div>
            </div>
          );
        })}
        {now >= span.from && now <= span.to && <div className="perso-band-now" style={{ left: LABEL_W + x(now) }} aria-label="Maintenant" />}
      </div>
    </div>
  );
}

function Agenda({
  span,
  mine,
  lead = [],
  artists,
  general,
  now,
}: {
  span: { from: number; to: number };
  mine: readonly Item[];
  lead?: readonly Item[];
  artists: readonly Item[];
  general: readonly Item[];
  now: number;
}) {
  const hours = Math.round((span.to - span.from) / HOUR);
  const height = hours * PX_PER_HOUR;
  const y = (at: number): number => ((at - span.from) / HOUR) * PX_PER_HOUR;
  const columns = [
    { id: 'mine', items: mine },
    ...(lead.length > 0 ? [{ id: 'lead', items: lead }] : []),
    ...(artists.length > 0 ? [{ id: 'artist', items: artists }] : []),
    ...(general.length > 0 ? [{ id: 'general', items: general }] : []),
  ];
  const template = ['44px', 'minmax(0, 1.6fr)', ...columns.slice(1).map((c) => (c.id === 'lead' ? 'minmax(80px, 1.4fr)' : 'minmax(64px, 1fr)'))].join(' ');

  const labels = Array.from({ length: hours + 1 }, (_, i) => {
    const at = span.from + i * HOUR;
    const date = new Date(at);
    const dayStart = i === 0 || date.getHours() === 0;
    return { at, top: i * PX_PER_HOUR, clock: `${String(date.getHours()).padStart(2, '0')}h`, day: dayStart ? date.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric' }) : '' };
  });

  return (
    <div className="perso-agenda" style={{ gridTemplateColumns: template, height, ['--hour' as string]: `${PX_PER_HOUR}px` }}>
      <div className="perso-gutter">
        {labels.map((l) => (
          <span key={l.at} className="perso-hour" style={{ top: l.top }}>
            {l.day !== '' && <span className="perso-hour-day">{l.day}</span>}
            {l.clock}
          </span>
        ))}
      </div>
      {columns.map((column) => {
        const { lane, count } = lanes(column.items);
        return (
          <div key={column.id} className={`perso-col is-${column.id}`}>
            {column.items.map((item) => {
              const top = y(item.from);
              const tall = item.instant ? 22 : Math.max(22, y(item.to) - top);
              const index = lane.get(item.key) ?? 0;
              const style = { top, height: tall, left: `${(index / count) * 100}%`, width: `${100 / count}%` };
              const body = (
                <>
                  <span className="perso-item-time">
                    {item.instant ? clockOf(item.from) : `${clockOf(item.from)} à ${clockOf(item.to)}`}
                  </span>
                  <span className="perso-item-label">{item.label}</span>
                  {item.sub && <span className="perso-item-sub">{item.sub}</span>}
                </>
              );
              const chip = item.info && item.info.length > 0 && (
                <InfoChip
                  key={`${item.key}-info`}
                  entries={item.info}
                  title={item.label}
                  className="is-floating"
                  style={{ top: top + 3, left: `calc(${((index + 1) / count) * 100}% - 4px)` }}
                />
              );
              return [
                item.open ? (
                  <button key={item.key} type="button" className={`perso-item is-${column.id}`} style={style} onClick={item.open}>
                    {body}
                  </button>
                ) : (
                  <div key={item.key} className={`perso-item is-${column.id}${item.instant ? ' is-instant' : ''}`} style={style}>
                    {body}
                  </div>
                ),
                chip,
              ];
            })}
          </div>
        );
      })}
      {now >= span.from && now <= span.to && <div className="perso-now" style={{ top: y(now) }} aria-label="Maintenant" />}
    </div>
  );
}
