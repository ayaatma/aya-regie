/**
 * What the collaborative mode shows, added 2026-10-25: who else is on the plan, what they just
 * saved, and the edits a merge could not replay.
 *
 * The banner replaces "Reprendre leur version / Garder la mienne et écraser". It only appears
 * when two régisseurs changed the same thing, and then it asks about that one thing, by the
 * label of the edit, rather than about the whole plan.
 */

import { useContext, useEffect, useMemo, useState } from 'react';

import type { Peer, PeerFocus } from '../persistence/live.ts';
import type { HeldEdit } from '../store/rebase.ts';
import { PlanContext, type RemoteUpdate } from '../store/store.tsx';

const plural = (n: number, one: string, many: string) => (n > 1 ? many : one);

export function HeldBanner({
  held,
  onApply,
  onDrop,
}: {
  held: readonly HeldEdit[];
  onApply(id: number): void;
  onDrop(id: number | 'all'): void;
}) {
  const [open, setOpen] = useState(true);
  const count = held.length;
  return (
    <div className="banner held-banner">
      <div className="held-head">
        <strong>
          {count} {plural(count, 'modification mise de côté', 'modifications mises de côté')}
        </strong>{' '}
        {plural(count, 'Elle touchait', 'Elles touchaient')} ce qui venait de changer dans un autre onglet, ou
        {count > 1 ? ' auraient créé' : ' aurait créé'} une alerte rouge. Rien n'a été appliqué ni perdu: à vous de
        décider.
        <div className="banner-actions">
          <button className="btn is-small" onClick={() => setOpen((o) => !o)}>
            {open ? 'Replier' : 'Voir le détail'}
          </button>
          {count > 1 && (
            <button className="btn is-small" onClick={() => onDrop('all')}>
              Tout abandonner
            </button>
          )}
        </div>
      </div>
      {open && (
        <ul className="held-list">
          {held.map((edit) => (
            <li key={edit.id}>
              <span className="held-label">{edit.label}</span>
              <span className="held-reason">{edit.reason}</span>
              <span className="held-actions">
                <button
                  className="btn is-small"
                  onClick={() => onApply(edit.id)}
                  title="Rejouer cette modification sur le planning tel qu'il est maintenant"
                >
                  Appliquer quand même
                </button>
                <button className="btn is-small" onClick={() => onDrop(edit.id)} title="Garder le planning tel qu'il est">
                  Abandonner
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join('');

/** One person on the plan, whatever the number of tabs they have open. */
export interface PeerGroup {
  key: string;
  name: string;
  email: string | null;
  /** The person using this tab, in another tab. */
  self: boolean;
  tabs: number;
  /** The screens their tabs are on, by id, without repeats. */
  screens: string[];
  /** Any of their tabs changed the plan recently. */
  editing: boolean;
  /** 0 to 4, a stable colour for the same person on every screen. */
  colour: number;
}

const COLOURS = 5;

function colourOf(key: string): number {
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash % COLOURS;
}

/**
 * The tabs grouped by person: one account, one chip. Those editing come first, then by name,
 * and "vous, dans un autre onglet" last, since it is the one nobody needs to look for.
 */
export function groupPeers(peers: readonly Peer[]): PeerGroup[] {
  const groups = new Map<string, PeerGroup>();
  for (const peer of peers) {
    const key = peer.userId ?? `tab:${peer.id}`;
    const group = groups.get(key) ?? {
      key,
      name: peer.name,
      email: peer.email,
      self: peer.self,
      tabs: 0,
      screens: [],
      editing: false,
      colour: colourOf(key),
    };
    group.tabs += 1;
    if (peer.screen && !group.screens.includes(peer.screen)) group.screens.push(peer.screen);
    group.editing ||= peer.editing;
    groups.set(key, group);
  }
  return [...groups.values()].sort(
    (a, b) => Number(a.self) - Number(b.self) || Number(b.editing) - Number(a.editing) || a.name.localeCompare(b.name),
  );
}

/** The hover text of a chip: who, which address, where, doing what. */
export function describeGroup(group: PeerGroup, screenLabel: (screen: string | null) => string | null): string {
  const who = group.self ? 'Vous, dans un autre onglet' : group.name;
  const where = group.screens.map(screenLabel).filter((label): label is string => label !== null);
  return [
    group.email && !group.self ? `${who} (${group.email})` : who,
    where.length > 0 ? `sur ${where.join(', ')}` : null,
    group.tabs > 1 ? `${group.tabs} onglets ouverts` : null,
    group.editing ? 'en train de modifier le planning' : 'consulte le planning',
  ]
    .filter(Boolean)
    .join(' · ');
}

/** How long the "Camille: déplacement de..." line stays next to the save state. */
const REMOTE_NOTE_MS = 8000;

/** Chips shown before the rest folds into "+N". */
const SHOWN = 3;

export function PeersBar({
  peers,
  remote,
  screenLabel,
  where = 'sur ce planning',
}: {
  peers: readonly Peer[];
  remote: RemoteUpdate | null;
  screenLabel(screen: string | null): string | null;
  /** « sur ce planning », « sur cette compta » (2026-11-24). */
  where?: string;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!remote) return;
    setNow(Date.now());
    const timer = window.setTimeout(() => setNow(Date.now()), REMOTE_NOTE_MS + 50);
    return () => window.clearTimeout(timer);
  }, [remote]);

  const fresh = remote && now - remote.at < REMOTE_NOTE_MS;
  const groups = groupPeers(peers);
  const others = groups.filter((g) => !g.self);
  const editors = others.filter((g) => g.editing).length;
  const shown = groups.slice(0, SHOWN);
  const folded = groups.slice(SHOWN);
  const summary =
    others.length === 0
      ? "Personne d'autre: vous, dans plusieurs onglets"
      : `${others.length} autre${others.length > 1 ? 's' : ''} ${where}` +
        (editors > 0 ? `, dont ${editors} en train de modifier` : '');

  return (
    <>
      {fresh && (
        <span className="remote-note" title={`Version ${remote.version}, fusionnée avec la vôtre`}>
          ↻ {remote.who ?? 'Mise à jour reçue'}
          {remote.label ? `: ${remote.label}` : ''}
        </span>
      )}
      {groups.length > 0 && (
        <span className="peers" role="group" aria-label={summary} title={summary}>
          {shown.map((group) => (
            <span
              key={group.key}
              className={`peer is-c${group.colour}${group.editing ? ' is-editing' : ''}${group.self ? ' is-self' : ''}`}
              title={describeGroup(group, screenLabel)}
            >
              <span className="peer-dot">{initialsOf(group.self ? 'Vous' : group.name) || '?'}</span>
              <span className="peer-name">{group.self ? 'Vous' : group.name}</span>
              {group.tabs > 1 && <span className="peer-tabs">×{group.tabs}</span>}
              {group.editing && (
                <span className="peer-editing" aria-label="en train de modifier">
                  ✏️
                </span>
              )}
            </span>
          ))}
          {folded.length > 0 && (
            <span className="peer is-more" title={folded.map((g) => describeGroup(g, screenLabel)).join('\n')}>
              +{folded.length}
            </span>
          )}
        </span>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// Where the others are looking, since 2026-10-29
// ---------------------------------------------------------------------------------------------

/** The chips' five colours, as CSS values, in `colourOf`'s order. */
const PEER_COLOURS = ['var(--accent)', 'var(--plateau)', 'var(--balances)', 'var(--ok)', 'var(--orange-fonce)'];

/** One other tab, with its person's colour. Your own other tabs are left out (decision 8a). */
export interface PeerSpot {
  id: string;
  name: string;
  colour: string;
  screen: string | null;
  focus: PeerFocus | null;
}

/** Pure, for the tests: the other people's tabs, coloured as their chip in the top bar. */
export function peerSpots(peers: readonly Peer[]): PeerSpot[] {
  return peers
    .filter((peer) => !peer.self)
    .map((peer) => ({
      id: peer.id,
      name: peer.name,
      colour: PEER_COLOURS[colourOf(peer.userId ?? `tab:${peer.id}`)]!,
      screen: peer.screen,
      focus: peer.focus ?? null,
    }));
}

export function usePeerSpots(): PeerSpot[] {
  const peers = useContext(PlanContext)?.peers;
  return useMemo(() => peerSpots(peers ?? []), [peers]);
}

/** Says where this tab is looking, whenever it changes. */
export function useAnnounceFocus(patch: Partial<PeerFocus>): void {
  const announce = useContext(PlanContext)?.announceFocus;
  const { sub, select } = patch;
  useEffect(() => {
    if (!announce) return;
    announce({ ...(sub !== undefined ? { sub } : {}), ...(select !== undefined ? { select } : {}) });
  }, [announce, sub, select]);
}

/**
 * The selections of the others on one screen, by what they selected (`benevole:<key>`...), the
 * first colour winning when two people look at the same thing.
 */
export function peerSelections(spots: readonly PeerSpot[], screen: string): Map<string, PeerSpot> {
  const out = new Map<string, PeerSpot>();
  for (const spot of spots) {
    const select = spot.focus?.select;
    if (spot.screen === screen && select && !out.has(select)) out.set(select, spot);
  }
  return out;
}

/** Small dots in the others' colours, on a tab or a sub-tab where they are. */
export function PeerDots({ spots }: { spots: readonly PeerSpot[] }) {
  if (spots.length === 0) return null;
  return (
    <span className="peer-dots" aria-hidden="true">
      {spots.map((spot) => (
        <span key={spot.id} className="peer-spot" style={{ background: spot.colour }} title={`${spot.name} est ici`} />
      ))}
    </span>
  );
}
