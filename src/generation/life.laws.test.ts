// The life laws of RFC 002 (E1 to E4), the two equations it says do not
// hold (XE1, XE2), and the properties of the life module the laws lean on.
//
// Exactness. The laws are statements about real numbers. Every duration,
// start and value generated here is a small multiple of 0.5 or a small
// integer (src/testing/arbitraries.ts), so the sums and maxima below are
// exact and every comparison is ===. Nothing here uses a tolerance.

import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  KEYS,
  arbClashFreeLife,
  arbDuration,
  arbFraction,
  arbKey,
  arbLife,
  arbPositiveDuration,
  arbValue,
  clashFree,
} from '../testing/arbitraries'
import { Counterexample, law } from '../testing/laws'
import { change, clashes, concurrent, eqLife, instant, meaning, pause, sequential, valueAt } from './life'
import type { Contribution, Key, Life } from './life'

// ---------------------------------------------------------------------
// The meaning of a life, restated from RFC 002 §Life
// ---------------------------------------------------------------------
//
// The laws are checked with the core's own equality, eqLife. On its own
// that shows only that the core agrees with itself: a `meaning` that
// dropped every contribution, or never shifted one, would still satisfy
// E1, E2 and E4. So the RFC's meaning is written out a second time here,
// by a different route, and the first two tests hold the core to it.
//
// The route: the core works from the atoms up, shifting and uniting sets
// at each operation. This works from the root down, handing each subterm
// the time it starts at, and lists one contribution per change atom. The
// list becomes a set only when two meanings are compared. The two routes
// add the same durations in different groupings, which is safe only
// because the generated durations add exactly.

/** d(life): the atoms' own durations, the sum for sequential, the maximum for concurrent. */
function durationOf(life: Life): number {
  switch (life.kind) {
    case 'pause':
    case 'change':
      return life.duration
    case 'sequential':
      return durationOf(life.first) + durationOf(life.second)
    case 'concurrent':
      return Math.max(durationOf(life.left), durationOf(life.right))
  }
}

/** One contribution for each change atom, at the start the term gives it. Repeats are kept. */
function placedChanges(life: Life, start = 0): Contribution[] {
  switch (life.kind) {
    case 'pause':
      return []
    case 'change':
      return [{ key: life.key, start, duration: life.duration, from: life.from, to: life.to }]
    case 'sequential':
      return [...placedChanges(life.first, start), ...placedChanges(life.second, start + durationOf(life.first))]
    case 'concurrent':
      return [...placedChanges(life.left, start), ...placedChanges(life.right, start)]
  }
}

const keyText = (key: Key): string => `${key.property}/${key.source}`

// A contribution as text. Two contributions are one exactly when key,
// start, duration and both values are the same, so a set of these texts
// is the RFC's set of contributions.
const contributionText = (c: Contribution): string =>
  JSON.stringify([c.key.property, c.key.source, c.start, c.duration, c.from, c.to])

const contributionSet = (contributions: readonly Contribution[]): Set<string> =>
  new Set(contributions.map(contributionText))

/** Equality of the restated meanings: the same duration and the same set of contributions. */
function sameMeaning(a: Life, b: Life): boolean {
  const inA = contributionSet(placedChanges(a))
  const inB = contributionSet(placedChanges(b))
  return durationOf(a) === durationOf(b) && inA.size === inB.size && [...inA].every((text) => inB.has(text))
}

/** The keys with more than one contribution in the restated meaning. */
function clashingKeys(life: Life): Set<string> {
  const distinct = new Map(placedChanges(life).map((c) => [contributionText(c), keyText(c.key)]))
  const counts = new Map<string, number>()
  for (const key of distinct.values()) counts.set(key, (counts.get(key) ?? 0) + 1)
  return new Set([...counts].filter(([, count]) => count > 1).map(([key]) => key))
}

// ---------------------------------------------------------------------
// Terms built from a generated life
// ---------------------------------------------------------------------

/** The same life written differently: the operands of every concurrent swapped. */
function mirror(life: Life): Life {
  switch (life.kind) {
    case 'pause':
    case 'change':
      return life
    case 'sequential':
      return sequential(mirror(life.first), mirror(life.second))
    case 'concurrent':
      return concurrent(mirror(life.right), mirror(life.left))
  }
}

type Atom = Extract<Life, { kind: 'pause' | 'change' }>

const ALTERATIONS = ['duration', 'key', 'from', 'to'] as const
type Alteration = (typeof ALTERATIONS)[number]

// One field of an atom moved to a neighbouring value. A pause has only a
// duration. The new key is another of the four generated keys, so the
// altered change can land on a contribution the life already has.
function alter(atom: Atom, how: Alteration): Life {
  if (atom.kind === 'pause') return pause(atom.duration + 0.5)
  switch (how) {
    case 'duration':
      return change(atom.key, atom.duration + 0.5, atom.from, atom.to)
    case 'key':
      return change(
        KEYS[(KEYS.findIndex((k) => keyText(k) === keyText(atom.key)) + 1) % KEYS.length],
        atom.duration,
        atom.from,
        atom.to,
      )
    case 'from':
      return change(atom.key, atom.duration, atom.from + 1, atom.to)
    case 'to':
      return change(atom.key, atom.duration, atom.from, atom.to + 1)
  }
}

function atomCount(life: Life): number {
  switch (life.kind) {
    case 'pause':
    case 'change':
      return 1
    case 'sequential':
      return atomCount(life.first) + atomCount(life.second)
    case 'concurrent':
      return atomCount(life.left) + atomCount(life.right)
  }
}

/** The term with its atom number `index` (left to right) altered. */
function alterAtom(life: Life, index: number, how: Alteration): Life {
  switch (life.kind) {
    case 'pause':
    case 'change':
      return alter(life, how)
    case 'sequential': {
      const inFirst = atomCount(life.first)
      return index < inFirst
        ? sequential(alterAtom(life.first, index, how), life.second)
        : sequential(life.first, alterAtom(life.second, index - inFirst, how))
    }
    case 'concurrent': {
      const inLeft = atomCount(life.left)
      return index < inLeft
        ? concurrent(alterAtom(life.left, index, how), life.right)
        : concurrent(life.left, alterAtom(life.right, index - inLeft, how))
    }
  }
}

// Two lives to compare. Independent draws are almost never equal, and a
// term beside itself always is, so neither would catch an equality that
// is too coarse (one that ignored `from`, say) or too fine (one that
// compared terms). A pair is therefore one of: two independent draws; a
// life and the same life written differently; a differently written life
// and a near miss, one field of one atom altered. Measured over 20 000
// pairs: 35% are equal in meaning. Of the independent draws 0.1% are, and
// of the near misses 6% (a pause lengthened beside a longer concurrent
// life changes nothing).
const arbLifePair: fc.Arbitrary<[Life, Life]> = fc.oneof(
  fc.tuple(arbLife, arbLife),
  arbLife.map((a): [Life, Life] => [a, mirror(a)]),
  fc
    .tuple(arbLife, fc.nat(), fc.constantFrom(...ALTERATIONS))
    .map(([a, n, how]): [Life, Life] => [mirror(a), alterAtom(a, n % atomCount(a), how)]),
)

/** A life that takes time. */
const arbLifeTakingTime: fc.Arbitrary<Life> = arbLife.filter((life) => durationOf(life) > 0)

const duration = (life: Life): number => meaning(life).duration
const same = (a: number, b: number): boolean => a === b
const add = (a: number, b: number): number => a + b

describe('the meaning of a life', () => {
  it('the core gives every life the meaning RFC 002 gives it', () => {
    law.holds(arbLife, (life) => {
      const m = meaning(life)
      const got = m.contributions.map(contributionText)
      expect(m.duration).toBe(durationOf(life))
      expect(new Set(got)).toEqual(contributionSet(placedChanges(life)))
      // A set: no contribution is held twice.
      expect(got).toHaveLength(new Set(got).size)
    })
  })

  it('eqLife is equality of meanings', () => {
    law.holds(arbLifePair, ([a, b]) => {
      expect(eqLife(a, b)).toBe(sameMeaning(a, b))
      expect(eqLife(b, a)).toBe(eqLife(a, b))
      expect(eqLife(a, a)).toBe(true)
    })
  })

  it('meaning is deterministic and leaves the term unchanged', () => {
    law.holds(arbLife, (life) => {
      // Two copies, made before anything is read. `untouched` is never
      // handed to `meaning`: a `meaning` that wrote to its term would
      // write the same thing to any copy it was given, and the term would
      // still equal that copy.
      const untouched = structuredClone(life)
      const copy = structuredClone(life)
      const first = meaning(life)
      expect(meaning(life)).toEqual(first)
      // A copy of the term has the same meaning: nothing depends on which
      // objects the term is made of.
      expect(meaning(copy)).toEqual(first)
      expect(life).toEqual(untouched)
    })
  })

  it('contributions are held in one order, by key and then by time and values, without duplicates', () => {
    const precedes = (a: Contribution, b: Contribution): boolean => {
      if (a.key.property !== b.key.property) return a.key.property < b.key.property
      if (a.key.source !== b.key.source) return a.key.source < b.key.source
      const x = [a.start, a.duration, a.from, a.to]
      const y = [b.start, b.duration, b.from, b.to]
      const i = x.findIndex((value, j) => value !== y[j])
      return i >= 0 && x[i] < y[i]
    }
    law.holds(arbLife, (life) => {
      const { contributions } = meaning(life)
      // Strictly ascending, which also rules out a repeat.
      contributions.slice(1).forEach((c, i) => {
        expect(precedes(contributions[i], c)).toBe(true)
      })
      // The order depends on the set and not on how the term was written,
      // so equal meanings are structurally equal.
      expect(meaning(mirror(life))).toEqual(meaning(life))
    })
  })
})

// E1 to E4 are checked over every generated term, including the 43% that
// clash. RFC 002 states them only for terms without a clash; the core's
// meaning is total (a clash is a set with two contributions to one key),
// and the laws hold for it without the restriction.
describe('life laws (RFC 002, Life)', () => {
  it('E1: sequential is associative, with identity instant', () => {
    // "instant: duration 0, no contributions."
    expect(meaning(instant)).toEqual({ duration: 0, contributions: [] })
    law.associative(arbLife, sequential, eqLife)
    law.identity(arbLife, sequential, instant, eqLife)
  })

  it('E2: concurrent is associative, commutative and idempotent, with identity instant', () => {
    law.associative(arbLife, concurrent, eqLife)
    law.commutative(arbLife, concurrent, eqLife)
    law.idempotent(arbLife, concurrent, eqLife)
    law.identity(arbLife, concurrent, instant, eqLife)
  })

  it('E3: duration is a homomorphism into (max, +)', () => {
    law.homomorphism(arbLife, duration, sequential, add, same)
    law.homomorphism(arbLife, duration, concurrent, Math.max, same)
    // The two equations alone hold for d = 0 everywhere. With the atoms'
    // durations they fix d for every term.
    law.holds(arbDuration, arbKey, arbValue, arbValue, (d, key, from, to) => {
      expect(duration(pause(d))).toBe(d)
      expect(duration(change(key, d, from, to))).toBe(d)
    })
    // instant maps to 0, the identity of +. 0 is the identity of max only
    // among durations that are not negative, so that is checked too.
    expect(duration(instant)).toBe(0)
    law.holds(arbLife, (life) => duration(life) >= 0 && Number.isFinite(duration(life)))
  })

  it('E4: sequential distributes over concurrent from the left', () => {
    // a·b + a·c holds a's contributions twice at the same starts. The law
    // holds only because those are one copy; 91% of generated lives have
    // a contribution, so a meaning that kept both would fail here.
    law.distributesFromLeft(arbLife, sequential, concurrent, eqLife)
  })

  it('XE1: sequential does not distribute over concurrent from the right', () => {
    // RFC 002's counterexample: d(a) = 1, d(b) = 2. c is one change, so
    // where each side starts it can be read from the meaning.
    const a = pause(1)
    const b = pause(2)
    const c = change({ property: 'length', source: 'growth' }, 1, 0, 1)
    const left = sequential(concurrent(a, b), c)
    const right = concurrent(sequential(a, c), sequential(b, c))
    const starts = (life: Life) => meaning(life).contributions.map((contribution) => contribution.start)
    expect(starts(left)).toEqual([2])
    expect(starts(right)).toEqual([1, 2])
    expect(eqLife(left, right)).toBe(false)
    // The right-hand side is a clash: c twice, at different starts.
    expect(clashes(meaning(right))).toHaveLength(1)

    // 86% of generated triples are counterexamples.
    expect(() => law.distributesFromRight(arbLife, sequential, concurrent, eqLife)).toThrow(Counterexample)
  })

  // What XE1 does and does not say. Not a law of the RFC.
  it('right distributivity holds for durations, and for whole lives wherever a·c + b·c has no clash', () => {
    const sides = (a: Life, b: Life, c: Life): [Life, Life] => [
      sequential(concurrent(a, b), c),
      concurrent(sequential(a, c), sequential(b, c)),
    ]
    // (max, +) distributes from both sides, so the two durations agree
    // for every a, b and c. The sides differ only in contributions.
    law.holds(arbLife, arbLife, arbLife, (a, b, c) => {
      const [left, right] = sides(a, b, c)
      return duration(left) === duration(right)
    })

    // Three lives with no clash within or between them: clashFree on the
    // three in sequence, taken apart again. c goes first so that it keeps
    // its changes. Independent clash-free draws pass the condition below
    // 4% of the time, and pass it with a c that contributes 0.8% of the
    // time. So half the triples here have a and b brought to one duration
    // by a concurrent pause, which is the case where c contributes and
    // the right-hand side still has no clash. Measured: 57% of triples
    // pass the condition, and c has a contribution in 84% of those.
    const arbTriple = fc.tuple(arbLife, arbLife, arbLife, fc.boolean()).map(([c0, a0, b0, level]) => {
      const joint = clashFree(sequential(c0, sequential(a0, b0)))
      if (joint.kind !== 'sequential' || joint.second.kind !== 'sequential') {
        throw new Error('clashFree changed the shape of the term')
      }
      const [c, a, b] = [joint.first, joint.second.first, joint.second.second]
      return level
        ? { a: concurrent(a, pause(durationOf(b))), b: concurrent(b, pause(durationOf(a))), c }
        : { a, b, c }
    })
    law.holds(arbTriple, ({ a, b, c }) => {
      const [left, right] = sides(a, b, c)
      fc.pre(clashes(meaning(right)).length === 0)
      return eqLife(left, right)
    })
  })

  it('XE2: lives have no zero', () => {
    // A zero z would have z · a = z, a · z = z or z + a = z for every a.
    // What is tested: for every generated z there is a life that falsifies
    // each equation, built from z. Any a that takes time will do: z · a
    // and a · z last d(z) + d(a), which is more than d(z), and z · a is
    // then a life longer than z, so joining it to z concurrently gives a
    // life longer than z too. That covers "nothing annihilates" because a
    // zero is one z that survives every a, and no generated z survives
    // this one. It rests on E3 and on a duration being finite and not
    // negative, which the atoms enforce (below).
    law.holds(arbLife, arbLifeTakingTime, (z, a) => {
      const longer = sequential(z, a)
      expect(eqLife(longer, z)).toBe(false)
      expect(eqLife(sequential(a, z), z)).toBe(false)
      expect(eqLife(concurrent(z, longer), z)).toBe(false)
      expect(eqLife(concurrent(longer, z), z)).toBe(false)
    })

    // In a semiring the identity of + is the zero of ·. Here the identity
    // of concurrent is instant, which is the identity of sequential and
    // so not its zero. The checkers fail on it.
    expect(() => law.leftZero(arbLife, sequential, instant, eqLife)).toThrow(Counterexample)
    expect(() => law.rightZero(arbLife, sequential, instant, eqLife)).toThrow(Counterexample)
    expect(() => law.leftZero(arbLife, concurrent, instant, eqLife)).toThrow(Counterexample)
    expect(() => law.rightZero(arbLife, concurrent, instant, eqLife)).toThrow(Counterexample)
  })
})

describe('clashes', () => {
  it('clashes are exactly the keys with more than one contribution, each reported once', () => {
    law.holds(arbLife, (life) => {
      const reported = clashes(meaning(life)).map(keyText)
      expect(new Set(reported)).toEqual(clashingKeys(life))
      expect(reported).toHaveLength(new Set(reported).size)
    })
  })

  it('a clash-free life has no clash, alone or concurrent with itself', () => {
    law.holds(arbClashFreeLife, (life) => {
      expect(clashes(meaning(life))).toEqual([])
      // The same contribution twice is one contribution, not a clash.
      expect(clashes(meaning(concurrent(life, life)))).toEqual([])
    })
  })

  it('a · a clashes on every key of a when a has a contribution and takes time', () => {
    // The second copy of each contribution starts d(a) later than the
    // first, so each key a contributes to has two.
    const arbContributing = arbLifeTakingTime.filter((life) => placedChanges(life).length > 0)
    law.holds(arbContributing, (a) => {
      const clashing = new Set(clashes(meaning(sequential(a, a))).map(keyText))
      expect(clashing).toEqual(new Set(placedChanges(a).map((c) => keyText(c.key))))
    })
    // Why "takes time": a life of duration 0 followed by itself puts the
    // second copy where the first is, and is the same life.
    law.holds(
      arbLife.filter((life) => durationOf(life) === 0),
      (a) => eqLife(sequential(a, a), a),
    )
  })
})

describe('valueAt', () => {
  // No shared generator makes a Contribution. These are exact in the same
  // way as the rest: start, duration and origin are multiples of 0.5.
  const contributionLasting = (arbLength: fc.Arbitrary<number>): fc.Arbitrary<Contribution> =>
    fc.record({ key: arbKey, start: arbDuration, duration: arbLength, from: arbValue, to: arbValue })
  const arbContribution = contributionLasting(arbDuration)
  const arbOrigin = arbDuration

  // An instant to sample at: a multiple of 0.001 from -1 to 9. A
  // contribution here starts by 8 and ends by 12, so these land before,
  // inside and after it (measured: 51%, 14%, 34%). Not fc.double over that
  // range: it draws evenly from the representable doubles, which puts 93%
  // of its values within 0.001 of zero.
  const arbInstant = fc.integer({ min: -1000, max: 9000 }).map((n) => n / 1000)

  it('is from before the start, to at and after the end, and between the two in between', () => {
    law.holds(arbContribution, arbOrigin, arbInstant, (c, origin, t) => {
      const start = origin + c.start
      const end = start + c.duration
      const value = valueAt(c, origin, t)
      if (t < start) {
        expect(value).toBe(c.from)
      } else if (t >= end) {
        expect(value).toBe(c.to)
      } else {
        expect(value).toBeGreaterThanOrEqual(Math.min(c.from, c.to))
        expect(value).toBeLessThanOrEqual(Math.max(c.from, c.to))
      }
      // The two ends themselves, which arbInstant rarely hits.
      expect(valueAt(c, origin, end)).toBe(c.to)
      expect(valueAt(c, origin, start)).toBe(c.duration > 0 ? c.from : c.to)
    })
  })

  it('is linear from the start to the end', () => {
    // "Between from and to" would pass for a step. At a fraction k/8 of
    // the way through, the value is that fraction of the way from `from`
    // to `to`. Exact: the instant is a multiple of 1/16, and dividing
    // k/8 of a duration by that duration gives k/8 back.
    law.holds(contributionLasting(arbPositiveDuration), arbOrigin, arbFraction, (c, origin, fraction) => {
      const t = origin + c.start + fraction * c.duration
      expect(valueAt(c, origin, t)).toBe(c.from + (c.to - c.from) * fraction)
    })
  })

  it('a zero-duration change is to from its start on, and from before it', () => {
    law.holds(
      arbKey,
      arbValue,
      arbValue,
      arbDuration,
      arbOrigin,
      arbDuration,
      arbPositiveDuration,
      (key, from, to, lead, origin, later, earlier) => {
        // Built as a life, so the contribution is the one `meaning` gives.
        const [c] = meaning(sequential(pause(lead), change(key, 0, from, to))).contributions
        expect(c.duration).toBe(0)
        expect(valueAt(c, origin, origin + lead + later)).toBe(to)
        expect(valueAt(c, origin, origin + lead - earlier)).toBe(from)
      },
    )
  })
})

describe('atoms', () => {
  it('pause and change reject a negative, NaN or infinite duration, and accept every other', () => {
    const arbNegative = fc.double({ min: Number.MIN_VALUE, noNaN: true }).map((d) => -d)
    const arbRejected = fc.oneof(arbNegative, fc.constantFrom(NaN, Infinity, -Infinity))
    law.holds(arbRejected, arbKey, arbValue, arbValue, (d, key, from, to) => {
      expect(() => pause(d)).toThrow(RangeError)
      expect(() => change(key, d, from, to)).toThrow(RangeError)
    })
    // Without this half, constructors that always threw would pass.
    const arbAccepted = fc.double({ min: 0, noNaN: true, noDefaultInfinity: true })
    law.holds(arbAccepted, arbKey, arbValue, arbValue, (d, key, from, to) => {
      expect(duration(pause(d))).toBe(d)
      expect(duration(change(key, d, from, to))).toBe(d)
    })
  })

  const arbNotAValue = fc.constantFrom(NaN, Infinity, -Infinity)

  it('change rejects a NaN or infinite value, and accepts every finite one', () => {
    law.holds(arbKey, arbDuration, arbNotAValue, arbValue, (key, d, bad, good) => {
      expect(() => change(key, d, bad, good)).toThrow(RangeError)
      expect(() => change(key, d, good, bad)).toThrow(RangeError)
    })
    const arbFinite = fc.double({ noNaN: true, noDefaultInfinity: true })
    law.holds(arbKey, arbDuration, arbFinite, arbFinite, (key, d, from, to) => {
      const [c] = meaning(change(key, d, from, to)).contributions
      // === and not toBe: -0 is held as 0 (below).
      return c.from === from && c.to === to
    })
  })

  it('a change with a NaN value would otherwise pass for another change to the same key', () => {
    // Why a value is checked. Contributions are told apart by comparing
    // their numbers, and NaN compares as neither more nor less than any
    // number. Unchecked, change(k, d, NaN, to) was equal to
    // change(k, d, from, to) for every `from`, and the two together were
    // one contribution with no clash. Stated for the literal terms, which
    // are how such a life could still be written.
    law.holds(arbKey, arbDuration, arbValue, arbValue, (key, d, from, to) => {
      const real: Life = change(key, d, from, to)
      const notANumber: Life = { kind: 'change', key, duration: d, from: NaN, to }
      expect(() => eqLife(notANumber, real)).toThrow(RangeError)
      expect(() => clashes(meaning(concurrent(notANumber, real)))).toThrow(RangeError)
    })
  })

  it('meaning rejects a literal term that pause and change would have rejected, wherever it sits in a life', () => {
    // Life is a plain union, so a term can be written without the
    // constructors. E3 and the identity of concurrent need every duration
    // finite and not negative, so the meaning function checks as well.
    const arbBadAtom: fc.Arbitrary<Life> = fc.oneof(
      fc.constantFrom(-0.5, NaN, Infinity).map((d): Life => ({ kind: 'pause', duration: d })),
      fc.tuple(arbKey, fc.constantFrom(-0.5, NaN, Infinity)).map(([key, d]): Life => ({ kind: 'change', key, duration: d, from: 0, to: 1 })),
      fc.tuple(arbKey, arbNotAValue).map(([key, bad]): Life => ({ kind: 'change', key, duration: 1, from: bad, to: 1 })),
      fc.tuple(arbKey, arbNotAValue).map(([key, bad]): Life => ({ kind: 'change', key, duration: 1, from: 0, to: bad })),
    )
    law.holds(arbBadAtom, arbLife, arbLife, (bad, a, b) => {
      expect(() => meaning(bad)).toThrow(RangeError)
      expect(() => meaning(sequential(a, concurrent(bad, b)))).toThrow(RangeError)
      expect(() => meaning(concurrent(sequential(a, bad), b))).toThrow(RangeError)
    })
  })

  it('meaning rejects a sequence whose durations sum past the largest number, so every duration is finite', () => {
    // Each pause below is an allowed duration; their sum is not a number
    // a double can hold. Without the check the life would last Infinity
    // and anything after it would start at Infinity.
    const huge = Number.MAX_VALUE
    law.holds(arbLife, arbLife, (a, b) => {
      const overflowing = sequential(pause(huge), sequential(a, pause(huge)))
      expect(() => meaning(overflowing)).toThrow(RangeError)
      expect(() => meaning(concurrent(b, overflowing))).toThrow(RangeError)
      expect(Number.isFinite(meaning(sequential(a, b)).duration)).toBe(true)
    })
  })

  it('-0 and 0 are one number: a life written with either has the same meaning, structurally', () => {
    // -0 === 0, so eqLife never told them apart, but the two are different
    // to toEqual and to anything else that compares meanings as data.
    expect(meaning(pause(-0))).toEqual(meaning(pause(0)))
    const zeroOr = (x: number, negative: boolean): number => (negative && x === 0 ? -0 : x)
    law.holds(arbKey, arbDuration, arbValue, arbValue, fc.boolean(), (key, d, from, to, swap) => {
      const plain = change(key, d, from, to)
      const signed = change(key, zeroOr(d, true), zeroOr(from, true), zeroOr(to, true))
      expect(meaning(signed)).toEqual(meaning(plain))
      // United, they are one contribution, and the same one in whichever
      // order the term names them.
      const both = swap ? concurrent(plain, signed) : concurrent(signed, plain)
      expect(meaning(both)).toEqual(meaning(plain))
    })
  })
})
