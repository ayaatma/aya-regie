import assert from 'node:assert/strict';
import test from 'node:test';

import { rankOf, sortOf } from '../budget/budgetStore.ts';
import { backgroundSkips, isTypingTarget, modalOpen } from './keyGuard.ts';

const el = (tagName: string, isContentEditable = false, inside = false) =>
  ({ tagName, isContentEditable, closest: (s: string) => (inside && s.includes('contenteditable') ? {} : null) }) as unknown as EventTarget;

test('a text zone of any kind keeps its keys, the conduite editor included', () => {
  assert.equal(isTypingTarget(el('INPUT')), true);
  assert.equal(isTypingTarget(el('TEXTAREA')), true);
  assert.equal(isTypingTarget(el('SELECT')), true);
  assert.equal(isTypingTarget(el('DIV', true)), true, 'the TipTap editor');
  assert.equal(isTypingTarget(el('P', false, true)), true, 'a paragraph inside it');
  assert.equal(isTypingTarget(el('DIV')), false);
  assert.equal(isTypingTarget(null), false);
  assert.equal(modalOpen(), false, 'no document, no window open');
  assert.equal(backgroundSkips({ target: el('DIV', true) } as unknown as Event), true);
  assert.equal(backgroundSkips({ target: el('BUTTON') } as unknown as Event), false);
});

test('a rank between two lines is written rounded, read exact (« 1.01 » was refused)', () => {
  assert.equal(sortOf({ sort: 1.01 }), 1);
  assert.equal(Number.isInteger(sortOf({ sort: 7.03 })), true);
  assert.equal(rankOf({ sort: 1.01 }), 1.01);
  assert.equal(sortOf({}), 0);
  assert.equal(sortOf(null), 0);
});
