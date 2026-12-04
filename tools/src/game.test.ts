/**
 * The game code a step may carry (`game.ts`, and the rules of `send-mail` it re-exports), under
 * Node. No game anywhere: its answers are written out as it gives them.
 */

import { deepStrictEqual, strictEqual } from 'node:assert/strict';
import { test } from 'node:test';

import { fillGameCode, formatGameNumber, gameLinkFor, knownGameCode, lacksGameCode, previewGameCode, readGameAnswer, stepUsesGameCode } from './game.js';
import { gameSettings } from '../../supabase/functions/send-mail/game.js';

test('a number reads in groups of three', () => {
  strictEqual(formatGameNumber('123456789012'), '123 456 789 012');
  strictEqual(formatGameNumber('1234'), '123 4');
});

test('the link fills the number and the address, encoded, and an empty model gives no link', () => {
  strictEqual(
    gameLinkFor(' https://jeu.example/#numero={numero}&email={email} ', '123456789012', 'léa+loto@example.org'),
    'https://jeu.example/#numero=123456789012&email=l%C3%A9a%2Bloto%40example.org',
  );
  strictEqual(gameLinkFor('', '1', 'a@b.c'), '');
});

test('both blanks are filled wherever they are, and nothing else is touched', () => {
  strictEqual(
    fillGameCode('N° {numero_jeu}, encore {numero_jeu} : {lien_jeu} {prenom}', '123456789012', 'https://x'),
    'N° 123 456 789 012, encore 123 456 789 012 : https://x {prenom}',
  );
});

test("the game's answers: a number, or a sentence saying no mail left", () => {
  deepStrictEqual(readGameAnswer(200, '{"ok":true,"email":"a@b.fr","numero":"123456789012","nouveau":false,"concours":1}'), {
    ok: true, numero: '123456789012', email: 'a@b.fr', isNew: false,
  });
  const refused = (status: number, raw: string): string => {
    const a = readGameAnswer(status, raw);
    return a.ok ? '' : a.error;
  };
  strictEqual(refused(200, '{"ok":false,"error":"email"}').startsWith('Le jeu refuse cette adresse'), true);
  strictEqual(refused(403, '{"ok":false,"error":"cle"}').includes('GAME_API_KEY'), true);
  strictEqual(refused(503, '{"ok":false,"error":"fermee"}').includes("n'accepte pas"), true);
  strictEqual(refused(502, '<html>Bad gateway</html>').includes('HTTP 502'), true);
  strictEqual(readGameAnswer(200, '{"ok":true,"numero":"12ab"}').ok, false, 'not a number');
});

test('the secrets: both needed, named when missing', () => {
  deepStrictEqual(gameSettings(() => undefined), { missing: ['GAME_API_URL', 'GAME_API_KEY'] });
  deepStrictEqual(gameSettings((n) => (n === 'GAME_API_URL' ? ' https://g ' : 'k')), { url: 'https://g', key: 'k' });
});

test('a preview shows the number of this very address, or says it comes at the sending', () => {
  const mail = { to: 'lea@example.org', subject: 'Ton numéro', body: '{numero_jeu}\n{lien_jeu}', empty: [] };
  const codes = [
    { email: 'Lea@Example.org', numero: '111222333444', link: '', stepKey: 'jeu' },
    { email: 'old@example.org', numero: '999999999999', link: '', stepKey: 'jeu' },
  ];
  const known = knownGameCode(codes, mail.to);
  strictEqual(known?.numero, '111222333444', 'the case of an address does not matter');
  strictEqual(knownGameCode(codes, 'new@example.org'), null, 'a corrected address has no number yet');
  strictEqual(previewGameCode(mail, 'https://j/#n={numero}', mail.to, known).body, '111 222 333 444\nhttps://j/#n=111222333444');
  const pending = previewGameCode(mail, 'https://j/#n={numero}', mail.to, null).body;
  strictEqual(pending.includes('{numero_jeu}') || pending.includes('{lien_jeu}'), false);
  strictEqual(pending.includes("à l'envoi"), true);
  const noGame = { ...mail, body: 'Bonjour' };
  strictEqual(previewGameCode(noGame, '', mail.to, null), noGame);
});

test('the mail as the window shows it still gets its number at the sending (2026-11-20)', () => {
  // The confirmation window hands over the preview, where the blanks read « à l'envoi ».
  const mail = { to: 'a@b.fr', subject: 'Ton code', body: 'N° {numero_jeu}\n{lien_jeu}' };
  const shown = previewGameCode(mail, 'https://j/#n={numero}', mail.to, null);
  strictEqual(lacksGameCode(shown.body), true);
  const sent = fillGameCode(shown.body, '111222333444', 'https://j/#n=111222333444');
  strictEqual(sent, 'N° 111 222 333 444\nhttps://j/#n=111222333444');
  strictEqual(lacksGameCode(sent), false);
  strictEqual(lacksGameCode('Bonjour'), false);
});

test('a step needs the game when any of its texts holds a blank of it', () => {
  const base = { subject: 'S', body: 'B', placedOnly: false, minRequestedHours: 0, reply: 'aucune' as const, question: '' };
  strictEqual(stepUsesGameCode(base), false);
  strictEqual(stepUsesGameCode({ ...base, variants: [{ audiences: ['orga'], subject: 'S', body: '{lien_jeu}' }] }), true);
});
