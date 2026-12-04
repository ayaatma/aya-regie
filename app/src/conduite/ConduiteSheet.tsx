/**
 * A conduite read on the personal page, 2026-11-17. Loaded lazily by the page (TipTap is heavy for
 * a phone that may never open one), each text fetched at the tap through `get_conduite`.
 *
 * Several texts may answer one tap (a joined mission covering two créneaux): each under its
 * title. A Responsable reading both parts gets the two tabs; anybody else one text, untitled.
 */

import { useEffect, useState } from 'react';

import type { ConduiteIndexEntry, ConduiteReadable } from '../persistence/types.ts';
import type { ConduiteDoc } from '../engine.ts';
import { ConduiteView } from './ConduiteEditor.tsx';

const PART_LABEL = { benevole: 'Info Bénévole', responsable: 'Info Responsable' } as const;

function OneText({ entry, load }: { entry: ConduiteIndexEntry; load(entry: ConduiteIndexEntry): Promise<ConduiteReadable> }) {
  const [parts, setParts] = useState<ConduiteReadable | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [tab, setTab] = useState<'benevole' | 'responsable'>('benevole');
  useEffect(() => {
    let live = true;
    load(entry)
      .then((found) => {
        if (!live) return;
        setParts(found);
        if (!found.benevole && found.responsable) setTab('responsable');
      })
      .catch((error: Error) => live && setProblem(error.message));
    return () => {
      live = false;
    };
  }, [entry, load]);

  if (problem) return <p className="benevole-note">Cette info n'a pas pu être lue : {problem}</p>;
  if (!parts) return <p className="benevole-sub">Lecture…</p>;
  const both = parts.benevole !== undefined && parts.responsable !== undefined;
  const doc = parts[tab];
  return (
    <>
      {both && (
        <nav className="conduite-tabs" aria-label="Partie de la conduite">
          {(['benevole', 'responsable'] as const).map((id) => (
            <button key={id} type="button" className={`conduite-tab${tab === id ? ' is-on' : ''}`} aria-pressed={tab === id} onClick={() => setTab(id)}>
              {PART_LABEL[id]}
            </button>
          ))}
        </nav>
      )}
      {doc ? <ConduiteView doc={doc as ConduiteDoc} /> : <p className="benevole-sub">Rien d'écrit ici.</p>}
    </>
  );
}

export default function ConduiteSheet({
  title,
  entries,
  load,
  onClose,
}: {
  title: string;
  entries: readonly ConduiteIndexEntry[];
  load(entry: ConduiteIndexEntry): Promise<ConduiteReadable>;
  onClose(): void;
}) {
  return (
    <div className="dialog-backdrop perso-sheet-backdrop" onClick={onClose}>
      <div className="dialog perso-sheet perso-conduite-sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <h2 className="dialog-title">📝 {title}</h2>
        <div className="conduite-body">
          {entries.map((entry) => (
            <section key={`${entry.type}|${entry.cle}`}>
              {entries.length > 1 && <h3 className="benevole-h2">{entry.titre}</h3>}
              <OneText entry={entry} load={load} />
            </section>
          ))}
        </div>
        <span className="setup-confirm">
          <button type="button" className="btn" onClick={onClose}>
            Fermer
          </button>
        </span>
      </div>
    </div>
  );
}
