// Life: what one element does over time (RFC 002, §Life).
//
// A life is a term: plain data built from two atoms and two operations.
// Its meaning is a duration and a set of keyed, timed contributions
// (`meaning`). Two lives are equal when their meanings are; the term is
// only how one was written down. Times here are in growth units.

/** What a contribution is to, and from which cause. Two sources may contribute to one property. */
export interface Key {
  readonly property: string
  readonly source: string
}

export type Life =
  /** Nothing changes for `duration`. */
  | { readonly kind: 'pause'; readonly duration: number }
  /** One property goes from `from` to `to`, linearly, over `duration`. */
  | { readonly kind: 'change'; readonly key: Key; readonly duration: number; readonly from: number; readonly to: number }
  | { readonly kind: 'sequential'; readonly first: Life; readonly second: Life }
  | { readonly kind: 'concurrent'; readonly left: Life; readonly right: Life }

/** One timed change to one key. Its value is `from` before `start` and `to` from `start + duration` on. */
export interface Contribution {
  readonly key: Key
  readonly start: number
  readonly duration: number
  readonly from: number
  readonly to: number
}

/**
 * The meaning of a life. `contributions` is a set, held in one canonical
 * order with no duplicates, so two meanings are equal exactly when they
 * are structurally equal.
 */
export interface LifeMeaning {
  readonly duration: number
  readonly contributions: readonly Contribution[]
}

function checkDuration(duration: number): void {
  if (!(duration >= 0) || !Number.isFinite(duration)) {
    throw new RangeError(`a duration is finite and not negative, got ${duration}`)
  }
}

export function pause(duration: number): Life {
  checkDuration(duration)
  return { kind: 'pause', duration }
}

export function change(key: Key, duration: number, from: number, to: number): Life {
  checkDuration(duration)
  return { kind: 'change', key, duration, from, to }
}

/** Duration 0, no contributions: the identity of both operations. */
export const instant: Life = pause(0)

/** `a · b`: `b` after `a`. */
export function sequential(first: Life, second: Life): Life {
  return { kind: 'sequential', first, second }
}

/** `a + b`: both from the same start. */
export function concurrent(left: Life, right: Life): Life {
  return { kind: 'concurrent', left, right }
}

function compareContributions(a: Contribution, b: Contribution): number {
  if (a.key.property !== b.key.property) return a.key.property < b.key.property ? -1 : 1
  if (a.key.source !== b.key.source) return a.key.source < b.key.source ? -1 : 1
  return a.start - b.start || a.duration - b.duration || a.from - b.from || a.to - b.to
}

// Union of two sets of contributions. A contribution equal to another in
// every field is the same contribution, which is what makes concurrent
// idempotent (E2) and lets sequential distribute from the left (E4).
function unite(a: readonly Contribution[], b: readonly Contribution[]): Contribution[] {
  const sorted = [...a, ...b].sort(compareContributions)
  return sorted.filter((c, i) => i === 0 || compareContributions(sorted[i - 1], c) !== 0)
}

/** The meaning function for lives. */
export function meaning(life: Life): LifeMeaning {
  switch (life.kind) {
    case 'pause':
      return { duration: life.duration, contributions: [] }
    case 'change':
      return {
        duration: life.duration,
        contributions: [{ key: life.key, start: 0, duration: life.duration, from: life.from, to: life.to }],
      }
    case 'sequential': {
      const first = meaning(life.first)
      const second = meaning(life.second)
      const later = second.contributions.map((c) => ({ ...c, start: first.duration + c.start }))
      return { duration: first.duration + second.duration, contributions: unite(first.contributions, later) }
    }
    case 'concurrent': {
      const left = meaning(life.left)
      const right = meaning(life.right)
      return {
        duration: Math.max(left.duration, right.duration),
        contributions: unite(left.contributions, right.contributions),
      }
    }
  }
}

export function eqLifeMeaning(a: LifeMeaning, b: LifeMeaning): boolean {
  return (
    a.duration === b.duration &&
    a.contributions.length === b.contributions.length &&
    a.contributions.every((c, i) => compareContributions(c, b.contributions[i]) === 0)
  )
}

/** Equality of lives: equality of their meanings. */
export function eqLife(a: Life, b: Life): boolean {
  return eqLifeMeaning(meaning(a), meaning(b))
}

function sameKey(a: Key, b: Key): boolean {
  return a.property === b.property && a.source === b.source
}

/**
 * The keys that have more than one contribution. How several contributions
 * to one key combine is not defined (RFC 002, open question 1), so a life
 * with a clash can be composed and compared but not sampled. Read from the
 * meaning, so a clash is found without running the life.
 */
export function clashes(m: LifeMeaning): Key[] {
  // Contributions are in key order, so a key's contributions are adjacent:
  // report the second of each run.
  const all = m.contributions
  return all
    .filter((c, i) => i > 0 && sameKey(all[i - 1].key, c.key) && !(i > 1 && sameKey(all[i - 2].key, c.key)))
    .map((c) => c.key)
}

/**
 * When a contribution ends, for an element that started at `origin`.
 * Computed here and nowhere else, so that "has ended" means the same
 * thing to `valueAt` and to the settle time (T3).
 */
export function contributionEnd(c: Contribution, origin: number): number {
  return origin + c.start + c.duration
}

/**
 * The value of one contribution at time `t`, for an element that started
 * at `origin`. Clamped: `from` before the contribution starts, `to` once
 * it has ended.
 */
export function valueAt(c: Contribution, origin: number, t: number): number {
  const start = origin + c.start
  const end = contributionEnd(c, origin)
  if (t >= end) return c.to
  if (t < start) return c.from
  return c.from + (c.to - c.from) * ((t - start) / (end - start))
}
