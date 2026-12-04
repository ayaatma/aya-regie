/**
 * Le code de jeu, 2026-10-25: a step of the follow-up may carry a number a partner game hands out
 * per address (a game written for an event), and the link that
 * opens the game with it already typed in.
 *
 * WHY THE SERVER ASKS, NOT THE BROWSER. The game gives a number to whoever holds its key, and the
 * key must never reach a browser: the tool is public, its code readable by anybody. So `send-mail`
 * asks the game (secrets GAME_API_URL, GAME_API_KEY) at the moment it sends, WITH THE ADDRESS THE
 * MAIL GOES TO, since the game only accepts the number together with that very address. The
 * browser leaves `{numero_jeu}` and `{lien_jeu}` in the text it hands over, and they are filled here.
 *
 * ASKING TWICE IS HARMLESS. The game gives the same number again to an address it already knows
 * (`nouveau: false`), so a sending stopped halfway, a reminder or a resend never makes two.
 *
 * PURE ON PURPOSE, like `core.ts`, and shared with the browser (`tools/src/game.ts` re-exports it)
 * so that a preview and a test are filled exactly as the real mail is.
 */

export const GAME_NUMBER_TOKEN = '{numero_jeu}';
export const GAME_LINK_TOKEN = '{lien_jeu}';

/** Whether a text needs a game number. */
export const usesGameCode = (text: string): boolean => text.includes(GAME_NUMBER_TOKEN) || text.includes(GAME_LINK_TOKEN);

/** « 123 456 789 012 »: in groups of three, the way the player reads it. They may type it either way. */
export const formatGameNumber = (numero: string): string => numero.replace(/(\d{3})(?=\d)/g, '$1 ');

/**
 * The personal link, from the step's model: `{numero}` and `{email}` replaced, for example
 * `https://jeu.example.org/#numero={numero}&email={email}`: after the `#`, neither
 * the address nor the number is ever sent to the game's server, so neither lands in its logs.
 * An empty model gives an empty link.
 */
export function gameLinkFor(model: string, numero: string, email: string): string {
  const trimmed = model.trim();
  if (trimmed === '') return '';
  return trimmed.replaceAll('{numero}', encodeURIComponent(numero)).replaceAll('{email}', encodeURIComponent(email));
}

/**
 * The words a preview shows in place of a number not given yet (`previewGameCode`). They live here
 * because the server fills them too: the window of a sending hands over the mail AS SHOWN, and
 * until 2026-11-20 these words left as they were, number and link missing (see fillGameCode).
 */
export const PENDING_GAME_NUMBER = "[numéro donné par le jeu à l'envoi]";
export const PENDING_GAME_LINK = "[lien personnel du jeu, à l'envoi]";

/** Whether a sent text still holds a blank or the preview's words for one: it left without its number. */
export const lacksGameCode = (text: string): boolean =>
  usesGameCode(text) || text.includes(PENDING_GAME_NUMBER) || text.includes(PENDING_GAME_LINK);

/**
 * Both blanks filled; any other text untouched. The preview's words count as the blanks
 * (2026-11-20): the confirmation window sends the mail it shows, edited or not, and what it shows
 * holds those words where the number goes. Filling them here means no path can lose the number.
 */
export function fillGameCode(text: string, numero: string, link: string): string {
  return text
    .replaceAll(GAME_NUMBER_TOKEN, formatGameNumber(numero))
    .replaceAll(PENDING_GAME_NUMBER, formatGameNumber(numero))
    .replaceAll(GAME_LINK_TOKEN, link)
    .replaceAll(PENDING_GAME_LINK, link);
}

/** The game's answer, or why there is none, in a sentence a régisseur can act on. */
export type GameAnswer = { ok: true; numero: string; email: string; isNew: boolean } | { ok: false; error: string };

/** Reads what the game answered to `{action: 'ajouter', email}`. */
export function readGameAnswer(status: number, raw: string): GameAnswer {
  let j: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object') j = parsed as Record<string, unknown>;
  } catch {
    // Not JSON: said below with the status.
  }
  const code = typeof j.error === 'string' ? j.error : '';
  if (j.ok === true && typeof j.numero === 'string' && /^\d{6,20}$/.test(j.numero)) {
    return { ok: true, numero: j.numero, email: typeof j.email === 'string' ? j.email : '', isNew: j.nouveau === true };
  }
  if (code === 'email') return { ok: false, error: "Le jeu refuse cette adresse e-mail: aucun numéro créé, aucun mail envoyé." };
  if (status === 403 || code === 'cle') return { ok: false, error: 'Le jeu refuse la clé (secret GAME_API_KEY): aucun mail envoyé.' };
  if (status === 503 || code === 'fermee') return { ok: false, error: "Le jeu n'accepte pas d'inscription pour l'instant (aucune clé en place de son côté): aucun mail envoyé." };
  return { ok: false, error: `Le jeu n'a pas donné de numéro (${code || `HTTP ${status}`}): aucun mail envoyé.` };
}

/** The game's address and key, from the function's secrets, or the names of what is missing. */
export function gameSettings(env: (name: string) => string | undefined): { url: string; key: string } | { missing: string[] } {
  const get = (name: string): string => (env(name) ?? '').trim();
  const missing = ['GAME_API_URL', 'GAME_API_KEY'].filter((n) => get(n) === '');
  return missing.length > 0 ? { missing } : { url: get('GAME_API_URL'), key: get('GAME_API_KEY') };
}
