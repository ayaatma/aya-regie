/**
 * « Vue POV », 2026-10-26: the régisseur opens a person's own page, or the Responsable's planning,
 * in another tab, exactly as that person's code opens it.
 *
 * `&pov` ON THE LINK, AND THE TWO DOORS READ IT. Without it the tab would remember the person's
 * code in this browser (the next `/?code` opened here would land on them) and every button of
 * the page would act in their name: an answer to a follow-up, a photo, a « Signaler une erreur ».
 * With it nothing is remembered and nothing is sent, and a banner says whose page this is.
 */

export const POV_REFUSAL = "Vue POV de la régie : rien n'est envoyé au nom de cette personne.";

export const isPov = (): boolean =>
  typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('pov');

/** Relative, so it keeps the tool's own path and renders on the server too (no `window`). */
export const povUrl = (code: string): string => `?code=${encodeURIComponent(code)}&pov`;
