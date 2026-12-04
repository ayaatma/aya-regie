/**
 * How tabs open on the same plan hear about each other.
 *
 * Added 2026-10-25 with the collaborative mode, and deliberately thin. The plan never travels
 * through here: a tab only says "I saved version 42" and "I am on Montage". Whoever hears it
 * fetches the version through the store, under the same row level security as any load, and
 * merges it (`store/rebase.ts`). So a message that is lost, late or forged costs at most one
 * load, and the optimistic lock stays the one thing that guarantees no save is overwritten.
 *
 * Two implementations: Supabase Realtime in production (`supabaseLive.ts`), and a
 * BroadcastChannel between tabs of one browser for the fixtures, which is what lets two tabs
 * on `npm run dev` exercise all of it with no server.
 */

export interface Peer {
  /** One per tab, not per person: the same régisseur in two tabs is two peers. */
  id: string;
  /** The account behind the tab, which is what groups two tabs of one person. Null on fixtures. */
  userId: string | null;
  name: string;
  /** Shown on hover only, to tell two Camille apart. */
  email: string | null;
  /** The screen id the tab is on (`grille`, `personnes`...), or null before it says. */
  screen: string | null;
  /** Changed the plan in the last minute or so. Set by the sender, see `setEditing`. */
  editing: boolean;
  /** Where on that screen, since 2026-10-29: the planning's moment, what is selected. */
  focus?: PeerFocus | null;
  /** The same account as this tab: "vous, dans un autre onglet". */
  self: boolean;
}

/**
 * Where a tab is looking, below its screen (2026-10-29). `sub`: the planning's moment
 * (montage, exploit, demontage, tout). `select`: `benevole:<key>`, `orga:<key>` or
 * `creneau:<key>`, read on the screen the tab is on. Both null when there is nothing to say.
 */
export interface PeerFocus {
  sub: string | null;
  select: string | null;
}

/** A focus from the wire, whatever an older or newer build sent. */
export function readFocus(value: unknown): PeerFocus | null {
  if (value === null || typeof value !== 'object') return null;
  const loose = value as Record<string, unknown>;
  const sub = typeof loose.sub === 'string' ? loose.sub : null;
  const select = typeof loose.select === 'string' ? loose.select : null;
  return sub === null && select === null ? null : { sub, select };
}

export interface SavedNotice {
  version: number;
  who: string | null;
  label: string | null;
}

/**
 * « I changed this data », since 2026-11-24 (answer 12a): the Compta's rows are saved one by one,
 * outside the plan's versions, so the others hear a topic (`budget`, `compta`) and read it again.
 */
export interface DataNotice {
  topic: string;
  who: string | null;
}

export interface LiveHandlers {
  onSaved(notice: SavedNotice): void;
  /** Another tab changed some data outside the plan (see `DataNotice`). */
  onData?(notice: DataNotice): void;
  onPeers(peers: Peer[]): void;
  /** The channel came back after a cut: announcements may have been missed. */
  onReconnect(): void;
}

export interface LiveSession {
  announce(version: number, label: string | null): void;
  /** Says « I changed this data » (see `DataNotice`). */
  announceData?(topic: string): void;
  setScreen(screen: string): void;
  setEditing(editing: boolean): void;
  setFocus(focus: PeerFocus): void;
  leave(): void;
}

export type LiveFactory = (planId: string, handlers: LiveHandlers) => LiveSession;

const randomId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2);

type LocalMessage =
  | { type: 'beat'; peer: Peer }
  | { type: 'bye'; id: string }
  | { type: 'saved'; notice: SavedNotice }
  | { type: 'data'; notice: DataNotice };

/** How often a tab says it is still here, and how long its silence takes to mean it left. */
const BEAT_MS = 2000;
const GONE_MS = 6000;

/**
 * Tabs of one browser, through a BroadcastChannel. Presence is a heartbeat, since a tab that is
 * closed abruptly never says goodbye.
 */
export const broadcastLive: LiveFactory = (planId, handlers) => {
  if (typeof BroadcastChannel === 'undefined') {
    return { announce: () => {}, announceData: () => {}, setScreen: () => {}, setEditing: () => {}, setFocus: () => {}, leave: () => {} };
  }
  const channel = new BroadcastChannel(`aya-regie:live:${planId}`);
  const me: Peer = {
    id: randomId(),
    userId: null,
    name: `Onglet ${Math.floor(Math.random() * 900 + 100)}`,
    email: null,
    screen: null,
    editing: false,
    focus: null,
    self: false,
  };
  const seen = new Map<string, { peer: Peer; at: number }>();

  const publish = () =>
    handlers.onPeers([...seen.values()].map((entry) => entry.peer).sort((a, b) => a.name.localeCompare(b.name)));
  const beat = () => channel.postMessage({ type: 'beat', peer: me } satisfies LocalMessage);

  channel.onmessage = (event: MessageEvent<LocalMessage>) => {
    const message = event.data;
    if (message.type === 'saved') handlers.onSaved(message.notice);
    else if (message.type === 'data') handlers.onData?.(message.notice);
    else if (message.type === 'bye') {
      if (seen.delete(message.id)) publish();
    } else if (message.type === 'beat' && message.peer.id !== me.id) {
      const known = seen.get(message.peer.id);
      seen.set(message.peer.id, { peer: message.peer, at: Date.now() });
      // A newcomer hears from everybody at once rather than after a full beat.
      if (!known) beat();
      if (
        !known ||
        known.peer.screen !== message.peer.screen ||
        known.peer.editing !== message.peer.editing ||
        JSON.stringify(known.peer.focus ?? null) !== JSON.stringify(message.peer.focus ?? null)
      ) {
        publish();
      }
    }
  };

  const timer = window.setInterval(() => {
    beat();
    const now = Date.now();
    let changed = false;
    for (const [id, entry] of seen) {
      if (now - entry.at > GONE_MS) {
        seen.delete(id);
        changed = true;
      }
    }
    if (changed) publish();
  }, BEAT_MS);
  const onUnload = () => channel.postMessage({ type: 'bye', id: me.id } satisfies LocalMessage);
  window.addEventListener('pagehide', onUnload);
  beat();

  return {
    announce: (version, label) =>
      channel.postMessage({ type: 'saved', notice: { version, who: me.name, label } } satisfies LocalMessage),
    announceData: (topic) => channel.postMessage({ type: 'data', notice: { topic, who: me.name } } satisfies LocalMessage),
    setScreen: (screen) => {
      me.screen = screen;
      beat();
    },
    setEditing: (editing) => {
      me.editing = editing;
      beat();
    },
    setFocus: (focus) => {
      me.focus = focus;
      beat();
    },
    leave: () => {
      window.clearInterval(timer);
      window.removeEventListener('pagehide', onUnload);
      onUnload();
      channel.close();
    },
  };
};
