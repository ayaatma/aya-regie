/**
 * The short name a person is shown under, wherever the whole name does not fit.
 *
 * THE RULE SINCE 2026-11-02, as the régisseur stated it: the nickname alone when there is one,
 * the first name alone otherwise. Only when somebody else goes by the same name, « à 1 caractère
 * près » (Nicola, Nicolas and Nikola count as one name), does the label gain the surname's
 * initial and a full stop: « Nicolas F. ». The same rule for every box of the grids, bénévole,
 * Staff, responsable or a box across two créneaux, since all of them read this one function.
 * Before that date every label carried an initial, « Marie D. », whether it separated anybody or
 * not.
 *
 * FIRST, "Marie D." is not a name when there are two of them. Two Marie whose surnames both
 * start with a D read as one person on the grid, and a régisseur reassigning "Marie D." at two
 * in the morning has no way to tell which one they just moved. So the surname is cut at the
 * shortest prefix that tells this person apart from everybody else who shares their given name:
 * one letter when nothing collides, two or three when something does. Only the people who
 * actually collide grow, and they grow only as far as they must.
 *
 * SECOND, a fair number of people go by something other than the name on their registration.
 * The form asks for it, "Surnom (si tu préfères qu'on t'appelle par celui-ci)", and the answer
 * is what their team will call them on the night. When it is filled in it replaces the first
 * name here, and only here: the legal name still goes on the welcome desk's list, the exports
 * and everything the association has to be able to check a person against.
 *
 * THE COLLISION UNIVERSE IS EVERY PERSON THE TOOL KNOWS, volunteers and pole organisers together,
 * because both are named on the same screens and the whole point is that one label means one
 * human. Somebody recorded twice, a organiser who also signed up as a volunteer, is folded into one
 * person first by the identity rule, or they would push their own surname longer for no reason.
 */

/** Everything this file needs about a person, satisfied by both `Volunteer` and `Organiser`. */
export interface DisplayPerson {
  firstName: string;
  lastName: string;
  /** The form's "Surnom"; on a Staff or a Responsable since 2026-10-25 (`Organiser.nickname`). */
  nickname?: string;
  /** False when the person said the nickname does not matter to them: the first name is used. */
  nicknameMatters?: boolean | null;
  email?: string;
}

/**
 * Case and accents removed, character positions kept.
 *
 * Deliberately not `normalise` from `text.ts`, which also collapses punctuation and spaces: that
 * one is for matching a typed name, and its output no longer lines up index by index with what
 * it was given. Here the fold decides where to cut a surname that is then displayed as typed, so
 * "Étienne" must fold to seven characters and not to six.
 */
const fold = (value: string): string =>
  value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** What replaces the first name when it is answered. */
const given = (person: DisplayPerson): string => {
  const nickname = (person.nickname ?? '').trim();
  return nickname !== '' && person.nicknameMatters !== false ? nickname : person.firstName.trim();
};

/**
 * The box's label with the whole surname, 2026-10-26: « Titi Dubois » where the grid draws
 * « Titi D. ». For the planning's right-hand pane, which has the width the boxes have not, and
 * where the régisseur asked to recognise the person of a box under the same given name.
 */
export const fullLabel = (person: DisplayPerson): string =>
  `${given(person)} ${person.lastName.trim()}`.trim();

/**
 * Two records are the same person when they share an e-mail address, and otherwise when they
 * share a name. Same rule as `volunteerIdentity` and `organiserIdentity`, on the registered name
 * rather than on the nickname: a surname does not stop being somebody's because they go by Titi.
 */
const identity = (person: DisplayPerson): string => {
  const email = (person.email ?? '').trim();
  if (email !== '') return `mail:${fold(email)}`;
  return `nom:${fold(person.firstName.trim())} ${fold(person.lastName.trim())}`;
};

/**
 * One short label per person, in the order they were given.
 *
 * Two people the tool cannot tell apart, the same given name and the same surname, both come
 * back under their whole name. Nothing is invented to separate them: an index number on a grid
 * box would say something about a person that is not true, and the régisseur reading two
 * identical labels can at least see that there are two.
 */
export function shortNames(people: readonly DisplayPerson[]): string[] {
  interface Entry {
    given: string;
    family: string;
    /** Folded surname, for the comparisons. */
    key: string;
  }

  const byIdentity = new Map<string, Entry>();
  const identities = people.map((person) => {
    const id = identity(person);
    if (!byIdentity.has(id)) {
      const family = person.lastName.trim();
      byIdentity.set(id, { given: given(person), family, key: fold(family) });
    }
    return id;
  });

  // Everyone whose given name is the same one « à 1 caractère près », transitively: Nikola and
  // Nicolas are two letters apart, and still one group through Nicola (the régisseur's example).
  const entries = [...byIdentity.values()];
  const groupOf = similarGroups(entries.map((e) => fold(e.given)));
  const rivals = new Map<number, Entry[]>();
  entries.forEach((entry, i) => rivals.set(groupOf[i]!, [...(rivals.get(groupOf[i]!) ?? []), entry]));
  const groupOfEntry = new Map(entries.map((entry, i) => [entry, groupOf[i]!]));

  const labelled = new Map<string, string>();
  for (const [id, entry] of byIdentity) {
    const others = (rivals.get(groupOfEntry.get(entry)!) ?? []).filter((other) => other !== entry);
    // Nobody else answers to that name: the name alone, « Titi ».
    if (entry.family === '' || others.length === 0) {
      labelled.set(id, entry.given);
      continue;
    }

    /*
     * The shortest cut that separates this surname from every other one in the group. Growing
     * each person only as far as their own rivals require is what keeps a lone "Marie D." short
     * when a third Marie turns up with a surname nothing like theirs.
     *
     * Two people whose cuts come out different lengths still read as different labels: a cut of
     * one only survives when nobody else in the group starts with that letter at all.
     */
    let cut = entry.key.length;
    for (let n = 1; n <= entry.key.length; n++) {
      const mine = entry.key.slice(0, n);
      if (others.every((other) => other.key.slice(0, n) !== mine)) {
        cut = n;
        break;
      }
    }

    labelled.set(
      id,
      cut >= entry.family.length
        ? `${entry.given} ${entry.family}`
        : `${entry.given} ${entry.family.slice(0, cut)}.`,
    );
  }

  return identities.map((id) => labelled.get(id) ?? '');
}

/** Levenshtein distance at most one: one letter changed, added or removed. */
export function withinOneEdit(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  let i = 0;
  while (i < short.length && short[i] === long[i]) i++;
  if (short.length === long.length) return short.slice(i + 1) === long.slice(i + 1);
  return short.slice(i) === long.slice(i + 1);
}

/** A group number per name: names one edit apart share it, and so does everything chained to them. */
function similarGroups(names: readonly string[]): number[] {
  const parent = names.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      if (withinOneEdit(names[i]!, names[j]!)) parent[find(i)] = find(j);
    }
  }
  return names.map((_, i) => find(i));
}
