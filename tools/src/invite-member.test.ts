/**
 * Réglages > Accès, 2026-11-17: what `invite-member` accepts, and how it words a refusal.
 */

import { deepStrictEqual, strictEqual } from 'node:assert/strict';
import { test } from 'node:test';

import { parseInvite, refusalMessage } from '../../supabase/functions/invite-member/core.js';

const EVENT = '10b1f73c-6fd3-49c1-8e59-20e468372d2c';

test('a well formed invitation is read, the address lowered and trimmed', () => {
  deepStrictEqual(parseInvite({ eventId: EVENT, email: '  Marie@Exemple.FR ', role: 'regie', redirectTo: 'https://planning.example.org/' }), {
    eventId: EVENT,
    email: 'marie@exemple.fr',
    role: 'regie',
    redirectTo: 'https://planning.example.org/',
  });
});

test('every malformed field is refused with a French sentence', () => {
  strictEqual(parseInvite(null), 'Corps JSON { eventId, email, role } attendu.');
  strictEqual(parseInvite({ eventId: 'x', email: 'a@b.fr', role: 'regie' }), 'Événement inconnu.');
  strictEqual(parseInvite({ eventId: EVENT, email: 'Marie Dupont', role: 'regie' }), "Cette adresse email n'a pas l'air valide.");
  strictEqual(parseInvite({ eventId: EVENT, email: 'a@b.fr', role: 'tresorerie' }), 'Rôle inconnu.');
  strictEqual(parseInvite({ eventId: EVENT, email: 'a@b.fr', role: 'admin', redirectTo: 'javascript:alert(1)' }), 'Adresse de retour invalide.');
});

test('the database refusal of a non-admin reads as one', () => {
  strictEqual(
    refusalMessage("add_event_member: la gestion des accès est réservée à l'administration de l'événement"),
    "Inviter quelqu'un est réservé à l'administration de l'événement.",
  );
  strictEqual(refusalMessage('autre chose'), 'Invitation impossible : autre chose');
});
