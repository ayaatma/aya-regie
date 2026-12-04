/**
 * The live channel over Supabase Realtime: Broadcast for "I saved", Presence for "I am here".
 *
 * PRIVATE CHANNEL. The repository is public and the plan id is a uuid that travels in URLs, so
 * an open channel would let anybody who learns one see which régisseurs are on the plan, by
 * name. A private channel goes through the row level security of `realtime.messages`, which the
 * 2026-10-25 migration opens to signed-in organisers only, exactly like every planning table.
 *
 * Nothing here can change the plan: see `live.ts` for why the messages carry a version number
 * and never a document.
 */

import type { RealtimeChannel } from '@supabase/supabase-js';

import { log } from '../log/logger.ts';
import { readFocus, type LiveFactory, type Peer, type PeerFocus } from './live.ts';
import { getSupabase } from './supabaseClient.ts';

/** What each tab tracks in Presence. Every field may be missing from an older build's tab. */
export interface PresenceMeta {
  userId?: string | null;
  name?: string;
  email?: string | null;
  screen?: string | null;
  editing?: boolean;
  focus?: PeerFocus | null;
}

/** "camille.martin@..." reads as "Camille", which is what a colleague calls them. */
export function nameOf(user: { email?: string | null; user_metadata?: Record<string, unknown> } | null): string {
  const given = user?.user_metadata?.full_name ?? user?.user_metadata?.name;
  if (typeof given === 'string' && given.trim()) return given.trim();
  const local = (user?.email ?? '').split('@')[0]?.split(/[._-]/)[0] ?? '';
  return local ? local.charAt(0).toUpperCase() + local.slice(1) : 'Régie';
}

/**
 * The other tabs, from Presence's state: keyed by tab, this tab left out, tolerant of a meta
 * written by an older build. The newest meta of a key wins, since a re-track appends.
 */
export function peersFromPresence(
  state: Record<string, readonly PresenceMeta[]>,
  myTab: string,
  myUser: string | null,
): Peer[] {
  return Object.entries(state)
    .filter(([key, metas]) => key !== myTab && metas.length > 0)
    .map(([key, metas]) => {
      const meta = metas[metas.length - 1] ?? {};
      const userId = typeof meta.userId === 'string' ? meta.userId : null;
      return {
        id: key,
        userId,
        name: typeof meta.name === 'string' && meta.name.trim() ? meta.name : 'Régie',
        email: typeof meta.email === 'string' ? meta.email : null,
        screen: typeof meta.screen === 'string' ? meta.screen : null,
        editing: meta.editing === true,
        focus: readFocus(meta.focus),
        self: userId !== null && userId === myUser,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

/**
 * The channel of a topic family: `plan:<event id>` for the plan (migration 44), `compta:<association
 * id>` for la compta de l'association (2026-11-24, migration 83, members of the association only).
 */
export const supabaseLiveOn = (prefix: string): LiveFactory => (planId, handlers) => {
  const supabase = getSupabase();
  const tab = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : String(Math.random());
  const me: Required<PresenceMeta> = { userId: null, name: 'Régie', email: null, screen: null, editing: false, focus: null };
  let channel: RealtimeChannel | null = null;
  let joined = false;
  let left = false;
  let refusedOnce = false;
  let syncedOnce = false;

  let trackRefusedOnce = false;

  // Broadcast can pass while Presence is refused (seen 2026-11-13: « ↻ Name » notes arrived, no
  // chip). The answer of track() is the only place that says so, hence the journal line.
  const track = () => {
    if (!channel || !joined || left) return;
    void channel.track(me).then(
      (status) => {
        if (status === 'ok' || trackRefusedOnce) return;
        trackRefusedOnce = true;
        log.warn('session', `Présence refusée par le canal temps réel (${status}): les autres ne vous voient pas.`);
      },
      () => {},
    );
  };

  const start = async () => {
    const { data } = await supabase.auth.getUser();
    me.userId = data.user?.id ?? null;
    me.name = nameOf(data.user);
    me.email = data.user?.email ?? null;
    // The token a private channel is checked against, read now rather than at client creation.
    await supabase.realtime.setAuth();
    if (left) return;
    const created = supabase.channel(`${prefix}:${planId}`, {
      config: { private: true, broadcast: { self: false }, presence: { key: tab } },
    });
    channel = created;
    created
      .on('broadcast', { event: 'saved' }, ({ payload }) => {
        if (left) return;
        const notice = payload as { version?: unknown; who?: unknown; label?: unknown };
        if (typeof notice.version !== 'number') return;
        handlers.onSaved({
          version: notice.version,
          who: typeof notice.who === 'string' ? notice.who : null,
          label: typeof notice.label === 'string' ? notice.label : null,
        });
      })
      .on('broadcast', { event: 'data' }, ({ payload }) => {
        if (left) return;
        const notice = payload as { topic?: unknown; who?: unknown };
        if (typeof notice.topic !== 'string') return;
        handlers.onData?.({ topic: notice.topic, who: typeof notice.who === 'string' ? notice.who : null });
      })
      .on('presence', { event: 'sync' }, () => {
        if (left) return;
        const state = created.presenceState<PresenceMeta>();
        if (!syncedOnce) {
          syncedOnce = true;
          log.info('session', `Présence reçue: ${Object.keys(state).length} onglet(s) sur ce planning.`);
        }
        handlers.onPeers(peersFromPresence(state, tab, me.userId));
      })
      .subscribe((status) => {
        if (left) return;
        if (status === 'SUBSCRIBED') {
          if (joined) handlers.onReconnect();
          joined = true;
          track();
        } else if (status === 'CHANNEL_ERROR' && !refusedOnce) {
          // Said once: the client retries on its own, and the tool works without the channel.
          refusedOnce = true;
          log.warn('session', 'Canal temps réel refusé: présence et suivi en direct indisponibles (migration 44 appliquée ?).');
        }
      });
  };

  void start().catch(() => {
    // No live channel is a degraded mode, not a failure: saves still merge on refusal.
  });

  return {
    announce: (version, label) => {
      if (!channel || !joined || left) return;
      void channel.send({ type: 'broadcast', event: 'saved', payload: { version, who: me.name, label } });
    },
    announceData: (topic) => {
      if (!channel || !joined || left) return;
      void channel.send({ type: 'broadcast', event: 'data', payload: { topic, who: me.name } });
    },
    setScreen: (screen) => {
      me.screen = screen;
      track();
    },
    setEditing: (editing) => {
      if (me.editing === editing) return;
      me.editing = editing;
      track();
    },
    setFocus: (focus) => {
      me.focus = focus;
      track();
    },
    leave: () => {
      left = true;
      if (channel) void supabase.removeChannel(channel);
    },
  };
};

/** The planning's channel, as before. */
export const supabaseLive: LiveFactory = supabaseLiveOn('plan');
