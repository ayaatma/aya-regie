/**
 * « Data changed » between tabs, outside the plan (2026-11-24, answer 12a: collaboration in Compta).
 *
 * The plan's store owns the live channel of the event. It plugs its sender here (`setDataSender`)
 * and passes what it hears to `heardData`; the Budget says what it saved (`announceData`) and
 * listens (`onHeardData`). Nothing but a topic and a first name travels: whoever hears reads the
 * rows again under row level security, as with the plan's versions.
 */

type Listener = (who: string | null) => void;

let sender: ((topic: string) => void) | null = null;
const listeners = new Map<string, Set<Listener>>();

export function setDataSender(send: ((topic: string) => void) | null): void {
  sender = send;
}

export function announceData(topic: string): void {
  sender?.(topic);
}

export function heardData(topic: string, who: string | null): void {
  for (const l of listeners.get(topic) ?? []) l(who);
}

export function onHeardData(topic: string, listener: Listener): () => void {
  const set = listeners.get(topic) ?? new Set<Listener>();
  set.add(listener);
  listeners.set(topic, set);
  return () => set.delete(listener);
}
