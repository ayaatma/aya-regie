import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { insertOrder, seal, unseal, type BackupContent } from './backup.js';

const content: BackupContent = {
  format: 1,
  takenAt: '2026-11-17T12:00:00.000Z',
  source: 'exemple.invalid',
  tables: { 'public.event': [{ id: 'e1', name: 'Fête' }], 'public.pole': [] },
  users: [{ id: 'u1', email: 'a@exemple.invalid' }],
  migration: 69,
};
const phrase = 'une phrase de passe assez longue';

test('a sealed backup opens with its passphrase, whole', () => {
  assert.deepEqual(unseal(seal(content, phrase), phrase), content);
});

test('the wrong passphrase and a flipped bit are both refused', () => {
  const file = seal(content, phrase);
  assert.throws(() => unseal(file, 'une autre phrase assez longue'), /Phrase de passe incorrecte/);
  const altered = Buffer.from(file);
  altered[altered.length - 1]! ^= 1;
  assert.throws(() => unseal(altered, phrase), /Phrase de passe incorrecte/);
});

test('a short passphrase is refused before anything is written', () => {
  assert.throws(() => seal(content, 'court'), /au moins 16/);
});

test('two backups of the same rows never share a salt or a nonce', () => {
  assert.notDeepEqual(seal(content, phrase).subarray(6, 34), seal(content, phrase).subarray(6, 34));
});

test('tables come after the tables they reference, self references aside', () => {
  const edges = new Map([
    ['public.assignment', ['public.shift', 'public.volunteer']],
    ['public.shift', ['public.pole']],
    ['public.pole', ['public.event', 'public.pole']],
    ['public.volunteer', ['public.event']],
  ]);
  const order = insertOrder(['public.assignment', 'public.shift', 'public.pole', 'public.volunteer', 'public.event'], edges);
  for (const [child, parents] of edges) {
    for (const parent of parents) if (parent !== child) assert.ok(order.indexOf(parent) < order.indexOf(child), `${parent} avant ${child}`);
  }
});

test('a cycle between two tables is refused by name', () => {
  assert.throws(() => insertOrder(['public.a', 'public.b'], new Map([['public.a', ['public.b']], ['public.b', ['public.a']]])), /circulaires/);
});
