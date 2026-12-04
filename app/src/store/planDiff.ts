/**
 * What changed between two plans, as a list of paths, and how to replay that list on a third.
 *
 * Built 2026-10-25 for the collaborative mode. Two régisseurs edit the same plan at once, each
 * from a working copy built on the same stored version. When the second one saves, the store has
 * moved on, and instead of asking "whose version wins" the working copy is replayed on top of
 * theirs. That needs two answers this file gives: did the two of them touch the same thing
 * (`changedPaths`, `PathSet`), and how to re-apply a change that was not made by a function
 * (`applyChanges`, for an import, an accepted batch of proposals, an undo after a merge).
 *
 * GENERIC ON PURPOSE. Nothing here knows what a volunteer is. A plan is objects, arrays of
 * objects that carry a `key`, arrays of assignments that are identified by the volunteer and the
 * créneau, and arrays of plain values. Every array whose items can be told apart is diffed item
 * by item, so "Camille corrected Marie's phone" and "Lou corrected Marie's remark" are two
 * different paths and do not collide, and a new field on `Plan` needs nothing here.
 *
 * An array whose items cannot be told apart (two identical assignments, a doublon the engine
 * tolerates) is compared whole, which only makes the collision coarser: never wrong, just safer.
 */

/** A value that is not there. Distinct from `undefined`, which a spread can leave behind. */
export const ABSENT: unique symbol = Symbol('absent');

/** The segment naming the order of an array's items rather than one of them. */
export const ORDER = '#order';

/** One step of a path: an object field, or the identity of an array item (see `idOf`). */
export type Segment = string;

export interface Change {
  path: readonly Segment[];
  before: unknown;
  after: unknown;
  /**
   * Where an item sat, by the identity of the item just before it, so an insertion lands back
   * at the same place rather than at the end. `null` means first. Only set on array items.
   */
  beforeAnchor?: string | null;
  afterAnchor?: string | null;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** JSON with sorted keys and `undefined` dropped, so two equal values print the same. */
export function stableStringify(value: unknown): string {
  if (value === undefined || value === ABSENT) return 'undefined';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value)
    .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify((value as Record<string, unknown>)[key])}`).join(',')}}`;
}

export function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === ABSENT || b === ABSENT) return (a === ABSENT || a === undefined) && (b === ABSENT || b === undefined);
  return stableStringify(a) === stableStringify(b);
}

/**
 * How an array item is told apart from its neighbours.
 *
 * `k:` a keyed entity (volunteer, pole, créneau...), `a:` an assignment, `p:` a plain value
 * (a key in a list of keys), `j:` anything else, by its whole content.
 */
export function idOf(item: unknown): string {
  if (!isObject(item)) return `p:${JSON.stringify(item ?? null)}`;
  if (typeof item.key === 'string') return `k:${item.key}`;
  if (typeof item.volunteerKey === 'string' && typeof item.shiftKey === 'string') {
    return `a:${item.volunteerKey}|${item.shiftKey}`;
  }
  return `j:${stableStringify(item)}`;
}

/** The identities of an array's items, or null when two of them cannot be told apart. */
function idsOf(array: readonly unknown[]): string[] | null {
  const ids = array.map(idOf);
  return new Set(ids).size === ids.length ? ids : null;
}

function walk(a: unknown, b: unknown, path: Segment[], out: Change[]): void {
  if (a === b) return;
  if (isObject(a) && isObject(b)) {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const left = a[key] === undefined ? ABSENT : a[key];
      const right = b[key] === undefined ? ABSENT : b[key];
      if (left === ABSENT && right === ABSENT) continue;
      if (left === ABSENT || right === ABSENT) {
        out.push({ path: [...path, key], before: left, after: right });
      } else {
        walk(left, right, [...path, key], out);
      }
    }
    return;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    const idsA = idsOf(a);
    const idsB = idsOf(b);
    if (idsA && idsB) {
      const inA = new Map(idsA.map((id, i) => [id, i]));
      const inB = new Map(idsB.map((id, i) => [id, i]));
      idsA.forEach((id, i) => {
        if (!inB.has(id)) {
          out.push({ path: [...path, id], before: a[i], after: ABSENT, beforeAnchor: i > 0 ? idsA[i - 1] : null });
        }
      });
      idsB.forEach((id, i) => {
        const j = inA.get(id);
        if (j === undefined) {
          out.push({ path: [...path, id], before: ABSENT, after: b[i], afterAnchor: i > 0 ? idsB[i - 1] : null });
        } else {
          walk(a[j], b[i], [...path, id], out);
        }
      });
      const orderA = idsA.filter((id) => inB.has(id));
      const orderB = idsB.filter((id) => inA.has(id));
      if (orderA.some((id, i) => id !== orderB[i])) {
        out.push({ path: [...path, ORDER], before: orderA, after: orderB });
      }
      return;
    }
  }
  if (!equal(a, b)) out.push({ path, before: a, after: b });
}

/** Every change that turns `a` into `b`. Shared structure is skipped, so a small edit is cheap. */
export function diff(a: unknown, b: unknown): Change[] {
  const out: Change[] = [];
  walk(a, b, [], out);
  return out;
}

/** The changes that turn `b` back into `a`. */
export function invert(changes: readonly Change[]): Change[] {
  return [...changes].reverse().map((change) => ({
    path: change.path,
    before: change.after,
    after: change.before,
    beforeAnchor: change.afterAnchor,
    afterAnchor: change.beforeAnchor,
  }));
}

const SEP = '\u001f';

/** The paths a list of changes touches, as strings. A reorder is not a touch: it never collides. */
export function changedPaths(changes: readonly Change[]): string[] {
  return changes.filter((change) => change.path[change.path.length - 1] !== ORDER).map((change) => change.path.join(SEP));
}

/**
 * A set of touched paths, asking whether another path collides with any of them.
 *
 * Two paths collide when one contains the other: a volunteer removed collides with a correction
 * of that volunteer's phone, and the phone collides with nothing but the phone.
 */
export class PathSet {
  private readonly exact = new Set<string>();
  private readonly prefixes = new Set<string>();

  constructor(paths: Iterable<string> = []) {
    for (const path of paths) this.add(path);
  }

  add(path: string): void {
    this.exact.add(path);
    const parts = path.split(SEP);
    for (let i = 0; i <= parts.length; i++) this.prefixes.add(parts.slice(0, i).join(SEP));
  }

  addAll(paths: Iterable<string>): void {
    for (const path of paths) this.add(path);
  }

  /** The first stored path colliding with `path`, or null. */
  collides(path: string): string | null {
    if (this.prefixes.has(path)) {
      for (const stored of this.exact) if (stored === path || stored.startsWith(path + SEP)) return stored;
    }
    const parts = path.split(SEP);
    for (let i = 0; i < parts.length; i++) {
      const prefix = parts.slice(0, i).join(SEP);
      if (i > 0 && this.exact.has(prefix)) return prefix;
    }
    return null;
  }
}

/** Splits a stored path back into its segments, for a message. */
export const segmentsOf = (path: string): Segment[] => path.split(SEP);

/** The value at a path, or ABSENT. For `#order`, the identities of the array's items. */
export function getAt(root: unknown, path: readonly Segment[]): unknown {
  let node: unknown = root;
  for (const segment of path) {
    if (Array.isArray(node)) {
      if (segment === ORDER) return node.map(idOf);
      const found = node.find((item) => idOf(item) === segment);
      if (found === undefined) return ABSENT;
      node = found;
    } else if (isObject(node)) {
      if (node[segment] === undefined) return ABSENT;
      node = node[segment];
    } else {
      return ABSENT;
    }
  }
  return node;
}

class Missing extends Error {}

/** Puts the items named in `order` in that order, in the places they already occupy. */
function reorder(array: readonly unknown[], order: readonly string[]): unknown[] {
  const wanted = new Set(order);
  const byId = new Map(array.map((item) => [idOf(item), item]));
  const queue = order.filter((id) => byId.has(id));
  let next = 0;
  return array.map((item) => (wanted.has(idOf(item)) ? byId.get(queue[next++] ?? '') : item));
}

function setAt(node: unknown, path: readonly Segment[], i: number, change: Change): unknown {
  const segment = path[i] ?? '';
  const last = i === path.length - 1;
  const value = change.after;
  if (Array.isArray(node)) {
    if (segment === ORDER) return reorder(node, value as string[]);
    const index = node.findIndex((item) => idOf(item) === segment);
    if (!last) {
      if (index < 0) throw new Missing();
      const copy = [...node];
      copy[index] = setAt(node[index], path, i + 1, change);
      return copy;
    }
    if (value === ABSENT) return index < 0 ? node : node.filter((_, j) => j !== index);
    if (index >= 0) {
      const copy = [...node];
      copy[index] = value;
      return copy;
    }
    const anchor = change.afterAnchor;
    const at = anchor === null ? 0 : node.findIndex((item) => idOf(item) === anchor) + 1 || node.length;
    return [...node.slice(0, at), value, ...node.slice(at)];
  }
  if (isObject(node)) {
    if (last) {
      if (value === ABSENT) {
        const { [segment]: _gone, ...rest } = node;
        return rest;
      }
      return { ...node, [segment]: value };
    }
    if (node[segment] === undefined || node[segment] === null) throw new Missing();
    return { ...node, [segment]: setAt(node[segment], path, i + 1, change) };
  }
  throw new Missing();
}

export interface Applied<T> {
  result: T;
  /** The changes that were not applied, because the value they expected to find had moved. */
  conflicts: Change[];
}

/**
 * Replays changes on another document.
 *
 * A change is applied only where the value still is what it was when the change was made, which
 * is the three-way rule: if somebody else changed it since, the change is returned as a conflict
 * and the document keeps their value. A value already equal to the change's result is left alone
 * silently. `force` skips the check, for "Appliquer quand même"; a change whose parent no longer
 * exists is a conflict either way.
 */
export function applyChanges<T>(target: T, changes: readonly Change[], force = false): Applied<T> {
  let result: unknown = target;
  const conflicts: Change[] = [];
  for (const change of changes) {
    const isOrder = change.path[change.path.length - 1] === ORDER;
    if (!isOrder) {
      const current = getAt(result, change.path);
      if (equal(current, change.after)) continue;
      if (!force && !equal(current, change.before)) {
        conflicts.push(change);
        continue;
      }
    }
    try {
      result = change.path.length === 0 ? change.after : setAt(result, change.path, 0, change);
    } catch (error) {
      if (!(error instanceof Missing)) throw error;
      conflicts.push(change);
    }
  }
  return { result: result as T, conflicts };
}
