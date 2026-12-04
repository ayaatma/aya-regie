/**
 * Runs first, before any screen reads its code: the codes an old address's bridge carried in the
 * fragment (`#aya-bascule=`) are stored here, and the fragment leaves the address bar at once so a
 * code never sits in the history. See `@engine/move.ts`, 2026-11-20.
 */

import { CARRY_PARAM, adoptCarried } from '@engine/carry.ts';

if (typeof window !== 'undefined' && window.location.hash.startsWith(`#${CARRY_PARAM}=`)) {
  try {
    adoptCarried(window.location.hash, window.localStorage);
  } catch {
    // Storage refused (private window): the person types their code once, nothing worse.
  }
  const { pathname, search } = window.location;
  window.history.replaceState(window.history.state, '', `${pathname}${search}`);
}
