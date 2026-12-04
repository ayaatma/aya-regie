/**
 * The pure core of the `send-mail` Edge Function (`supabase/functions/send-mail/core.ts`), under
 * Node. No mail server anywhere.
 */

import { deepStrictEqual, strictEqual, throws } from 'node:assert/strict';
import { test } from 'node:test';

import { explainSmtpError, gameRow, logRow, parseGameCodeRequest, parseSendRequest, smtpSettings } from '../../supabase/functions/send-mail/core.js';

const ok = {
  eventId: '0b6c1f9e-3f1a-4c55-9a3e-1d2b3c4d5e6f',
  personKind: 'benevole',
  personKey: 'lea-martin',
  to: ' lea@example.org ',
  subject: 'Loto : validée',
  body: 'Bonjour Léa',
  reason: 'renvoi',
};

test('a well-formed request is read, trimmed, and keeps its reason', () => {
  const r = parseSendRequest(ok);
  strictEqual(r.to, 'lea@example.org');
  strictEqual(r.reason, 'renvoi');
  strictEqual(parseSendRequest({ ...ok, reason: 'autre' }).reason, 'validation');
  strictEqual(r.stepKey, '');
});

test('a step of the follow-up names its step, and carries the planning it sent', () => {
  const r = parseSendRequest({ ...ok, reason: 'etape', stepKey: 'planning', planning: '- samedi 20 mars' });
  strictEqual(r.reason, 'etape');
  const row = logRow(r, 'envoye', '');
  strictEqual(row.step_key, 'planning');
  strictEqual(row.planning, '- samedi 20 mars');
  throws(() => parseSendRequest({ ...ok, reason: 'relance' }), /Étape/);
  strictEqual(parseSendRequest({ ...ok, reason: 'test' }).reason, 'test', 'a test needs no step');
});

test('what could smuggle a header or reach nobody is refused before any network', () => {
  throws(() => parseSendRequest(null), /JSON/);
  throws(() => parseSendRequest({ ...ok, eventId: 'x' }), /événement/);
  throws(() => parseSendRequest({ ...ok, personKind: 'invite' }), /Type/);
  throws(() => parseSendRequest({ ...ok, to: 'lea@example.org, bcc@evil.example' }), /adresse/);
  throws(() => parseSendRequest({ ...ok, to: 'pas une adresse' }), /adresse/);
  throws(() => parseSendRequest({ ...ok, subject: 'Salut\nBcc: x@y.z' }), /seule ligne/);
  throws(() => parseSendRequest({ ...ok, body: '   ' }), /vide/);
});

test('the mailbox settings say which secret is missing, and default to 465 and the mailbox as sender', () => {
  deepStrictEqual(smtpSettings(() => undefined), { missing: ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASSWORD'] });
  const env: Record<string, string> = { SMTP_HOST: 'ssl0.ovh.net', SMTP_USER: 'contact@example.org', SMTP_PASSWORD: ' p w ' };
  const s = smtpSettings((n) => env[n]);
  if ('missing' in s) throw new Error('settings expected');
  strictEqual(s.port, 465);
  strictEqual(s.from, 'contact@example.org');
  // A password is taken as typed, spaces included.
  strictEqual(s.password, ' p w ');
});

test('a mail server refusal becomes a sentence, with the raw text kept', () => {
  const auth = explainSmtpError(Object.assign(new Error('Invalid login: 535 5.7.8 Authentication failed'), { responseCode: 535 }));
  strictEqual(auth.startsWith("Le serveur de mail refuse l'identifiant"), true);
  strictEqual(auth.includes('535 5.7.8'), true);
  strictEqual(explainSmtpError(new Error('getaddrinfo ENOTFOUND ssl0.ovh.ne')).startsWith('Le serveur de mail ne répond pas'), true);
});

test('the log row names the person by kind and key, whatever the outcome', () => {
  const row = logRow(parseSendRequest(ok), 'echec', 'refusé');
  strictEqual(row.person_kind, 'benevole');
  strictEqual(row.person_key, 'lea-martin');
  strictEqual(row.outcome, 'echec');
  strictEqual(row.error, 'refusé');
});

test('a cancellation is recorded as one, not as a validation (2026-10-25)', () => {
  strictEqual(parseSendRequest({ ...ok, reason: 'annulation' }).reason, 'annulation');
});

test('a game code is asked with the link model, never by a test, and recorded for the address mailed', () => {
  strictEqual(parseSendRequest(ok).game, null);
  const r = parseSendRequest({ ...ok, reason: 'etape', stepKey: 'jeu', game: { link: ' https://jeu.example/#n={numero} ' } });
  deepStrictEqual(r.game, { link: 'https://jeu.example/#n={numero}' });
  deepStrictEqual(parseSendRequest({ ...ok, reason: 'etape', stepKey: 'jeu', game: {} }).game, { link: '' });
  throws(() => parseSendRequest({ ...ok, reason: 'test', game: { link: '' } }), /test/);
  throws(() => parseSendRequest({ ...ok, reason: 'etape', stepKey: 'jeu', game: { link: 'javascript:alert(1)' } }), /https/);
  throws(() => parseSendRequest({ ...ok, reason: 'etape', stepKey: 'jeu', game: 'oui' }), /jeu/);
  deepStrictEqual(gameRow(r, '123456789012', 'https://jeu.example/#n=123456789012'), {
    event_id: ok.eventId, person_kind: 'benevole', person_key: 'lea-martin', email: 'lea@example.org',
    numero: '123456789012', link: 'https://jeu.example/#n=123456789012', step_key: 'jeu',
  });
});

// ---------------------------------------------------------------------------
// The event's own sending address, 2026-11-02 (account.ts)
// ---------------------------------------------------------------------------

import assert from 'node:assert/strict';
import { dnsAdvice, openPassword, parseAccount, publicAccount, sealPassword } from '../../supabase/functions/send-mail/account.js';

test('a sending address password goes in sealed and comes out the same, and not with another key', async () => {
  const sealed = await sealPassword('the-service-role-key', 'mot de passe é!');
  assert.notEqual(sealed.cipher, '');
  assert.ok(!sealed.cipher.includes('mot de passe'), 'jamais en clair');
  assert.equal(await openPassword('the-service-role-key', sealed.cipher, sealed.iv), 'mot de passe é!');
  await assert.rejects(openPassword('another-key', sealed.cipher, sealed.iv), /ne peut plus être lu/);
});

test('a sending address is checked before anything is written, in French', () => {
  const ok = parseAccount({ host: 'SSL0.ovh.net', port: '465', user: 'planning@exemple.fr', from: '', fromName: 'Aya', replyTo: '' });
  assert.equal(ok.host, 'ssl0.ovh.net');
  assert.equal(ok.from, 'planning@exemple.fr', "l'adresse d'envoi est la boîte par défaut");
  assert.throws(() => parseAccount({ host: 'pas un serveur', user: 'x' }), /serveur SMTP/);
  assert.throws(() => parseAccount({ host: 'smtp.gmail.com', user: 'x@gmail.com', fromName: 'A\nBcc: y' }), /une ligne/);
  const shown = publicAccount({ host: 'h.fr', port: 465, user_name: 'u', from_address: 'u@h.fr', password_cipher: 'abc', password_iv: 'x' });
  assert.equal(shown?.passwordSet, true);
  assert.ok(!JSON.stringify(shown).includes('abc'), 'le chiffré ne sort pas non plus');
});

test('the sender domain gets advice for a missing SPF include, DKIM and DMARC', () => {
  const none = dnsAdvice('asso.fr', 'ssl0.ovh.net', new Map());
  assert.deepEqual(none.map((c) => c.ok), [false, null, false]);
  assert.match(none[0]!.advice, /include:mx\.ovh\.com/);
  const good = dnsAdvice(
    'asso.fr',
    'ssl0.ovh.net',
    new Map([
      ['asso.fr', ['v=spf1 include:mx.ovh.com ~all']],
      ['ovhmo-selector-1._domainkey.asso.fr', ['v=DKIM1; k=rsa; p=MIGf']],
      ['_dmarc.asso.fr', ['v=DMARC1; p=none;']],
    ]),
  );
  assert.deepEqual(good.map((c) => c.ok), [true, true, true]);
  const wrong = dnsAdvice('asso.fr', 'smtp.gmail.com', new Map([['asso.fr', ['v=spf1 include:mx.ovh.com ~all']]]));
  assert.match(wrong[0]!.advice, /_spf\.google\.com/);
  assert.ok(dnsAdvice('gmail.com', 'smtp.gmail.com', new Map()).every((c) => c.ok), 'une boîte Gmail est gérée par Google');
});

test('a game number asked for the preview names a person, an address and a step (2026-11-21)', () => {
  const ask = {
    action: 'game-code', eventId: '11111111-2222-3333-4444-555555555555', personKind: 'benevole', personKey: 'v1',
    to: ' lea@example.org ', stepKey: 'jeu', link: 'https://j/#n={numero}',
  };
  const r = parseGameCodeRequest(ask);
  strictEqual(r.to, 'lea@example.org');
  strictEqual(r.stepKey, 'jeu');
  deepStrictEqual(gameRow(r, '111222333444', 'https://j/#n=111222333444').step_key, 'jeu');
  throws(() => parseGameCodeRequest({ ...ask, personKind: 'public' }), /Type/);
  throws(() => parseGameCodeRequest({ ...ask, stepKey: '' }), /Étape/);
  throws(() => parseGameCodeRequest({ ...ask, to: 'a@b.fr, c@d.fr' }), /adresse/);
  throws(() => parseGameCodeRequest({ ...ask, link: 'http://j' }), /https/);
});
