import fc from 'fast-check'

// Property-based checkers for algebraic laws. Each takes a generator of
// values, the operations, and the equality to compare with, and throws
// (with fast-check's shrunk counterexample) if the law fails: a
// `Counterexample` when the two sides came out unequal, and whatever the
// comparison threw when it threw.
//
// `eq` is the point: a law is an equation between meanings, so pass the
// equality of meanings, not reference equality. While a representation
// has the same shape as its meaning, structural equality will do.

export type Eq<T> = (a: T, b: T) => boolean
type Op<T> = (a: T, b: T) => T

/**
 * What a checker throws when the statement was evaluated on a generated
 * input and came out false. The message is fast-check's report, with the
 * shrunk input.
 *
 * A non-law is asserted with `expect(() => law.…).toThrow(Counterexample)`.
 * A bare `toThrow()` also passes when the comparison itself throws (an
 * equality with nothing to compare at, a generator handing `growth` a
 * clash), and then the equation was never evaluated. For the same reason a
 * non-law stated with `law.holds` returns false from its predicate; an
 * `expect` that fails inside it is not a Counterexample.
 */
export class Counterexample extends Error {}

// What fast-check gives as the cause when a property returned false. If a
// later fast-check words it differently, every non-law test fails (see
// laws.test.ts); none passes by mistake.
const RETURNED_FALSE = 'Property failed by returning false'

function check<Ts>(property: fc.IProperty<Ts>): void {
  try {
    fc.assert(property)
  } catch (error) {
    if (error instanceof Error && error.cause instanceof Error && error.cause.message === RETURNED_FALSE) {
      throw new Counterexample(error.message, { cause: error.cause })
    }
    throw error
  }
}

export const law = {
  associative<T>(arb: fc.Arbitrary<T>, op: Op<T>, eq: Eq<T>): void {
    check(fc.property(arb, arb, arb, (a, b, c) => eq(op(op(a, b), c), op(a, op(b, c)))))
  },

  commutative<T>(arb: fc.Arbitrary<T>, op: Op<T>, eq: Eq<T>): void {
    check(fc.property(arb, arb, (a, b) => eq(op(a, b), op(b, a))))
  },

  idempotent<T>(arb: fc.Arbitrary<T>, op: Op<T>, eq: Eq<T>): void {
    check(fc.property(arb, (a) => eq(op(a, a), a)))
  },

  // e ∘ a = a = a ∘ e
  identity<T>(arb: fc.Arbitrary<T>, op: Op<T>, e: T, eq: Eq<T>): void {
    check(fc.property(arb, (a) => eq(op(e, a), a) && eq(op(a, e), a)))
  },

  // a · (b + c) = a·b + a·c
  distributesFromLeft<T>(arb: fc.Arbitrary<T>, mul: Op<T>, add: Op<T>, eq: Eq<T>): void {
    check(fc.property(arb, arb, arb, (a, b, c) => eq(mul(a, add(b, c)), add(mul(a, b), mul(a, c)))))
  },

  // (a + b) · c = a·c + b·c
  distributesFromRight<T>(arb: fc.Arbitrary<T>, mul: Op<T>, add: Op<T>, eq: Eq<T>): void {
    check(fc.property(arb, arb, arb, (a, b, c) => eq(mul(add(a, b), c), add(mul(a, c), mul(b, c)))))
  },

  // z · a = z
  leftZero<T>(arb: fc.Arbitrary<T>, mul: Op<T>, z: T, eq: Eq<T>): void {
    check(fc.property(arb, (a) => eq(mul(z, a), z)))
  },

  // a · z = z
  rightZero<T>(arb: fc.Arbitrary<T>, mul: Op<T>, z: T, eq: Eq<T>): void {
    check(fc.property(arb, (a) => eq(mul(a, z), z)))
  },

  // mu(a ∘ b) = mu(a) ∘′ mu(b): the meaning function respects the operation.
  homomorphism<A, B>(arb: fc.Arbitrary<A>, mu: (a: A) => B, opA: Op<A>, opB: Op<B>, eq: Eq<B>): void {
    check(fc.property(arb, arb, (a, b) => eq(mu(opA(a, b)), opB(mu(a), mu(b)))))
  },

  // Any statement about generated inputs: for a law that is not one of the
  // equations above (one about every slot of a tree, or one that takes
  // inputs of several types). Takes generators and then a predicate, as
  // fc.property does. The law fails when the predicate returns false (a
  // `Counterexample`) or throws.
  holds<Ts extends [unknown, ...unknown[]]>(
    ...args: [...arbs: { [K in keyof Ts]: fc.Arbitrary<Ts[K]> }, predicate: (...values: Ts) => boolean | void]
  ): void {
    check(fc.property<Ts>(...args))
  },
}
