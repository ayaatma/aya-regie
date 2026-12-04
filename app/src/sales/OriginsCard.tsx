/**
 * D'où viennent les participants, 2026-11-19: Suivi > Ventes, under the curves.
 *
 * A map of metropolitan France by département, one circle per département sized by how many tickets
 * gave a postal code there; overseas and foreign answers listed in a corner; the answers no rule
 * reads listed as typed. Only counts per distinct answer reach this page (table `sale_origin`):
 * see tools/src/origins.ts and the function helloasso.
 */

import { useMemo, useState } from "react";

import {
  CURRENT_EDITION,
  csvColumns,
  guessOriginColumn,
  originsFromCsv,
  summarizeOrigins,
  type OriginCount,
} from "../engine.ts";
import { DEPARTEMENT_SHAPES, FRANCE_VIEWBOX } from "./franceMap.ts";
import {
  setEditionOrigins,
  setOriginQuestion,
  type SalesData,
} from "./salesStore.ts";

type Run = (what: () => Promise<string | void>) => Promise<void>;

const NAME_OF = new Map(DEPARTEMENT_SHAPES.map((d) => [d.code, d.nom]));
const AT = new Map(DEPARTEMENT_SHAPES.map((d) => [d.code, { x: d.x, y: d.y }]));
// « 20 » alone (Corsica without its half) sits between the two.
AT.set("20", {
  x: (AT.get("2A")!.x + AT.get("2B")!.x) / 2,
  y: (AT.get("2A")!.y + AT.get("2B")!.y) / 2,
});
NAME_OF.set("20", "Corse");

const MAX_R = 26;
const radius = (count: number, max: number): number =>
  Math.max(3, MAX_R * Math.sqrt(count / Math.max(1, max)));
const pct = (n: number, of: number): string =>
  `${Math.round((n / Math.max(1, of)) * 100)} %`;

export function OriginsCard({
  data,
  eventId,
  busy,
  run,
  sync,
}: {
  data: SalesData;
  eventId: string;
  busy: boolean;
  run: Run;
  sync(): Promise<void>;
}) {
  const editions = useMemo(
    () =>
      [...data.editions].sort(
        (a, b) => Date.parse(b.eventDate) - Date.parse(a.eventDate),
      ),
    [data.editions],
  );
  const [picked, setPicked] = useState<string | null>(null);
  const edition =
    picked ??
    (editions.find((e) => e.edition === CURRENT_EDITION) ?? editions[0])
      ?.edition ??
    null;
  const [hover, setHover] = useState<string | null>(null);
  const [csv, setCsv] = useState<{
    name: string;
    text: string;
    columns: string[];
    column: string;
  } | null>(null);
  const [showUnknown, setShowUnknown] = useState(false);

  const rows: OriginCount[] = edition
    ? (data.origins.counts.get(edition) ?? [])
    : [];
  const summary = useMemo(() => summarizeOrigins(rows), [rows]);

  if (!data.origins.ready) {
    return (
      <section className="card origins">
        <h2>D’où viennent les participants</h2>
        <p className="panel-sub">
          La carte attend sa mise à jour de la base (migration 80).
        </p>
      </section>
    );
  }
  if (!edition) return null;

  const isCurrent = edition === CURRENT_EDITION;
  const question = data.origins.questions.get(edition) ?? "";
  const tickets = (data.items.get(edition) ?? []).filter(
    (r) => r.kind === "billet" && r.state === "ok",
  ).length;
  const dots = [...summary.departements]
    .filter(([code]) => AT.has(code))
    .sort((a, b) => b[1] - a[1]);
  const max = dots[0]?.[1] ?? 1;
  const inFrance = dots.reduce((s, [, n]) => s + n, 0);
  const hovered = hover
    ? {
        code: hover,
        name: NAME_OF.get(hover) ?? hover,
        count: summary.departements.get(hover) ?? 0,
      }
    : null;
  const corner = [
    ...summary.outremer.map((o) => ({ ...o, group: "Outre-mer" })),
    ...summary.pays.map((p) => ({ ...p, group: "Étranger" })),
  ];
  const choices = [
    ...new Set([...data.origins.seen, ...(question ? [question] : [])]),
  ].sort((a, b) => a.localeCompare(b, "fr"));

  const pickQuestion = (next: string): void => {
    void run(async () => {
      await setOriginQuestion(eventId, edition, next);
      return next === ""
        ? "La carte ne lit plus de question."
        : `Question retenue : « ${next} ». Les réponses arrivent à la prochaine lecture de HelloAsso.`;
    }).then(() => (next !== "" && data.status.connecte ? sync() : undefined));
  };

  const pickCsv = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    const text = await file.text();
    const columns = csvColumns(text);
    setCsv({
      name: file.name,
      text,
      columns,
      column: guessOriginColumn(columns) ?? "",
    });
  };

  return (
    <section className="card origins">
      <div className="sales-card-head">
        <h2>D’où viennent les participants</h2>
        {editions.length > 1 && (
          <select
            className="select"
            value={edition}
            aria-label="Édition montrée sur la carte"
            onChange={(e) => setPicked(e.target.value)}
          >
            {editions.map((e) => (
              <option key={e.edition} value={e.edition}>
                {e.label}
              </option>
            ))}
          </select>
        )}
        {summary.total > 0 && (
          <span className="people-meta">
            {summary.total} réponse{summary.total > 1 ? "s" : ""}
            {tickets > 0
              ? ` sur ${tickets} billet${tickets > 1 ? "s" : ""}`
              : ""}
          </span>
        )}
      </div>

      {isCurrent ? (
        <label className="rule origins-question">
          <span className="rule-label">Question HelloAsso du code postal</span>
          <select
            className="select"
            value={question}
            disabled={busy || choices.length === 0}
            onChange={(e) => pickQuestion(e.target.value)}
          >
            <option value="">
              {choices.length === 0
                ? "Lisez HelloAsso une fois pour voir les questions"
                : "Aucune"}
            </option>
            {choices.map((q) => (
              <option key={q} value={q}>
                {q}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <div className="origins-question">
          <span className="people-meta">
            {question
              ? `Question : « ${question} ».`
              : "Pas encore de provenances pour cette édition."}{" "}
          </span>
          <label className="rule">
            <span className="rule-label">
              Lire les provenances dans le CSV de cette édition
            </span>
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => void pickCsv(e.target.files?.[0])}
            />
          </label>
          {csv && (
            <span className="setup-confirm">
              <select
                className="select"
                value={csv.column}
                aria-label="Colonne du code postal"
                onChange={(e) => setCsv({ ...csv, column: e.target.value })}
              >
                <option value="">Choisir la colonne du code postal</option>
                {csv.columns.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <button
                className="btn is-primary"
                disabled={busy || csv.column === ""}
                onClick={() =>
                  run(async () => {
                    const counts = originsFromCsv(csv.text, csv.column);
                    await setEditionOrigins(
                      eventId,
                      edition,
                      csv.column,
                      counts,
                    );
                    setCsv(null);
                    return `${counts.reduce((s, c) => s + c.count, 0)} réponse(s) lue(s) dans ${csv.name}. Seuls les codes et leur nombre sont gardés.`;
                  })
                }
              >
                Lire cette colonne
              </button>
            </span>
          )}
        </div>
      )}

      {summary.total === 0 ? (
        <p className="panel-sub">
          {question
            ? "Aucune réponse à cette question pour l’instant."
            : "Choisissez la question où les participants tapent leur code postal (« 69001 »), ou l’indicatif de leur pays s’ils viennent de l’étranger (« 0032 » pour la Belgique). Une question « nombre » de HelloAsso efface le 0 de tête : « 9100 » se lit 09100, « 32 » se lit Gers, « 352 » se lit Luxembourg. Seule la réponse est gardée, comptée, jamais reliée à un nom."}
        </p>
      ) : (
        <div className="origins-body">
          <div className="origins-map">
            <svg
              viewBox={`0 0 ${FRANCE_VIEWBOX.width} ${FRANCE_VIEWBOX.height}`}
              role="img"
              aria-label={`Carte des provenances : ${inFrance} réponses en France métropolitaine`}
            >
              <g className="origins-deps">
                {DEPARTEMENT_SHAPES.map((d) => (
                  <path
                    key={d.code}
                    d={d.d}
                    className={`${summary.departements.has(d.code) ? "is-some" : ""}${hover === d.code ? " is-hover" : ""}`}
                    onMouseEnter={() => setHover(d.code)}
                    onMouseLeave={() => setHover(null)}
                  >
                    <title>{`${d.nom} (${d.code}) : ${summary.departements.get(d.code) ?? 0}`}</title>
                  </path>
                ))}
              </g>
              <g className="origins-dots">
                {dots.map(([code, count]) => {
                  const at = AT.get(code)!;
                  return (
                    <circle
                      key={code}
                      cx={at.x}
                      cy={at.y}
                      r={radius(count, max)}
                      className={hover === code ? "is-hover" : ""}
                      onMouseEnter={() => setHover(code)}
                      onMouseLeave={() => setHover(null)}
                    >
                      <title>{`${NAME_OF.get(code) ?? code} (${code}) : ${count}`}</title>
                    </circle>
                  );
                })}
              </g>
            </svg>
            <div className="origins-foot">
              <div className="origins-readout" aria-live="polite">
                {hovered ? (
                  <>
                    <strong>{hovered.name}</strong> ({hovered.code}) :{" "}
                    {hovered.count} · {pct(hovered.count, summary.total)}
                  </>
                ) : (
                  <span className="people-meta">Survolez un département</span>
                )}
              </div>
              <OriginsKey max={max} />
            </div>
            {corner.length > 0 && (
              <div className="origins-corner">
                {["Outre-mer", "Étranger"].map((group) => {
                  const list = corner.filter((c) => c.group === group);
                  if (list.length === 0) return null;
                  return (
                    <div key={group}>
                      <span className="rule-label">{group}</span>
                      {list.map((c) => (
                        <div key={c.label} className="origins-corner-row">
                          <span>{c.label}</span>
                          <strong>{c.count}</strong>
                        </div>
                      ))}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="origins-lists">
            <table className="guests-list">
              <caption className="rule-label">Départements</caption>
              <tbody>
                {dots.slice(0, 12).map(([code, count]) => (
                  <tr
                    key={code}
                    className={hover === code ? "is-hover" : ""}
                    onMouseEnter={() => setHover(code)}
                    onMouseLeave={() => setHover(null)}
                  >
                    <td>
                      {NAME_OF.get(code) ?? code}{" "}
                      <span className="people-meta">({code})</span>
                    </td>
                    <td className="origins-num">{count}</td>
                    <td className="origins-num people-meta">
                      {pct(count, summary.total)}
                    </td>
                  </tr>
                ))}
                {dots.length > 12 && (
                  <tr>
                    <td className="people-meta" colSpan={3}>
                      et {dots.length - 12} autre(s) département(s) :{" "}
                      {dots.slice(12).reduce((s, [, n]) => s + n, 0)}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            {summary.postcodes.length > 0 && (
              <table className="guests-list">
                <caption className="rule-label">
                  Codes postaux les plus fréquents
                </caption>
                <tbody>
                  {summary.postcodes.slice(0, 10).map((p) => (
                    <tr key={p.postcode}>
                      <td>{p.postcode}</td>
                      <td className="origins-num">{p.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {summary.inconnus.length > 0 && (
              <div>
                <button
                  type="button"
                  className="btn is-small"
                  aria-expanded={showUnknown}
                  onClick={() => setShowUnknown(!showUnknown)}
                >
                  {showUnknown ? "▾" : "▸"}{" "}
                  {summary.inconnus.reduce((s, u) => s + u.count, 0)} réponse(s)
                  non reconnue(s)
                </button>
                {showUnknown && (
                  <ul className="origins-unknown">
                    {summary.inconnus.map((u) => (
                      <li key={u.answer}>
                        « {u.answer} »{u.count > 1 ? ` × ${u.count}` : ""}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

/** What a circle's size means: the largest count and a quarter of it. */
function OriginsKey({ max }: { max: number }) {
  const sizes = [max, Math.max(1, Math.round(max / 4))].filter(
    (n, i, all) => all.indexOf(n) === i,
  );
  return (
    <svg
      className="origins-key"
      width={MAX_R * 2 + 40}
      height={MAX_R * 2 + 4}
      aria-hidden="true"
    >
      {sizes.map((n) => {
        const r = radius(n, max);
        return (
          <g key={n}>
            <circle cx={MAX_R + 2} cy={MAX_R * 2 + 2 - r} r={r} />
            <text x={MAX_R * 2 + 8} y={MAX_R * 2 + 2 - 2 * r} dominantBaseline="hanging">
              {n}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
