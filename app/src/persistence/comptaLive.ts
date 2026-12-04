/**
 * The live channel of la compta de l'association (2026-11-24, answer 12a): who else is on it, on
 * which tab, and « I changed the compta » so the others read it again. Supabase Realtime on the
 * private topic `compta:<association id>` (migration 83: members of the association only), or a
 * BroadcastChannel between the tabs of one browser on the fixtures.
 */

import { broadcastLive, type LiveFactory } from './live.ts';
import { supabaseConfigured } from './supabaseClient.ts';
import { supabaseLiveOn } from './supabaseLive.ts';

export const comptaLive: LiveFactory = supabaseConfigured ? supabaseLiveOn('compta') : (id, handlers) => broadcastLive(`compta-${id}`, handlers);
