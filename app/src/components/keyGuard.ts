/**
 * Whether a screen's own shortcuts (arrows, Suppr, Retour arrière, Ctrl+Z, the mouse's back
 * button) must leave an event alone, 2026-12-04.
 *
 * WHY. The screens listen on the window, and used to skip only <input>, <textarea> and <select>.
 * The conduite's editor is a contenteditable (TipTap): its arrows moved the planning's cursor,
 * its Retour arrière deleted the selected box and its Ctrl+Z undid a planning change, all behind
 * the window being typed in. Two rules now hold for every screen:
 *
 * 1. a key typed in a text zone of any kind belongs to that zone;
 * 2. while a modal window is open (`aria-modal="true"`), nothing behind it reacts, whatever the
 *    target: the window is what the person is working in.
 *
 * The modal windows keep their own listeners (Échap closes them): this is only for what is behind.
 */

/** A field the person types in: input, textarea, select or a contenteditable zone. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as HTMLElement).tagName !== 'string') return false;
  const el = target as HTMLElement;
  return /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable === true || !!el.closest?.('[contenteditable="true"], [contenteditable=""]');
}

/** A modal window is open somewhere on the page. */
export function modalOpen(): boolean {
  return typeof document !== 'undefined' && document.querySelector('[aria-modal="true"]') !== null;
}

/** A screen's window-level shortcut must not act on this event. */
export function backgroundSkips(event: Event): boolean {
  return isTypingTarget(event.target) || modalOpen();
}
