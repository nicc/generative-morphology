import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { Counterexample, law } from './laws'

// The checkers are only worth having if they pass on a structure that has
// a law and fail on one that doesn't. Both directions are tested here,
// using two structures the RFCs lean on.

const same = (a: number, b: number) => a === b
const int = fc.integer({ min: -1000, max: 1000 })

// The (max, +) semiring, with -Infinity as zero and 0 as one: a structure
// that has every law the checkers cover. RFC 002 law E3 maps an element's
// duration onto its non-negative part only; the zero is not part of the
// element-level meaning.
describe('(max, +) on integers', () => {
  const duration = fc.oneof(int, fc.constant(-Infinity))
  const add = (a: number, b: number) => a + b

  it('has two monoids', () => {
    law.associative(duration, Math.max, same)
    law.commutative(duration, Math.max, same)
    law.idempotent(duration, Math.max, same)
    law.identity(duration, Math.max, -Infinity, same)
    law.associative(duration, add, same)
    law.identity(duration, add, 0, same)
  })

  it('distributes from both sides and has a two-sided zero', () => {
    law.distributesFromLeft(duration, add, Math.max, same)
    law.distributesFromRight(duration, add, Math.max, same)
    law.leftZero(duration, add, -Infinity, same)
    law.rightZero(duration, add, -Infinity, same)
  })
})

describe('checkers fail on structures without the law', () => {
  // RFC 002: Kase's rule, combining concurrent values by averaging, is not
  // associative.
  it('averaging is commutative and idempotent but not associative', () => {
    const average = (a: number, b: number) => (a + b) / 2
    law.commutative(int, average, same)
    law.idempotent(int, average, same)
    expect(() => law.associative(int, average, same)).toThrow(Counterexample)
  })

  it('subtraction has no two-sided identity and does not commute', () => {
    const subtract = (a: number, b: number) => a - b
    expect(() => law.identity(int, subtract, 0, same)).toThrow(Counterexample)
    expect(() => law.commutative(int, subtract, same)).toThrow(Counterexample)
  })

  it('max does not distribute over + and 0 is not its zero', () => {
    const add = (a: number, b: number) => a + b
    expect(() => law.distributesFromLeft(int, Math.max, add, same)).toThrow(Counterexample)
    expect(() => law.distributesFromRight(int, Math.max, add, same)).toThrow(Counterexample)
    expect(() => law.leftZero(int, Math.max, 0, same)).toThrow(Counterexample)
    expect(() => law.rightZero(int, Math.max, 0, same)).toThrow(Counterexample)
  })

  it('+ is not idempotent', () => {
    expect(() => law.idempotent(int, (a, b) => a + b, same)).toThrow(Counterexample)
  })
})

describe('homomorphism', () => {
  const concat = (a: string, b: string) => a + b
  const add = (a: number, b: number) => a + b

  it('length maps concatenation onto addition', () => {
    law.homomorphism(fc.string(), (s) => s.length, concat, add, same)
  })

  it('length does not map concatenation onto max', () => {
    expect(() => law.homomorphism(fc.string(), (s) => s.length, concat, Math.max, same)).toThrow(Counterexample)
  })
})

describe('holds', () => {
  const ints = fc.array(int)
  const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0)

  it('the sum of a list joined to another is the sum of their sums', () => {
    law.holds(ints, ints, (xs, ys) => sum([...xs, ...ys]) === sum(xs) + sum(ys))
  })

  it('fails when the predicate returns false', () => {
    expect(() => law.holds(ints, ints, (xs, ys) => sum([...xs, ...ys]) === sum(xs))).toThrow(Counterexample)
  })

  it('fails when the predicate throws, and passes when it returns nothing', () => {
    law.holds(int, (n) => {
      expect(Math.abs(n)).toBeGreaterThanOrEqual(0)
    })
    expect(() =>
      law.holds(int, (n) => {
        expect(n).toBeGreaterThanOrEqual(0)
      }),
    ).toThrow()
  })
})

// A non-law test passes when a checker throws a Counterexample. It must not
// pass because the comparison threw before the two sides were compared.
describe('Counterexample', () => {
  const thrownBy = (run: () => void): unknown => {
    try {
      run()
    } catch (error) {
      return error
    }
    return undefined
  }

  it('is thrown when a statement comes out false, and carries the input fast-check shrank to', () => {
    const error = thrownBy(() => law.holds(int, (n) => n < 10))
    expect(error).toBeInstanceOf(Counterexample)
    expect((error as Error).message).toContain('Counterexample: [10]')
  })

  it('is not what a checker throws when the comparison itself throws', () => {
    const broken = (): boolean => {
      throw new Error('nothing to compare at')
    }
    for (const run of [
      () => law.associative(int, Math.max, broken),
      () => law.holds(int, broken),
      () =>
        law.holds(int, (n) => {
          expect(n).toBe(n + 1)
        }),
    ]) {
      const error = thrownBy(run)
      expect(error).toBeInstanceOf(Error)
      expect(error).not.toBeInstanceOf(Counterexample)
    }
  })

  it('is not thrown when the law holds', () => {
    expect(thrownBy(() => law.commutative(int, Math.max, same))).toBeUndefined()
  })
})
