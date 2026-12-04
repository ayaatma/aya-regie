/**
 * The conduite's window, 2026-11-17: « une popup avec grande zone de texte », two tabs at the top,
 * Info Bénévole and Info Responsable. Both editors stay mounted while the window is open, so going
 * from one tab to the other loses nothing; « Enregistrer » writes the parts that changed.
 *
 * Opened from the 📝 of a pole, of a créneau, or from the Info sélection pane. Read only for
 * whoever cannot write the event: they see the texts, not the toolbar.
 */

import { useEffect, useState } from 'react';

import { isEmptyDoc, type ConduiteAudience, type ConduiteDoc, type ConduiteKind } from '../engine.ts';
import { ConduiteEditor, ConduiteView } from './ConduiteEditor.tsx';
import { readConduite, writeConduite, type ConduiteParts } from './conduiteStore.ts';

const TABS: Array<{ id: ConduiteAudience; label: string; hint: string }> = [
  { id: 'benevole', label: 'Info Bénévole', hint: "Lue par les bénévoles et les Staff qui sont sur ce pôle ou ce créneau, sur leur page." },
  { id: 'responsable', label: 'Info Responsable', hint: 'Lue seulement par les Responsables du pôle, sur leur page.' },
];

export interface ConduiteTargetRef {
  kind: ConduiteKind;
  key: string;
  /** What the window's title names: « Bar / Service » or « Bar / Service, 20:00 à 22:00 ». */
  title: string;
}

export function ConduiteDialog({
  eventId,
  target,
  readOnly,
  onClose,
}: {
  eventId: string;
  target: ConduiteTargetRef;
  readOnly: boolean;
  onClose(): void;
}) {
  const [loaded, setLoaded] = useState<ConduiteParts | null>(null);
  const [draft, setDraft] = useState<Partial<ConduiteParts>>({});
  const [tab, setTab] = useState<ConduiteAudience>('benevole');
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    let live = true;
    readConduite(eventId, target.kind, target.key)
      .then((parts) => live && setLoaded(parts))
      .catch((error: Error) => live && setProblem(error.message));
    return () => {
      live = false;
    };
  }, [eventId, target.kind, target.key]);

  const dirty = Object.keys(draft).length > 0;
  const close = (): void => {
    if (dirty && !leaving) {
      setLeaving(true);
      return;
    }
    onClose();
  };
  const save = async (): Promise<void> => {
    setSaving(true);
    setProblem(null);
    try {
      await writeConduite(eventId, target.kind, target.key, draft);
      setDraft({});
      onClose();
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setSaving(false);
    }
  };

  // Leaving the page (reload, closing the tab, following a link to another site) while something
  // is unsaved asks first: the browser shows its own warning, a page cannot word it.
  useEffect(() => {
    if (!dirty) return;
    const onLeave = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onLeave);
    return () => window.removeEventListener('beforeunload', onLeave);
  }, [dirty]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        close();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  const filled = (id: ConduiteAudience): boolean => {
    const doc = id in draft ? draft[id] : loaded?.[id];
    return !isEmptyDoc(doc ?? null);
  };

  return (
    // A click beside the window does nothing since 2026-11-19: it used to close it. The backdrop
    // covers the whole page, so no tab or menu of the tool is reachable while it is open.
    <div className="dialog-backdrop">
      <div className="dialog conduite-dialog" role="dialog" aria-modal="true" aria-label={`Conduite : ${target.title}`}>
        <h2 className="dialog-title">📝 Conduite : {target.title}</h2>
        <nav className="conduite-tabs" aria-label="Partie de la conduite">
          {TABS.map((t) => (
            <button key={t.id} type="button" className={`conduite-tab${tab === t.id ? ' is-on' : ''}`} aria-pressed={tab === t.id} onClick={() => setTab(t.id)}>
              {t.label}
              {filled(t.id) && <span className="conduite-dot" aria-label="(rédigée)" />}
            </button>
          ))}
        </nav>
        <p className="panel-sub">{TABS.find((t) => t.id === tab)!.hint}</p>

        <div className="conduite-body">
          {loaded === null ? (
            <p className="panel-sub">{problem ?? 'Lecture…'}</p>
          ) : (
            TABS.map((t) => (
              <div key={t.id} hidden={tab !== t.id}>
                {readOnly ? (
                  loaded[t.id] && !isEmptyDoc(loaded[t.id]) ? (
                    <ConduiteView doc={loaded[t.id] as ConduiteDoc} />
                  ) : (
                    <p className="panel-sub">Rien d'écrit ici.</p>
                  )
                ) : (
                  <ConduiteEditor
                    initial={loaded[t.id]}
                    label={`${t.label} de ${target.title}`}
                    onChange={(doc) => setDraft((current) => ({ ...current, [t.id]: doc }))}
                  />
                )}
              </div>
            ))
          )}
        </div>

        {problem && loaded !== null && <p className="conduite-problem">{problem}</p>}
        <span className="setup-confirm dialog-actions">
          {leaving && dirty && <span className="people-meta">Des changements ne sont pas enregistrés.</span>}
          {readOnly ? (
            <button type="button" className="btn" onClick={onClose}>
              Fermer
            </button>
          ) : (
            <>
              <button type="button" className={leaving && dirty ? 'btn is-danger' : 'btn'} onClick={leaving && dirty ? onClose : close}>
                {leaving && dirty ? 'Fermer sans enregistrer' : 'Fermer'}
              </button>
              <button type="button" className="btn is-primary" disabled={!dirty || saving} onClick={() => void save()}>
                {saving ? 'Enregistrement…' : 'Enregistrer'}
              </button>
            </>
          )}
        </span>
      </div>
    </div>
  );
}
