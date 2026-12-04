import assert from 'node:assert/strict';
import { test } from 'node:test';

import { openFailures, type MailEntry, type MailReason } from './mailStore.ts';

let id = 0;
const entry = (key: string, reason: MailReason, outcome: MailEntry['outcome'], stepKey = ''): MailEntry => ({
  id: ++id, personKind: 'benevole', personKey: key, recipient: `${key}@example.org`, subject: 'Objet',
  outcome, error: outcome === 'echec' ? 'Refusé' : '', reason, stepKey, planning: '', sentAt: '2026-11-05T10:00:00Z',
});

test('a failure names its person, newest first', () => {
  const open = openFailures([entry('b', 'etape', 'echec', 's1'), entry('a', 'validation', 'echec')]);
  assert.deepEqual(open.map((e) => e.personKey), ['b', 'a']);
});

test('a later success for the same purpose clears the failure, another purpose does not', () => {
  // Newest first, as the book holds them.
  assert.deepEqual(openFailures([entry('a', 'renvoi', 'envoye'), entry('a', 'validation', 'echec')]), []);
  assert.deepEqual(openFailures([entry('a', 'relance', 'envoye', 's1'), entry('a', 'etape', 'echec', 's1')]), []);
  assert.equal(openFailures([entry('a', 'etape', 'envoye', 's2'), entry('a', 'etape', 'echec', 's1')]).length, 1);
  assert.equal(openFailures([entry('b', 'etape', 'envoye', 's1'), entry('a', 'etape', 'echec', 's1')]).length, 1);
});

test('a failure after a success stands, and a test belongs to nobody', () => {
  assert.equal(openFailures([entry('a', 'etape', 'echec', 's1'), entry('a', 'etape', 'envoye', 's1')]).length, 1);
  assert.deepEqual(openFailures([entry('a', 'test', 'echec')]), []);
});
