/**
 * The frame of the Réglages sub-tabs, since 2026-11-05: a menu on the left, one category at a time on
 * the right. It replaced a column of folded bands, where finding one setting meant opening and
 * closing cards and losing your place in a page that kept changing length.
 *
 * EVERY CATEGORY STAYS MOUNTED AND IS HIDDEN, for the reason `SetupSection` gives: a card holds drafts,
 * and changing category must not throw away what is half-typed.
 *
 * ON A PHONE there is no room for a menu beside anything: the sections are the folded bands they were.
 */

import { useState, type ReactNode } from 'react';

import { useIsPhone } from '../components/useIsPhone.ts';
import { SetupFlatContext } from './SetupSection.tsx';

export interface SettingsSection {
  id: string;
  label: string;
  content: ReactNode;
}

/** Which category each sub-tab was on, for the session: leaving a tab unmounts it. */
const remembered = new Map<string, string>();

export function SettingsLayout({ id, sections }: { id: string; sections: readonly SettingsSection[] }) {
  const phone = useIsPhone();
  const [chosen, setChosen] = useState(() => remembered.get(id) ?? sections[0]?.id ?? '');
  const active = sections.some((s) => s.id === chosen) ? chosen : sections[0]?.id;

  if (phone) {
    return (
      <div className="setup-list settings-page is-phone">
        {sections.map((section) => (
          <div key={section.id}>{section.content}</div>
        ))}
      </div>
    );
  }

  return (
    <SetupFlatContext.Provider value>
      <div className="settings-page">
        <nav className="settings-nav" aria-label="Catégories">
          {sections.map((section) => (
            <button
              key={section.id}
              type="button"
              className="settings-nav-item"
              aria-current={section.id === active ? 'true' : undefined}
              onClick={() => {
                remembered.set(id, section.id);
                setChosen(section.id);
              }}
            >
              {section.label}
            </button>
          ))}
        </nav>
        <div className="settings-panels">
          {sections.map((section) => (
            <div key={section.id} className="settings-panel" hidden={section.id !== active}>
              {section.content}
            </div>
          ))}
        </div>
      </div>
    </SetupFlatContext.Provider>
  );
}
