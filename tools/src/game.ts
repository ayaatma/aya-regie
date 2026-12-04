/**
 * Le code de jeu, as the régisseur's browser sees it, 2026-10-25. The rules are the `send-mail`
 * function's own (`supabase/functions/send-mail/game.ts`), re-exported, so a preview and a test
 * are filled exactly as the real mail will be.
 *
 * THE BROWSER NEVER ASKS THE GAME. Only the server holds the key. So a preview shows the number
 * already given to this address when there is one, and otherwise says that the number comes when
 * the mail leaves; the mail handed to `send-mail` keeps both blanks for the server to fill.
 */

import {
  fillGameCode,
  gameLinkFor,
  GAME_LINK_TOKEN,
  GAME_NUMBER_TOKEN,
  PENDING_GAME_LINK,
  PENDING_GAME_NUMBER,
  usesGameCode,
} from '../../supabase/functions/send-mail/game.js';
import type { MailTemplate, StepMail } from './model.js';

export {
  fillGameCode,
  formatGameNumber,
  gameLinkFor,
  GAME_LINK_TOKEN,
  GAME_NUMBER_TOKEN,
  lacksGameCode,
  readGameAnswer,
  usesGameCode,
} from '../../supabase/functions/send-mail/game.js';

/** A number the game gave, as `game_code` keeps it. */
export interface GameCodeFact {
  email: string;
  numero: string;
  link: string;
  stepKey: string;
}

/** Whether any text of a step needs a game number, its variants' included. */
export const stepUsesGameCode = (mail: StepMail): boolean =>
  [mail, ...(mail.variants ?? [])].some((m) => usesGameCode(`${m.subject}${m.body}`));

/**
 * The number already given to this very address, if any: the game ties a number to an address,
 * so one given to an address since corrected is not theirs any more, and the next mail asks again.
 */
export function knownGameCode(codes: readonly GameCodeFact[], email: string): GameCodeFact | null {
  const wanted = email.trim().toLowerCase();
  return codes.find((c) => c.email.trim().toLowerCase() === wanted) ?? null;
}

const PENDING_NUMBER = PENDING_GAME_NUMBER;
const PENDING_LINK = PENDING_GAME_LINK;

/**
 * A mail as the preview and a test show it: the number known for this address, or words saying it
 * comes at the sending. Untouched when the mail holds neither blank.
 */
export function previewGameCode<T extends MailTemplate>(mail: T, linkModel: string, email: string, known: GameCodeFact | null): T {
  if (!usesGameCode(`${mail.subject}${mail.body}`)) return mail;
  if (known) {
    const link = gameLinkFor(linkModel, known.numero, email.trim());
    return { ...mail, subject: fillGameCode(mail.subject, known.numero, link), body: fillGameCode(mail.body, known.numero, link) };
  }
  const pending = (text: string): string =>
    text.replaceAll(GAME_NUMBER_TOKEN, PENDING_NUMBER).replaceAll(GAME_LINK_TOKEN, linkModel.trim() === '' ? '' : PENDING_LINK);
  return { ...mail, subject: pending(mail.subject), body: pending(mail.body) };
}

/** The two blanks a step's mail may hold besides the others, for the list under its text. */
export const GAME_PLACEHOLDERS: readonly { token: string; label: string }[] = [
  { token: GAME_NUMBER_TOKEN, label: "Numéro de jeu, donné par le jeu à l'envoi (secrets GAME_API_URL, GAME_API_KEY)" },
  { token: GAME_LINK_TOKEN, label: 'Lien personnel du jeu, numéro et adresse déjà remplis (modèle du lien ci-dessus)' },
];
