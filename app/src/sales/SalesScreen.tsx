/**
 * Suivi > Ventes, 2026-11-17: the event's HelloAsso sales over time, against the past editions.
 *
 * Top to bottom: the curves (what the régie comes for), then the HelloAsso link, the past editions
 * imported from a CSV, and the curves' own settings with the names sold still to sort. Nothing here
 * is in the plan, nothing here names a person. See `salesStore.ts` and tools/src/sales.ts.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';

import { CURRENT_EDITION, dayStanding, parseSalesCsv, SALE_TINTS, salesCharts, totalOn, TOTAL_CURVE, unsortedNames, type CurveChart, type SaleCurve, type SaleRow } from '../engine.ts';
import { usePlan, useLoadedPlan } from '../store/store.tsx';
import { OriginsCard } from './OriginsCard.tsx';
import { SalesChart, type SalesAxis } from './SalesChart.tsx';
import {
  connectHelloAsso,
  deleteEdition,
  disconnectHelloAsso,
  helloAssoAvailable,
  importEdition,
  listHelloAssoForms,
  loadSales,
  saveCurves,
  setEditionDate,
  setLinkedForms,
  setMapping,
  setWeight,
  syncHelloAsso,
  type FormRef,
  type SalesData,
} from './salesStore.ts';

/** The periods shown; `null` is « Tout »: from the first sale of any edition on any curve. */
const RANGES: Array<{ label: string; from: number | null }> = [
  { label: 'Tout', from: null },
  { label: '6 mois', from: -180 },
  { label: '4 mois', from: -120 },
  { label: '2 mois', from: -60 },
  { label: '1 mois', from: -30 },
];
const AUTO_SYNC_MS = 3600_000;
const AXIS_KEY = 'aya-ventes-axe';

/** The axis the viewer last picked, in this browser only. */
function readAxis(): SalesAxis {
  try {
    return localStorage.getItem(AXIS_KEY) === 'dates' ? 'dates' : 'jn';
  } catch {
    return 'jn';
  }
}

/** A date input's value, in Paris, for an ISO moment. */
const parisDate = (iso: string): string => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date(iso));

const euros = (cents: number): string => (cents / 100).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const when = (iso: string | null | undefined): string =>
  iso ? new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'jamais';
const slug = (label: string): string =>
  label
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'courbe';

export function SalesScreen() {
  const { id: eventId } = usePlan();
  const { plan } = useLoadedPlan();
  const [data, setData] = useState<SalesData | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [range, setRange] = useState<number | null>(null);
  const [axis, setAxis] = useState<SalesAxis>(readAxis);
  const [enlarged, setEnlarged] = useState<string | null>(null);
  const pickAxis = (next: SalesAxis): void => {
    setAxis(next);
    try {
      localStorage.setItem(AXIS_KEY, next);
    } catch {
      // Only a convenience: the axis comes back in J-n next time.
    }
  };

  const reload = useCallback(async () => {
    if (eventId === null) return;
    try {
      setData(await loadSales(eventId));
      setProblem(null);
    } catch (error) {
      setProblem((error as Error).message);
    }
  }, [eventId]);

  useEffect(() => {
    void reload();
  }, [reload]);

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

  const sync = useCallback(
    () =>
      run(async () => {
        const done = await syncHelloAsso(eventId!);
        const origins = done.origines && 'reponses' in done.origines ? ` ${done.origines.reponses} code(s) postal(aux) compté(s) pour la carte.` : done.origines && 'erreur' in done.origines ? ` Carte : ${done.origines.erreur}` : '';
        return `${done.ventes} vente(s) lue(s) sur HelloAsso, ${done.annulees} annulée(s) mise(s) de côté.${origins}`;
      }),
    [eventId],
  );

  // Once on the way in: fresh when the last reading is more than an hour old.
  const [autoDone, setAutoDone] = useState(false);
  useEffect(() => {
    if (autoDone || !data || !data.status.connecte || data.forms.length === 0) return;
    setAutoDone(true);
    const last = data.status.synchro ? Date.parse(data.status.synchro) : 0;
    if (Date.now() - last > AUTO_SYNC_MS) void sync();
  }, [autoDone, data, sync]);

  const editions = useMemo(() => data?.editions ?? [], [data]);
  const slotOf = useMemo(() => {
    const ordered = [...editions].sort((a, b) => Date.parse(a.eventDate) - Date.parse(b.eventDate)).map((e) => e.edition);
    return (edition: string): number => (ordered.indexOf(edition) % 8) + 1;
  }, [editions]);
  const charts = useMemo(
    () => (data ? salesCharts(editions, data.items, data.curves, data.mapping, new Date().toISOString(), data.weights) : []),
    [data, editions],
  );

  if (eventId === null) return null;
  if (!data) {
    return (
      <div className="screen is-wide">
        <div className="screen-main">
          <div className="screen-body">{problem ? <p className="issue">{problem}</p> : <p className="panel-sub">Lecture des ventes…</p>}</div>
        </div>
      </div>
    );
  }

  const current = data.items.get(CURRENT_EDITION) ?? [];
  const counted = current.filter((r) => r.state === 'ok');
  const revenue = counted.filter((r) => r.kind !== 'don').reduce((sum, r) => sum + r.amountCents, 0);
  const gifts = counted.filter((r) => r.kind === 'don').reduce((sum, r) => sum + r.amountCents, 0);
  const allItems = [...data.items.values()].flat();
  const unsorted = unsortedNames(allItems, data.mapping);
  const pastEditions = data.editions.filter((e) => e.edition !== CURRENT_EDITION);
  const currentEdition = data.editions.find((e) => e.edition === CURRENT_EDITION);
  const today = currentEdition ? Math.round((Date.now() - Date.parse(currentEdition.eventDate)) / 86_400_000) : null;
  const j0 = currentEdition?.eventDate ?? plan.startISO;
  const tintOf = (key: string): string => data.curves.find((c) => c.key === key)?.color ?? '';
  const big = charts.find((c) => c.key === enlarged) ?? null;
  // « Tout »: back to the earliest first sale, to the week, a month at the least.
  const earliest = Math.min(0, ...charts.flatMap((c) => c.lines.map((l) => l.points[0]?.day ?? 0)));
  const from = range ?? Math.min(-30, Math.floor(earliest / 7) * 7);

  return (
    <div className="screen is-wide">
      <div className="screen-main">
        <div className="toolbar">
          <strong>Ventes</strong>
          <span className="toolbar-sep" />
          {data.status.connecte ? (
            <>
              <span className="toolbar-note">
                HelloAsso : {data.status.organisation}, lu {when(data.status.synchro)}
                {data.status.note ? ` (${data.status.note})` : ''}
              </span>
              <button className="btn" disabled={busy || data.forms.length === 0} onClick={() => void sync()}>
                {busy ? 'Lecture…' : 'Mettre à jour'}
              </button>
            </>
          ) : (
            <span className="toolbar-note">{helloAssoAvailable ? 'HelloAsso n’est pas encore relié (plus bas).' : 'HelloAsso ne se relie pas en démonstration.'}</span>
          )}
          <span className="toolbar-sep" />
          <div className="sales-ranges" role="group" aria-label="Période affichée">
            {RANGES.map((r) => (
              <button key={r.label} type="button" className={`btn is-small${range === r.from ? ' is-primary' : ''}`} aria-pressed={range === r.from} onClick={() => setRange(r.from)}>
                {r.label}
              </button>
            ))}
          </div>
          <div className="sales-ranges" role="group" aria-label="Axe des jours">
            <button type="button" className={`btn is-small${axis === 'jn' ? ' is-primary' : ''}`} aria-pressed={axis === 'jn'} onClick={() => pickAxis('jn')}>
              J-n
            </button>
            <button
              type="button"
              className={`btn is-small${axis === 'dates' ? ' is-primary' : ''}`}
              aria-pressed={axis === 'dates'}
              title="Les éditions passées sont posées sur le calendrier de cette édition"
              onClick={() => pickAxis('dates')}
            >
              Dates
            </button>
          </div>
        </div>

        <div className="screen-body sales">
          {problem && <p className="issue">{problem}</p>}
          {note && <p className="sales-note">{note}</p>}

          {currentEdition && (
            <div className="sales-tiles">
              <div className="sales-tile">
                <span className="sales-tile-label">Recette (hors dons)</span>
                <strong>{euros(revenue)}</strong>
              </div>
              <div className="sales-tile">
                <span className="sales-tile-label">Dons</span>
                <strong>{euros(gifts)}</strong>
              </div>
            </div>
          )}

          {currentEdition && today !== null && today <= 0 && charts.length > 0 && (
            <TodayCard charts={charts} today={today} current={current} edition={currentEdition.label} pastCount={pastEditions.length} />
          )}

          {data.curves.length === 0 ? (
            <section className="card">
              <h2>Aucune courbe</h2>
              <p className="panel-sub">Créez vos courbes plus bas (par exemple « Carton plein », « Soirée », « Tombola »), puis rangez-y les billets et options vendus.</p>
            </section>
          ) : (
            <div className="sales-charts">
              {charts.map((chart) => {
                const now = chart.lines.find((l) => l.current);
                const previous = [...chart.lines].reverse().find((l) => !l.current && l.points.length > 0);
                const day = now?.points.at(-1)?.day ?? null;
                const then = previous && day !== null ? totalOn(previous, day) : null;
                const delta = now && then ? Math.round(((now.total - then) / Math.max(1, then)) * 100) : null;
                const tint = tintOf(chart.key);
                return (
                  <section key={chart.key} className={`card sales-card${chart.key === TOTAL_CURVE ? ' is-total' : ''}${tint ? ` is-tint-${tint}` : ''}`}>
                    <div className="sales-card-head">
                      <h2>{chart.label}</h2>
                      <button type="button" className="btn is-icon sales-enlarge" title={`Agrandir ${chart.label}`} aria-label={`Agrandir ${chart.label}`} onClick={() => setEnlarged(chart.key)}>
                        ⤢
                      </button>
                      {now && (
                        <span className="sales-kpi">
                          <strong>{now.total}</strong>
                          {previous && then !== null && day !== null && (
                            <span className="people-meta">
                              {' '}
                              · {previous.label} à {day === 0 ? 'J0' : `J${day}`} : {then}
                              {delta !== null && ` (${delta >= 0 ? '+' : ''}${delta} %)`}
                            </span>
                          )}
                        </span>
                      )}
                    </div>
                    <SalesChart chart={chart} slotOf={slotOf} from={from} axis={axis} j0={j0} />
                  </section>
                );
              })}
            </div>
          )}

          {data.editions.length > 0 && <OriginsCard data={data} eventId={eventId} busy={busy} run={run} sync={sync} />}

          {big && <EnlargedChart chart={big} tint={tintOf(big.key)} slotOf={slotOf} from={from} axis={axis} j0={j0} onClose={() => setEnlarged(null)} />}

          <HelloAssoCard data={data} eventId={eventId} busy={busy} run={run} />
          <EditionsCard data={data} eventId={eventId} busy={busy} run={run} defaultDate={plan.startISO} />
          <CurvesCard data={data} eventId={eventId} busy={busy} run={run} unsorted={unsorted} allItems={allItems} pastCount={pastEditions.length} />
        </div>
      </div>
    </div>
  );
}

type Run = (what: () => Promise<string | void>) => Promise<void>;

/** « 1er », « 2e », « 13e ». */
const ordinal = (n: number): string => (n === 1 ? '1er' : `${n}e`);
const jn = (day: number): string => (day === 0 ? 'J0' : `J${day}`);

/** A place among the days, gold, silver or bronze on the podium (2026-11-19). */
function RankBadge({ rank, of, what }: { rank: number; of: number; what: string }) {
  const medal = rank === 1 ? 'is-gold' : rank === 2 ? 'is-silver' : rank === 3 ? 'is-bronze' : '';
  return (
    <span className={`sales-rank ${medal}`} title={`${ordinal(rank)} meilleure journée sur ${of} jour${of > 1 ? 's' : ''} de vente (${what})`}>
      {rank === 1 ? '🥇 ' : rank === 2 ? '🥈 ' : rank === 3 ? '🥉 ' : ''}
      {ordinal(rank)} {what}
    </span>
  );
}

/**
 * « Aujourd'hui », 2026-11-19: what each curve sold today, and how the day ranks among the days of
 * this edition and of every edition imported, with the record to beat and last year's same J-n.
 */
function TodayCard({ charts, today, current, edition, pastCount }: { charts: CurveChart[]; today: number; current: readonly SaleRow[]; edition: string; pastCount: number }) {
  const todayParis = parisDate(new Date().toISOString());
  const revenue = current.filter((r) => r.state === 'ok' && r.kind !== 'don' && parisDate(r.soldAt) === todayParis).reduce((s, r) => s + r.amountCents, 0);
  return (
    <section className="card sales-today">
      <div className="sales-card-head">
        <h2>Aujourd'hui</h2>
        <span className="people-meta">
          {jn(today)} · {euros(revenue)} de recette
        </span>
      </div>
      <div className="sales-today-rows">
        {charts.map((chart) => {
          const s = dayStanding(chart, today);
          if (!s) return null;
          return (
            <div key={chart.key} className={`sales-today-row${chart.key === TOTAL_CURVE ? ' is-total' : ''}`}>
              <span className="sales-today-label">{chart.label}</span>
              <strong className="sales-today-count">{s.today}</strong>
              <span className="sales-today-badges">
                {s.today > 0 ? (
                  <>
                    <RankBadge rank={s.rankEdition} of={s.daysEdition} what={edition} />
                    {pastCount > 0 && <RankBadge rank={s.rankAll} of={s.daysAll} what="toutes éditions" />}
                  </>
                ) : (
                  <span className="people-meta">rien encore aujourd'hui</span>
                )}
              </span>
              <span className="people-meta sales-today-records">
                {s.recordEdition && s.recordEdition.count > s.today && `record ${edition} : ${s.recordEdition.count} (${jn(s.recordEdition.day)})`}
                {s.recordAll && s.recordAll.count > s.today && s.recordAll.edition !== s.recordEdition?.edition && ` · record absolu : ${s.recordAll.count} (${s.recordAll.label}, ${jn(s.recordAll.day)})`}
                {s.sameDayBefore && ` · ${s.sameDayBefore.label} à ${jn(today)} : ${s.sameDayBefore.count}`}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** One curve in a large window, 2026-11-18: the same drawing, wider and taller. Échap or a click beside closes it. */
function EnlargedChart({
  chart,
  tint,
  slotOf,
  from,
  axis,
  j0,
  onClose,
}: {
  chart: CurveChart;
  tint: string;
  slotOf(edition: string): number;
  from: number;
  axis: SalesAxis;
  j0: string;
  onClose(): void;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div className={`dialog sales sales-dialog${tint ? ` is-tint-${tint}` : ''}`} role="dialog" aria-modal="true" aria-label={chart.label} onClick={(event) => event.stopPropagation()}>
        <div className="sales-card-head">
          <h2 className="dialog-title">{chart.label}</h2>
          <button type="button" className="btn" onClick={onClose}>
            Fermer
          </button>
        </div>
        <SalesChart chart={chart} slotOf={slotOf} from={from} axis={axis} j0={j0} large />
      </div>
    </div>
  );
}

function HelloAssoCard({ data, eventId, busy, run }: { data: SalesData; eventId: string; busy: boolean; run: Run }) {
  const [clientId, setClientId] = useState('');
  const [secret, setSecret] = useState('');
  const [orgSlug, setOrgSlug] = useState('');
  const [choices, setChoices] = useState<Array<{ slug: string; nom: string }> | null>(null);
  const [changing, setChanging] = useState(false);
  const [forms, setForms] = useState<FormRef[] | null>(null);

  if (!helloAssoAvailable) return null;
  const linked = new Set(data.forms.map((f) => `${f.formType}/${f.formSlug}`));

  const connect = (slugChosen = orgSlug) =>
    run(async () => {
      const done = await connectHelloAsso(eventId, clientId, secret, slugChosen);
      if (done.choisir) {
        setChoices(done.choisir);
        return done.note ?? 'Ces clés ouvrent plusieurs organisations : choisissez celle de l’événement.';
      }
      setClientId('');
      setSecret('');
      setChoices(null);
      setChanging(false);
      setForms(await listHelloAssoForms(eventId));
      return `Relié à ${done.organisation}. Cochez maintenant le ou les formulaires de l’événement.`;
    });

  return (
    <section className="card sales-setup">
      <h2>HelloAsso</h2>
      {data.status.connecte && !changing ? (
        <>
          <p>
            Relié à <strong>{data.status.organisation}</strong> (clé {data.status.client}) depuis le {when(data.status.depuis)}. Les clés ne
            sont lisibles que par le serveur, pour cet événement seulement.
          </p>
          <span className="setup-confirm">
            <button className="btn" disabled={busy} onClick={() => run(async () => setForms(await listHelloAssoForms(eventId)))}>
              Choisir les formulaires
            </button>
            <button className="btn" onClick={() => setChanging(true)}>
              Changer les clés
            </button>
            <button className="btn is-danger" disabled={busy} onClick={() => run(async () => { await disconnectHelloAsso(eventId); return 'HelloAsso n’est plus relié à cet événement. Les ventes déjà lues restent.'; })}>
              Délier
            </button>
          </span>
          <p className="panel-sub">
            Formulaires suivis : {data.forms.length === 0 ? 'aucun pour l’instant' : data.forms.map((f) => f.title).join(', ')}.
          </p>
          {forms && (
            <div className="sales-forms">
              {forms.length === 0 && <p className="panel-sub">Aucun formulaire sur ce compte.</p>}
              {forms.map((f) => {
                const id = `${f.formType}/${f.formSlug}`;
                return (
                  <label key={id} className="sales-form">
                    <input
                      type="checkbox"
                      checked={linked.has(id)}
                      disabled={busy}
                      onChange={(event) =>
                        run(async () => {
                          const next = event.target.checked ? [...data.forms, f] : data.forms.filter((x) => `${x.formType}/${x.formSlug}` !== id);
                          await setLinkedForms(eventId, next);
                        })
                      }
                    />{' '}
                    {f.title} <span className="people-meta">({f.formType}{f.startDate ? `, ${new Date(f.startDate).toLocaleDateString('fr-FR')}` : ''})</span>
                  </label>
                );
              })}
            </div>
          )}
        </>
      ) : (
        <>
          <p className="panel-sub">
            Les clés se créent dans l’espace HelloAsso de l’association, rubrique Intégrations et API. Elles restent attachées à cet
            événement : aucun autre événement de l’outil ne peut s’en servir, et aucune page ne les relit.
          </p>
          <div className="rules-grid">
            <label className="rule">
              <span className="rule-label">Client id</span>
              <input className="select" autoComplete="off" name="ha-client" value={clientId} onChange={(e) => setClientId(e.target.value)} />
            </label>
            <label className="rule">
              <span className="rule-label">Client secret</span>
              <input className="select" type="password" autoComplete="new-password" name="ha-secret" value={secret} onChange={(e) => setSecret(e.target.value)} />
            </label>
            <label className="rule">
              <span className="rule-label">Organisation (facultatif)</span>
              <input className="select" autoComplete="off" name="ha-org" placeholder="nom-court-de-l-asso" value={orgSlug} onChange={(e) => setOrgSlug(e.target.value)} />
            </label>
          </div>
          {choices && choices.length > 0 && (
            <span className="setup-confirm">
              {choices.map((c) => (
                <button key={c.slug} className="btn" disabled={busy} onClick={() => void connect(c.slug)}>
                  {c.nom}
                </button>
              ))}
            </span>
          )}
          <span className="setup-confirm">
            <button className="btn is-primary" disabled={busy || clientId.trim() === '' || secret.trim() === ''} onClick={() => void connect()}>
              Relier HelloAsso
            </button>
            {changing && (
              <button className="btn" onClick={() => setChanging(false)}>
                Annuler
              </button>
            )}
          </span>
        </>
      )}
    </section>
  );
}

function EditionsCard({ data, eventId, busy, run, defaultDate }: { data: SalesData; eventId: string; busy: boolean; run: Run; defaultDate: string }) {
  const [file, setFile] = useState<{ name: string; rows: SaleRow[]; format: string | null; skipped: number } | null>(null);
  const [label, setLabel] = useState('');
  const [date, setDate] = useState('');
  const past = data.editions.filter((e) => e.edition !== CURRENT_EDITION).sort((a, b) => Date.parse(a.eventDate) - Date.parse(b.eventDate));

  const pick = async (picked: File | undefined): Promise<void> => {
    if (!picked) return;
    const parsed = parseSalesCsv(await picked.text());
    setFile({ name: picked.name, rows: parsed.rows, format: parsed.format, skipped: parsed.skipped });
    const year = /20\d\d/.exec(picked.name)?.[0];
    if (year && label === '') setLabel(year);
  };

  return (
    <section className="card sales-setup">
      <h2>Éditions précédentes</h2>
      <p className="panel-sub">
        Un export CSV des ventes HelloAsso d’une édition passée (l’export de la billetterie, ou une feuille « HA » de l’ancien
        tableur). Seuls la date, le tarif, les options, l’état et le montant sont gardés : les noms et adresses du fichier restent sur cet
        ordinateur. Le jour de l’événement de cette édition sert de J0.
      </p>
      {past.length > 0 && (
        <table className="guests-list">
          <thead>
            <tr>
              <th>Édition</th>
              <th>J0</th>
              <th>Ventes</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {past.map((e) => (
              <tr key={e.edition}>
                <td>{e.label}</td>
                <td>
                  <input
                    className="select"
                    type="date"
                    aria-label={`Jour de l’événement de ${e.label}`}
                    defaultValue={parisDate(e.eventDate)}
                    disabled={busy}
                    onBlur={(event) => {
                      const next = event.target.value;
                      if (next === '' || next === parisDate(e.eventDate)) return;
                      void run(async () => {
                        await setEditionDate(eventId, e.edition, new Date(`${next}T12:00:00`).toISOString());
                        return `J0 de ${e.label} : ${new Date(`${next}T12:00:00`).toLocaleDateString('fr-FR')}.`;
                      });
                    }}
                  />
                </td>
                <td>{(data.items.get(e.edition) ?? []).filter((r) => r.state === 'ok').length}</td>
                <td>
                  <button className="btn is-icon is-danger" disabled={busy} title={`Retirer ${e.label}`} onClick={() => run(() => deleteEdition(eventId, e.edition))}>
                    ✕
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="rules-grid">
        <label className="rule">
          <span className="rule-label">Fichier CSV</span>
          <input type="file" accept=".csv,text/csv" onChange={(e) => void pick(e.target.files?.[0])} />
        </label>
        <label className="rule">
          <span className="rule-label">Nom de l’édition</span>
          <input className="select" autoComplete="off" name="edition-label" placeholder="2026" value={label} onChange={(e) => setLabel(e.target.value)} />
        </label>
        <label className="rule">
          <span className="rule-label">Jour de l’événement (J0)</span>
          <input className="select" type="date" name="edition-date" value={date} onChange={(e) => setDate(e.target.value)} max={defaultDate.slice(0, 10)} />
        </label>
      </div>
      {file && (
        <p className={file.format ? 'panel-sub' : 'issue'}>
          {file.format
            ? `${file.name} : ${file.rows.filter((r) => r.kind !== 'option').length} ventes et ${file.rows.filter((r) => r.kind === 'option').length} options lues${file.skipped ? `, ${file.skipped} ligne(s) sans vente ignorée(s)` : ''}.`
            : `${file.name} ne ressemble pas à un export HelloAsso : il faut une colonne « Date de la commande » et « Tarif », ou « Order Date » et « Item Name ».`}
        </p>
      )}
      <span className="setup-confirm">
        <button
          className="btn is-primary"
          disabled={busy || !file?.format || label.trim() === '' || date === ''}
          onClick={() =>
            run(async () => {
              const edition = slug(label);
              await importEdition(eventId, { edition, label: label.trim(), eventDate: new Date(`${date}T12:00:00`).toISOString() }, file!.rows);
              setFile(null);
              setLabel('');
              setDate('');
              return `Édition ${label.trim()} importée.`;
            })
          }
        >
          Importer cette édition
        </button>
      </span>
    </section>
  );
}

function CurvesCard({
  data,
  eventId,
  busy,
  run,
  unsorted,
  allItems,
  pastCount,
}: {
  data: SalesData;
  eventId: string;
  busy: boolean;
  run: Run;
  unsorted: ReturnType<typeof unsortedNames>;
  allItems: SaleRow[];
  pastCount: number;
}) {
  const [newCurve, setNewCurve] = useState('');
  const [showAll, setShowAll] = useState(false);
  const curves = data.curves;
  const save = (next: SaleCurve[]) => run(() => saveCurves(eventId, next));
  const names = useMemo(() => {
    // One row per name, which is what a curve claims; a name sold both as a ticket and as an option
    // (a tombola) says how many of each, so the option is not taken for missing.
    const seen = new Map<string, { name: string; billets: number; options: number; count: number }>();
    for (const r of allItems) {
      if (r.kind === 'don' || r.state !== 'ok') continue;
      const row = seen.get(r.name) ?? { name: r.name, billets: 0, options: 0, count: 0 };
      row.count++;
      if (r.kind === 'option') row.options++;
      else row.billets++;
      seen.set(r.name, row);
    }
    return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  }, [allItems]);
  const shown = showAll ? names : names.filter((n) => !data.mapping.has(n.name));

  const add = (): void => {
    const label = newCurve.trim();
    if (label === '') return;
    const taken = new Set(curves.map((c) => c.key));
    let key = slug(label);
    for (let i = 2; taken.has(key); i++) key = `${slug(label)}-${i}`;
    void save([...curves, { key, label, inTotal: true }]);
    setNewCurve('');
  };

  return (
    <section className="card sales-setup">
      <h2>Courbes et tarifs</h2>
      <p className="panel-sub">
        Chaque courbe additionne les tarifs et options qu’on y range, toutes éditions confondues. « Tous les billets » additionne les
        courbes cochées « dans le total ».{pastCount === 0 ? ' Importez une édition passée pour la comparer.' : ''}
      </p>
      <table className="guests-types">
        <thead>
          <tr>
            <th>Courbe</th>
            <th>Dans le total</th>
            <th>Fond</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {curves.map((c, i) => (
            <tr key={c.key}>
              <td>
                <input
                  className="select"
                  defaultValue={c.label}
                  aria-label="Nom de la courbe"
                  onBlur={(e) => e.target.value.trim() !== c.label && e.target.value.trim() !== '' && save(curves.map((x, j) => (j === i ? { ...x, label: e.target.value.trim() } : x)))}
                />
              </td>
              <td>
                <input type="checkbox" checked={c.inTotal} disabled={busy} aria-label={`${c.label} dans le total`} onChange={(e) => save(curves.map((x, j) => (j === i ? { ...x, inTotal: e.target.checked } : x)))} />
              </td>
              <td>
                <span className={`sales-tint-pick${c.color ? ` is-tint-${c.color}` : ''}`}>
                  <select
                    className="select"
                    value={c.color ?? ''}
                    disabled={busy}
                    aria-label={`Fond de ${c.label}`}
                    onChange={(e) => save(curves.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)))}
                  >
                    <option value="">Aucun</option>
                    {SALE_TINTS.map((t) => (
                      <option key={t.key} value={t.key}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </span>
              </td>
              <td>
                <button className="btn is-icon is-danger" disabled={busy} title={`Retirer ${c.label}`} onClick={() => save(curves.filter((x) => x.key !== c.key))}>
                  ✕
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <span className="setup-confirm">
        <input className="select" placeholder="Nom d’une courbe" value={newCurve} onChange={(e) => setNewCurve(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
        <button className="btn" disabled={busy || newCurve.trim() === ''} onClick={add}>
          Ajouter une courbe
        </button>
      </span>

      <h3 className="sales-subhead">
        {unsorted.length > 0 ? `${unsorted.length} tarif(s) ou option(s) à ranger` : 'Tous les tarifs sont rangés'}
        <label className="sales-showall">
          <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> voir aussi ceux déjà rangés
        </label>
      </h3>
      {shown.length > 0 && (
        <table className="guests-list sales-mapping">
          <thead>
            <tr>
              <th>Vendu</th>
              <th>Ventes</th>
              <th>Courbe</th>
              <th title="Combien de places compte une vente de ce tarif (un pass pour deux : 2)">Places</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((n) => {
              const value = data.mapping.has(n.name) ? (data.mapping.get(n.name) ?? '__off') : '';
              return (
                <tr key={n.name}>
                  <td>
                    {n.name || 'Sans nom'}
                    {n.options > 0 && n.billets === 0 && <span className="chip"> option</span>}
                    {n.options > 0 && n.billets > 0 && <span className="chip"> billet et option</span>}
                  </td>
                  <td>{n.options > 0 && n.billets > 0 ? `${n.count} (${n.billets} + ${n.options} en option)` : n.count}</td>
                  <td>
                    <select
                      className="select"
                      value={value}
                      disabled={busy}
                      aria-label={`Courbe de ${n.name}`}
                      onChange={(e) =>
                        run(() => setMapping(eventId, n.name, e.target.value === '' ? undefined : e.target.value === '__off' ? null : e.target.value))
                      }
                    >
                      <option value="">À ranger</option>
                      {curves.map((c) => (
                        <option key={c.key} value={c.key}>
                          {c.label}
                        </option>
                      ))}
                      <option value="__off">Ne pas compter</option>
                    </select>
                  </td>
                  <td>
                    <input
                      key={`${n.name}|${data.weights.get(n.name) ?? 1}`}
                      className="select sales-weight"
                      type="number"
                      min={1}
                      max={50}
                      step={1}
                      defaultValue={data.weights.get(n.name) ?? 1}
                      disabled={busy || !data.mapping.get(n.name)}
                      title={data.mapping.get(n.name) ? 'Places comptées par vente' : 'Rangez d’abord ce tarif sur une courbe'}
                      aria-label={`Places par vente de ${n.name}`}
                      onBlur={(e) => {
                        const next = Math.round(Number(e.target.value));
                        if (!Number.isFinite(next) || next < 1 || next > 50 || next === (data.weights.get(n.name) ?? 1)) return;
                        void run(() => setWeight(eventId, n.name, next));
                      }}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}
