// fast-check generators for the growth algebra (RFC 002), and the
// equalities and small helpers the law tests share.
//
// Exactness. The laws are statements about real numbers, and floating-point
// addition is not associative. Every duration generated here, in growth
// units, is a multiple of 0.5 no larger than a few units, and every value
// a small integer, so the sums and maxima the laws take are exact and the
// tests compare with ===. A generator that drew arbitrary doubles would
// fail E1 for a reason that has nothing to do with the algebra. Times to
// sample at (`arbPosition`, `timeAt`) are multiples of 1/128 for the same
// reason.
//
// Rules are generated as data (`RuleTerm`) and turned into functions by
// `interpret`, so a failing case shrinks and prints as a term.
//
// Nothing here is named `then`, as an export or as an object field: a
// module that exports `then`, or an object with a `then` field, is taken
// for a promise by `await`. The operation is `andThen` in the core and the
// term kind 'then' here.

import fc from 'fast-check'
import { settle } from '../generation/growth'
import type { Growth, PlantInput } from '../generation/growth'
import { change, concurrent, instant, pause, sequential } from '../generation/life'
import type { Key, Life } from '../generation/life'
import { deriveSeed } from '../generation/rng'
import { andThen, bud, closed, eqElement, eqPath, eqShoot, grow, rootContext, withRest } from '../generation/tree'
import type { Context, Element, Path, Rule, Shoot } from '../generation/tree'
import type { Eq } from './laws'

// ---------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------

/** A duration above 0 in growth units: a multiple of 0.5 up to 4. */
export const arbPositiveDuration: fc.Arbitrary<number> = fc.integer({ min: 1, max: 8 }).map((n) => n / 2)

/** A duration in growth units: 0 about one time in five, otherwise a multiple of 0.5 up to 4. */
export const arbDuration: fc.Arbitrary<number> = fc.oneof(
  { withCrossShrink: true },
  { weight: 1, arbitrary: fc.constant(0) },
  { weight: 4, arbitrary: arbPositiveDuration },
)

/** A property value: a small integer, so that two independent draws are often equal. */
export const arbValue: fc.Arbitrary<number> = fc.integer({ min: -1, max: 2 })

/**
 * A position along a growth, to sample at: a multiple of 1/64 from -1/8 to
 * 9/8, spread evenly. `timeAt` turns it into a time for one growth.
 *
 * Not `fc.double` over a range of times: that draws evenly from the
 * representable doubles and not from the range, so nine values in ten are
 * within 0.001 of 0 and almost none falls while a plant is growing. And
 * not a fixed range of times: generated plants settle anywhere from 0 to
 * about 40 units.
 */
export const arbPosition: fc.Arbitrary<number> = fc.integer({ min: -8, max: 72 }).map((n) => n / 64)

/**
 * The time at a position along a growth: before the plant starts for a
 * negative position, after it has settled for a position of 1 or more.
 * `settle + 1` and not `settle`, so that a growth that settles at 0 is
 * still sampled before, at and after 0. Exact: a multiple of 1/128.
 */
export function timeAt(g: Growth, position: number): number {
  return position * (settle(g) + 1)
}

/** A fraction of a growth in [0, 1]: a multiple of 1/8, both ends included. */
export const arbFraction: fc.Arbitrary<number> = fc.integer({ min: 0, max: 8 }).map((n) => n / 8)

/**
 * A plant's duration in seconds: a multiple of 0.25 from 0.25 to 8.
 * With `arbFraction`, `fraction * duration` is exact and dividing it by
 * the duration gives the fraction back exactly, so T6 can be checked
 * with === on these inputs.
 */
export const arbDurationSeconds: fc.Arbitrary<number> = fc.integer({ min: 1, max: 32 }).map((n) => n / 4)

// ---------------------------------------------------------------------
// Lives
// ---------------------------------------------------------------------

const PROPERTIES = ['length', 'width'] as const
const SOURCES = ['growth', 'load'] as const

/**
 * The keys every generated life draws from. Few, so that two changes in
 * one life often share a key: equal ones unite into one contribution (E2,
 * E4) and unequal ones clash.
 */
export const KEYS: readonly Key[] = PROPERTIES.flatMap((property) => SOURCES.map((source) => ({ property, source })))

export const arbKey: fc.Arbitrary<Key> = fc.constantFrom(...KEYS)

const arbPause: fc.Arbitrary<Life> = arbDuration.map(pause)

const arbChange: fc.Arbitrary<Life> = fc
  .tuple(arbKey, arbDuration, arbValue, arbValue)
  .map(([key, duration, from, to]) => change(key, duration, from, to))

const arbAtom: fc.Arbitrary<Life> = fc.oneof({ weight: 1, arbitrary: arbPause }, { weight: 3, arbitrary: arbChange })

// A life term at most `depth` operations deep, so at most 2^depth atoms.
function lifeOfDepth(depth: number): fc.Arbitrary<Life> {
  if (depth === 0) return arbAtom
  const part = lifeOfDepth(depth - 1)
  return fc.oneof(
    { withCrossShrink: true },
    { weight: 3, arbitrary: arbAtom },
    { weight: 3, arbitrary: fc.tuple(part, part).map(([a, b]) => sequential(a, b)) },
    { weight: 3, arbitrary: fc.tuple(part, part).map(([a, b]) => concurrent(a, b)) },
    // One life twice. Two independent draws are almost never the same
    // contribution, so without this the case E2 and E4 turn on (a set
    // holding one copy of what was united twice) would go ungenerated.
    { weight: 1, arbitrary: part.map((a) => concurrent(a, a)) },
  )
}

/**
 * Any life term of up to 8 atoms. Clashes are common and are meant to be:
 * E1 to E4 are claimed for every term. Do not pass these to `growth`.
 */
export const arbLife: fc.Arbitrary<Life> = lifeOfDepth(3)

function keepFirstChangePerKey(life: Life, seen: Set<string>): Life {
  switch (life.kind) {
    case 'pause':
      return life
    case 'change': {
      const id = `${life.key.property}/${life.key.source}`
      if (seen.has(id)) return pause(life.duration)
      seen.add(id)
      return life
    }
    case 'sequential': {
      const first = keepFirstChangePerKey(life.first, seen)
      return sequential(first, keepFirstChangePerKey(life.second, seen))
    }
    case 'concurrent': {
      const left = keepFirstChangePerKey(life.left, seen)
      return concurrent(left, keepFirstChangePerKey(life.right, seen))
    }
  }
}

/**
 * The life with every change after the first to each key replaced by a
 * pause of the same duration. The result has no clash: each change atom
 * gives exactly one contribution, and no two of the atoms left share a
 * key. Durations, and so every start time, are those of the original.
 */
export function clashFree(life: Life): Life {
  return keepFirstChangePerKey(life, new Set())
}

/** A life with at most one contribution to each key. */
export const arbClashFreeLife: fc.Arbitrary<Life> = arbLife.map(clashFree)

// ---------------------------------------------------------------------
// Elements
// ---------------------------------------------------------------------

const arbKind: fc.Arbitrary<string> = fc.constantFrom('internode', 'leaf', 'petal')

// Zero, one or two geometry values. The names differ from those of the
// readings below, so a value copied from the context never overwrites one.
const arbValues: fc.Arbitrary<Record<string, number>> = fc.record(
  { size: arbValue, angle: arbValue },
  { requiredKeys: [] },
)

// A primary and a secondary life with no clash between them or within
// either: across the two, only the first change to each key is kept, as
// `clashFree` does for one life.
//
// The primary duration is what the time laws read. It is 0 for about one
// element in five (an explicit instant, or atoms that all drew 0) and
// otherwise a sum or maximum of up to four atoms.
const arbPhases: fc.Arbitrary<{ primary: Life; secondary: Life }> = fc
  .tuple(
    fc.oneof({ withCrossShrink: true }, { weight: 1, arbitrary: fc.constant(instant) }, { weight: 5, arbitrary: lifeOfDepth(2) }),
    fc.oneof({ withCrossShrink: true }, { weight: 1, arbitrary: fc.constant(instant) }, { weight: 3, arbitrary: lifeOfDepth(1) }),
  )
  .map(([primary, secondary]) => {
    const seen = new Set<string>()
    return { primary: keepFirstChangePerKey(primary, seen), secondary: keepFirstChangePerKey(secondary, seen) }
  })

/** An element whose whole life (`primary · secondary`) has no clash, so `growth` accepts it. */
export const arbElement: fc.Arbitrary<Element> = fc
  .tuple(arbKind, arbValues, arbPhases)
  .map(([kind, values, phases]) => ({ kind, values, ...phases }))

// ---------------------------------------------------------------------
// Rest, paths, contexts
// ---------------------------------------------------------------------

/** The `rest` of every context generated here: a branch order and an index along the axis. */
export interface Rest {
  readonly order: number
  readonly index: number
}

export const eqRest: Eq<Rest> = (a, b) => a.order === b.order && a.index === b.index

export const arbRest: fc.Arbitrary<Rest> = fc.record({
  order: fc.integer({ min: 0, max: 3 }),
  index: fc.integer({ min: 0, max: 5 }),
})

/** A function on `rest`, as data. `withRest` applies one in front of a rule. */
export type RestChange =
  | { readonly kind: 'same' }
  /** One further along the same axis: index + 1. */
  | { readonly kind: 'apical' }
  /** The start of a new axis: order + 1, index 0. */
  | { readonly kind: 'axillary' }
  /** Replaces `rest` whatever it was. */
  | { readonly kind: 'set'; readonly rest: Rest }

export function applyRestChange(restChange: RestChange): (rest: Rest) => Rest {
  switch (restChange.kind) {
    case 'same':
      return (rest) => rest
    case 'apical':
      return (rest) => ({ order: rest.order, index: rest.index + 1 })
    case 'axillary':
      return (rest) => ({ order: rest.order + 1, index: 0 })
    case 'set':
      return () => restChange.rest
  }
}

export const arbRestChange: fc.Arbitrary<RestChange> = fc.oneof(
  { weight: 1, arbitrary: fc.constant<RestChange>({ kind: 'same' }) },
  { weight: 3, arbitrary: fc.constant<RestChange>({ kind: 'apical' }) },
  { weight: 3, arbitrary: fc.constant<RestChange>({ kind: 'axillary' }) },
  { weight: 1, arbitrary: arbRest.map((rest): RestChange => ({ kind: 'set', rest })) },
)

/** A seed: any unsigned 32-bit integer. */
export const arbSeed: fc.Arbitrary<number> = fc.integer({ min: 0, max: 0xffffffff })

/** A path of 0 to 4 slots, each 0 to 2. */
export const arbPath: fc.Arbitrary<Path> = fc.array(fc.integer({ min: 0, max: 2 }), { maxLength: 4 })

/**
 * Any context: the seed is not derived from the path. A rule cannot tell,
 * and a law between rules has to hold at every context. For a context a
 * plant starts from, use `arbRootContext`.
 */
export const arbContext: fc.Arbitrary<Context<Rest>> = fc.record({ path: arbPath, seed: arbSeed, rest: arbRest })

/** The context of a root slot: empty path, generated seed and rest. */
export const arbRootContext: fc.Arbitrary<Context<Rest>> = fc
  .tuple(arbSeed, arbRest)
  .map(([seed, rest]) => rootContext(seed, rest))

/** What a plant is grown from: seed, rest, and a duration in seconds from `arbDurationSeconds`. */
export const arbPlantInput: fc.Arbitrary<PlantInput<Rest>> = fc.record({
  seed: arbSeed,
  durationSeconds: arbDurationSeconds,
  rest: arbRest,
})

export const eqContext: Eq<Context<Rest>> = (a, b) =>
  eqPath(a.path, b.path) && a.seed === b.seed && eqRest(a.rest, b.rest)

/**
 * `c` at slot `i`, as RFC 002 defines it: the path extended by `i`, the
 * seed derived for that slot, `rest` unchanged. Written out here, not
 * taken from tree.ts, so that a law about `grow` compares the core with
 * the definition and not with itself.
 */
export function atSlot<R>(c: Context<R>, i: number): Context<R> {
  return { path: [...c.path, i], seed: deriveSeed(c.seed, i), rest: c.rest }
}

/** `c` at the slot reached by following `path` down from `c`. */
export function atPath<R>(c: Context<R>, path: Path): Context<R> {
  return path.reduce(atSlot, c)
}

/** Whether `path` is `prefix` or lies below it. */
export function isUnder(path: Path, prefix: Path): boolean {
  return prefix.length <= path.length && prefix.every((slot, i) => slot === path[i])
}

/**
 * An integer computed from a path and nothing else. Different for any two
 * different paths of up to five slots (slot indices below 30); beyond
 * that it wraps at 32 bits and is only a hash.
 */
export function hashPath(path: Path): number {
  return path.reduce((hash, slot) => (Math.imul(hash, 31) + slot + 1) >>> 0, 17)
}

// ---------------------------------------------------------------------
// Element terms: an element as a function of the context, as data
// ---------------------------------------------------------------------

/** A number read from a context. Each is also the name of the value it is copied to. */
export type Reading = 'seed' | 'depth' | 'pathHash' | 'order' | 'index'

export const READINGS: readonly Reading[] = ['seed', 'depth', 'pathHash', 'order', 'index']

/** The number a reading takes from a context: `depth` is the path's length, `pathHash` is `hashPath`. */
export function read(reading: Reading, c: Context<Rest>): number {
  switch (reading) {
    case 'seed':
      return c.seed
    case 'depth':
      return c.path.length
    case 'pathHash':
      return hashPath(c.path)
    case 'order':
      return c.rest.order
    case 'index':
      return c.rest.index
  }
}

// How many different amounts a stretch can add: 0, 0.5, 1 or 1.5.
const STRETCH_STEPS = 4

/**
 * An element that depends on the context it is grown from.
 *
 * `reads` are copied into the element's values under their own names, so
 * two elements grown from contexts that differ in one of them are unequal.
 * `stretchBy`, when set, lengthens the primary phase by
 * `(reading mod 4) / 2`, so the context also changes when the element's
 * children start.
 */
export interface ElementTerm {
  readonly kind: string
  readonly values: Readonly<Record<string, number>>
  readonly reads: readonly Reading[]
  readonly stretchBy: Reading | null
  readonly primary: Life
  readonly secondary: Life
}

/** An element term from the fields given; the rest default to an internode with no values and an instant life. */
export function elementTerm(fields: Partial<ElementTerm> = {}): ElementTerm {
  return { kind: 'internode', values: {}, reads: [], stretchBy: null, primary: instant, secondary: instant, ...fields }
}

/** The stretch an element term adds to its primary phase at `c`. 0 when it has none. */
export function stretchAt(term: ElementTerm, c: Context<Rest>): number {
  return term.stretchBy === null ? 0 : (read(term.stretchBy, c) % STRETCH_STEPS) / 2
}

/** The function from contexts to elements an element term describes: the first argument of `grow`. */
export function interpretElement(term: ElementTerm): (c: Context<Rest>) => Element {
  return (c) => {
    const values: Record<string, number> = { ...term.values }
    for (const reading of term.reads) values[reading] = read(reading, c)
    return {
      kind: term.kind,
      values,
      // A pause adds no contribution, so the life stays free of clashes.
      primary: term.stretchBy === null ? term.primary : sequential(term.primary, pause(stretchAt(term, c))),
      secondary: term.secondary,
    }
  }
}

// Most elements read everything, so that a difference in the context shows
// wherever an element is grown from it; the rest read a random subset,
// which may be empty. The subset comes first so that a failing case
// shrinks towards reading nothing.
const arbReads: fc.Arbitrary<readonly Reading[]> = fc.oneof(
  { weight: 2, arbitrary: fc.subarray([...READINGS]) },
  { weight: 3, arbitrary: fc.constant(READINGS) },
)

const arbStretchBy: fc.Arbitrary<Reading | null> = fc.oneof(
  { weight: 1, arbitrary: fc.constant(null) },
  { weight: 1, arbitrary: fc.constantFrom(...READINGS) },
)

/** An element term. Its life has no clash at any context. */
export const arbElementTerm: fc.Arbitrary<ElementTerm> = fc
  .tuple(arbKind, arbValues, arbReads, arbStretchBy, arbPhases)
  .map(([kind, values, reads, stretchBy, phases]) => ({ kind, values, reads, stretchBy, ...phases }))

// An element term whose primary duration is the same at every context.
const arbUnstretchedElementTerm: fc.Arbitrary<ElementTerm> = arbElementTerm.map((term) => ({ ...term, stretchBy: null }))

// An element term whose primary duration is 0 at every context.
const arbInstantPrimaryElementTerm: fc.Arbitrary<ElementTerm> = arbUnstretchedElementTerm.map((term) => ({
  ...term,
  primary: instant,
}))

// ---------------------------------------------------------------------
// Predicates on contexts, as data
// ---------------------------------------------------------------------

export type Predicate =
  /** Bit `bit` (0 to 31) of the seed is set. */
  | { readonly kind: 'seedBit'; readonly bit: number }
  /** `rest.order < bound`. */
  | { readonly kind: 'orderBelow'; readonly bound: number }
  /** `rest.index < bound`. */
  | { readonly kind: 'indexBelow'; readonly bound: number }
  /** The path is shorter than `bound`. */
  | { readonly kind: 'depthBelow'; readonly bound: number }
  /** The context's path is `path` or lies below it (`isUnder`). The path is absolute, from the root. */
  | { readonly kind: 'under'; readonly path: Path }

export function holdsAt(predicate: Predicate, c: Context<Rest>): boolean {
  switch (predicate.kind) {
    case 'seedBit':
      return ((c.seed >>> predicate.bit) & 1) === 1
    case 'orderBelow':
      return c.rest.order < predicate.bound
    case 'indexBelow':
      return c.rest.index < predicate.bound
    case 'depthBelow':
      return c.path.length < predicate.bound
    case 'under':
      return isUnder(c.path, predicate.path)
  }
}

// Bounds sit inside the ranges `arbRest` and `arbPath` draw from, so each
// predicate is true at some generated contexts and false at others.
export const arbPredicate: fc.Arbitrary<Predicate> = fc.oneof(
  { weight: 3, arbitrary: fc.integer({ min: 0, max: 31 }).map((bit): Predicate => ({ kind: 'seedBit', bit })) },
  { weight: 2, arbitrary: fc.integer({ min: 1, max: 3 }).map((bound): Predicate => ({ kind: 'orderBelow', bound })) },
  { weight: 2, arbitrary: fc.integer({ min: 1, max: 5 }).map((bound): Predicate => ({ kind: 'indexBelow', bound })) },
  { weight: 2, arbitrary: fc.integer({ min: 1, max: 4 }).map((bound): Predicate => ({ kind: 'depthBelow', bound })) },
  {
    weight: 2,
    arbitrary: fc
      .array(fc.integer({ min: 0, max: 2 }), { minLength: 1, maxLength: 2 })
      .map((path): Predicate => ({ kind: 'under', path })),
  },
)

// ---------------------------------------------------------------------
// Rule terms
// ---------------------------------------------------------------------

/**
 * A rule over `Rest`, as data. The first four kinds are the four
 * operations of RFC 002. `withRest` is a context function composed in
 * front of a rule. `choose` grows `yes` from a context the predicate holds
 * at and `no` from any other: it is how a rule reads its context to decide
 * what to grow, as `onward` does in the RFC.
 */
export type RuleTerm =
  | { readonly kind: 'bud' }
  | { readonly kind: 'closed' }
  | { readonly kind: 'grow'; readonly element: ElementTerm; readonly slots: readonly RuleTerm[] }
  | { readonly kind: 'then'; readonly first: RuleTerm; readonly second: RuleTerm }
  | { readonly kind: 'withRest'; readonly change: RestChange; readonly rule: RuleTerm }
  | { readonly kind: 'choose'; readonly when: Predicate; readonly yes: RuleTerm; readonly no: RuleTerm }

export const budTerm: RuleTerm = { kind: 'bud' }
export const closedTerm: RuleTerm = { kind: 'closed' }

export function growTerm(element: ElementTerm, ...slots: readonly RuleTerm[]): RuleTerm {
  return { kind: 'grow', element, slots }
}

/** The term for `then(first, second)`. */
export function thenTerm(first: RuleTerm, second: RuleTerm): RuleTerm {
  return { kind: 'then', first, second }
}

export function withRestTerm(restChange: RestChange, rule: RuleTerm): RuleTerm {
  return { kind: 'withRest', change: restChange, rule }
}

export function chooseTerm(when: Predicate, yes: RuleTerm, no: RuleTerm): RuleTerm {
  return { kind: 'choose', when, yes, no }
}

/** `then(term, closed)`: the same rule with every bud it leaves open closed. */
export function finishTerm(term: RuleTerm): RuleTerm {
  return thenTerm(term, closedTerm)
}

/** The rule a term describes, built from the core's own operations. */
export function interpret(term: RuleTerm): Rule<Rest, Rest> {
  switch (term.kind) {
    case 'bud':
      return bud
    case 'closed':
      return closed
    case 'grow':
      return grow(interpretElement(term.element), ...term.slots.map(interpret))
    case 'then':
      return andThen(interpret(term.first), interpret(term.second))
    case 'withRest':
      return withRest(applyRestChange(term.change), interpret(term.rule))
    case 'choose': {
      const yes = interpret(term.yes)
      const no = interpret(term.no)
      return (c) => (holdsAt(term.when, c) ? yes(c) : no(c))
    }
  }
}

/**
 * Any rule with its remaining buds closed: `then(rule, closed)`. The
 * result type says there are no open buds, which is what `growth` and
 * `growPlant` take.
 */
export function finish<A, B>(rule: Rule<A, B>): Rule<A, never> {
  return andThen(rule, closed)
}

/** `finish(interpret(term))`. */
export function interpretFinished(term: RuleTerm): Rule<Rest, never> {
  return finish(interpret(term))
}

/** The term with every element reading every part of the context, so each element's values show the context it was grown from. */
export function readingEverything(term: RuleTerm): RuleTerm {
  switch (term.kind) {
    case 'bud':
    case 'closed':
      return term
    case 'grow':
      return growTerm({ ...term.element, reads: READINGS }, ...term.slots.map(readingEverything))
    case 'then':
      return thenTerm(readingEverything(term.first), readingEverything(term.second))
    case 'withRest':
      return withRestTerm(term.change, readingEverything(term.rule))
    case 'choose':
      return chooseTerm(term.when, readingEverything(term.yes), readingEverything(term.no))
  }
}

/**
 * The most open buds and the most elements a generated rule term grows
 * from any context. Three such rules continued one after another (F1)
 * grow at most 8 + 4·8 + 16·8 = 168 elements, and usually under ten.
 */
export const MAX_BUDS = 4
export const MAX_ELEMENTS = 8

/**
 * Upper bounds, read from the term, on the open buds and the elements of
 * the shoot it grows from any context. `then` multiplies: each bud of
 * `first` may grow all of `second`.
 */
export function sizeBound(term: RuleTerm): { readonly buds: number; readonly elements: number } {
  switch (term.kind) {
    case 'bud':
      return { buds: 1, elements: 0 }
    case 'closed':
      return { buds: 0, elements: 0 }
    case 'grow': {
      const slots = term.slots.map(sizeBound)
      return {
        buds: slots.reduce((sum, slot) => sum + slot.buds, 0),
        elements: slots.reduce((sum, slot) => sum + slot.elements, 1),
      }
    }
    case 'then': {
      const first = sizeBound(term.first)
      const second = sizeBound(term.second)
      return { buds: first.buds * second.buds, elements: first.elements + first.buds * second.elements }
    }
    case 'withRest':
      return sizeBound(term.rule)
    case 'choose': {
      const yes = sizeBound(term.yes)
      const no = sizeBound(term.no)
      return { buds: Math.max(yes.buds, no.buds), elements: Math.max(yes.elements, no.elements) }
    }
  }
}

function withinSize(term: RuleTerm): boolean {
  const bound = sizeBound(term)
  return bound.buds <= MAX_BUDS && bound.elements <= MAX_ELEMENTS
}

// What distinguishes the three rule-term generators below.
interface Language {
  // The elements `grow` may make.
  readonly element: fc.Arbitrary<ElementTerm>
  // A choice between rules, given the generator of its branches.
  readonly choice: (branch: fc.Arbitrary<RuleTerm>) => fc.Arbitrary<RuleTerm>
  // Further rules that may fill a slot whole. Empty for the full language.
  readonly leaves: readonly fc.WeightedArbitrary<RuleTerm>[]
}

// What fills most slots of a generated element: a bud (more often than
// not), closed, or an element with no slots of its own.
function slotLeaf(language: Language): fc.Arbitrary<RuleTerm> {
  return fc.oneof(
    { withCrossShrink: true },
    { weight: 4, arbitrary: fc.constant(budTerm) },
    { weight: 2, arbitrary: fc.constant(closedTerm) },
    // An element with no slots: a leaf, in the botanical sense too.
    { weight: 2, arbitrary: language.element.map((element) => growTerm(element)) },
    // A bud with its context changed, as the phytomer rule leaves them.
    { weight: 3, arbitrary: arbRestChange.map((restChange) => withRestTerm(restChange, budTerm)) },
    ...language.leaves,
  )
}

// A rule term nested at most `depth` deep. At depth 0 it is one element
// with one to three slots, each filled by `slotLeaf`: the size of a
// phytomer. Above that, the operands of `then`, `withRest` and a choice
// are rules of the depth below, and a slot holds one of those or a
// `slotLeaf`.
//
// The weights keep rules that grow no element at all (bud, closed, and
// combinations of them) under one in ten. They are the identity and the
// zero of `then` and need to occur, but once its buds are closed such a
// rule grows the same shoot from every context, and a law checked on it
// says nothing about rules that read theirs.
//
// Terms are not recursive, so depth and the three-slot limit bound a
// term's size; `withinSize` then drops the terms in which `then`
// multiplies it too far.
function ruleTermOfDepth(depth: number, language: Language): fc.Arbitrary<RuleTerm> {
  const leaf = slotLeaf(language)
  const growing = (slot: fc.Arbitrary<RuleTerm>): fc.Arbitrary<RuleTerm> =>
    fc
      .tuple(language.element, fc.array(slot, { minLength: 1, maxLength: 3 }))
      .map(([element, slots]) => growTerm(element, ...slots))
  if (depth === 0) {
    return fc.oneof({ withCrossShrink: true }, { weight: 1, arbitrary: leaf }, { weight: 5, arbitrary: growing(leaf) })
  }
  const part = ruleTermOfDepth(depth - 1, language)
  return fc.oneof(
    { withCrossShrink: true },
    { weight: 1, arbitrary: leaf },
    { weight: 10, arbitrary: growing(fc.oneof({ weight: 3, arbitrary: leaf }, { weight: 2, arbitrary: part })) },
    { weight: 5, arbitrary: fc.tuple(part, part).map(([first, second]) => thenTerm(first, second)) },
    { weight: 2, arbitrary: fc.tuple(arbRestChange, part).map(([restChange, rule]) => withRestTerm(restChange, rule)) },
    { weight: 8, arbitrary: language.choice(part) },
  )
}

const RULE_TERM_DEPTH = 2

const FULL: Language = {
  element: arbElementTerm,
  choice: (branch) => fc.tuple(arbPredicate, branch, branch).map(([when, yes, no]) => chooseTerm(when, yes, no)),
  leaves: [],
}

/**
 * Any rule term: all six kinds, elements that read the context, choices
 * between unrelated rules. From any context it grows at most `MAX_BUDS`
 * open buds and `MAX_ELEMENTS` elements.
 */
export const arbRuleTerm: fc.Arbitrary<RuleTerm> = ruleTermOfDepth(RULE_TERM_DEPTH, FULL).filter(withinSize)

/**
 * A rule term that leaves no bud open at any context: `finishTerm` of any
 * rule term. Holds by F3 and F4 (`then(f, closed)` closes every bud of
 * `f`); arbitraries.test.ts checks it. Interpret it with
 * `interpretFinished` to get the type `growth` takes.
 */
export const arbFinishedRuleTerm: fc.Arbitrary<RuleTerm> = arbRuleTerm.map(finishTerm)

// A choice between a rule and the same rule in one slot of an extra
// element, the other slots of that element closed. Both branches have the
// buds of `branch`, in the same order. The second has one more element
// above them, and its buds have longer paths and other seeds.
function paddedChoice(pad: fc.Arbitrary<ElementTerm>): Language['choice'] {
  return (branch) =>
    fc
      .tuple(arbPredicate, branch, pad, fc.integer({ min: 0, max: 1 }), fc.integer({ min: 0, max: 1 }), fc.boolean())
      .map(([when, rule, element, before, after, paddedIsYes]) => {
        const closedSlots = (n: number): RuleTerm[] => Array.from({ length: n }, () => closedTerm)
        const padded = growTerm(element, ...closedSlots(before), rule, ...closedSlots(after))
        return paddedIsYes ? chooseTerm(when, padded, rule) : chooseTerm(when, rule, padded)
      })
}

// Any rule at all, finished. It has no buds, so it adds nothing to a bud
// count or a bud time whatever it reads.
const finishedLeaf: fc.WeightedArbitrary<RuleTerm> = {
  weight: 2,
  arbitrary: ruleTermOfDepth(0, FULL).map(finishTerm),
}

/**
 * A rule term whose bud count is the same at every context (C2), though
 * the shoot it grows is not. By construction:
 *
 * - bud has 1 and closed has 0 at every context;
 * - `grow` has the sum of its slots' counts, whatever its element reads;
 * - `then(f, g)` has `f`'s count times `g`'s, both being constant;
 * - a choice is only ever between a rule `r` and `grow(e, closed…, r,
 *   closed…)`, which has the buds of `r`;
 * - a choice between unrelated rules occurs only inside a finished rule,
 *   which has 0.
 */
export const arbFixedCountRuleTerm: fc.Arbitrary<RuleTerm> = ruleTermOfDepth(RULE_TERM_DEPTH, {
  element: arbElementTerm,
  choice: paddedChoice(arbElementTerm),
  leaves: [finishedLeaf],
}).filter(withinSize)

/**
 * A rule term whose bud times, listed in slot order, are the same at
 * every context (C4): so are its bud count and its latest bud time. By
 * construction, as for `arbFixedCountRuleTerm`, and further:
 *
 * - no element outside a finished rule has `stretchBy`, so each primary
 *   duration on the way to a bud is fixed by the term;
 * - the extra element in a choice has primary duration 0, so the buds
 *   below it open when they would without it;
 * - a finished rule has no bud times, whatever its elements' durations.
 *
 * Elements still copy the context into their values, and a choice still
 * changes the shape and the buds' paths.
 */
export const arbFixedTimingRuleTerm: fc.Arbitrary<RuleTerm> = ruleTermOfDepth(RULE_TERM_DEPTH, {
  element: arbUnstretchedElementTerm,
  choice: paddedChoice(arbInstantPrimaryElementTerm),
  leaves: [finishedLeaf],
}).filter(withinSize)

// ---------------------------------------------------------------------
// Shoots as data
// ---------------------------------------------------------------------

// A shoot at most `depth + 1` elements deep with at most three slots per
// element: 40 elements at depth 3, and usually far fewer. `end` is what a
// slot holds when it holds no element. The root is an element 19 times in
// 20, so that few generated shoots are empty.
function shootOfDepth<R>(depth: number, end: fc.Arbitrary<Shoot<R>>, endWeight = 1): fc.Arbitrary<Shoot<R>> {
  const children = depth === 0 ? fc.constant([]) : fc.array(shootOfDepth(depth - 1, end, 8), { maxLength: 3 })
  return fc.oneof(
    { withCrossShrink: true },
    { weight: endWeight, arbitrary: end },
    {
      weight: 19,
      arbitrary: fc
        .tuple(arbElement, children)
        .map(([element, slots]): Shoot<R> => ({ kind: 'element', element, children: slots })),
    },
  )
}

const SHOOT_DEPTH = 3

/**
 * A shoot with no open buds, generated as a tree and not grown by a rule.
 * For laws about `growth` and `sample` that hold of any finished shoot
 * (T1, T3, T5): it shrinks further than a rule term with a context does.
 */
export const arbFinishedShoot: fc.Arbitrary<Shoot<never>> = shootOfDepth<never>(SHOOT_DEPTH, fc.constant({ kind: 'closed' }))

/**
 * A shoot generated as a tree, with open buds. The buds' contexts are
 * generated independently: their paths and seeds are not the ones the
 * operations would assign. For folds over a shoot (bud counts and times);
 * not for the identity laws.
 */
export const arbShoot: fc.Arbitrary<Shoot<Rest>> = shootOfDepth<Rest>(
  SHOOT_DEPTH,
  fc.oneof(
    { weight: 1, arbitrary: fc.constant<Shoot<Rest>>({ kind: 'closed' }) },
    { weight: 2, arbitrary: arbContext.map((ctx): Shoot<Rest> => ({ kind: 'bud', ctx })) },
  ),
)

// ---------------------------------------------------------------------
// Equalities
// ---------------------------------------------------------------------

/** Equality of shoots whose buds carry `Rest`. */
export const eqRestShoot: Eq<Shoot<Rest>> = eqShoot(eqRest)

/** Equality of shoots with no open buds. There is no `rest` to compare. */
export const eqFinishedShoot: Eq<Shoot<never>> = eqShoot<never>(() => true)

/**
 * Equality of two rules, as far as a test can see it: equal shoots from
 * each of the contexts given. Two rules are equal when this holds at
 * every context. Throws when given no contexts, where any two rules would
 * compare equal and a law would pass without being checked.
 */
export function eqRulesAt(contexts: readonly Context<Rest>[]): Eq<Rule<Rest, Rest>> {
  return (f, g) => {
    if (contexts.length === 0) throw new Error('no contexts to compare the rules at')
    return contexts.every((c) => eqRestShoot(f(c), g(c)))
  }
}

/** `eqRulesAt` on the rules two terms describe. */
export function eqRuleTermsAt(contexts: readonly Context<Rest>[]): Eq<RuleTerm> {
  const eq = eqRulesAt(contexts)
  return (a, b) => eq(interpret(a), interpret(b))
}

/**
 * A rule term together with contexts to compare it at.
 *
 * A law between rules is an equation between functions, and the checkers
 * in laws.ts take one fixed equality. So the contexts travel with the
 * generated rules: `thenProbed` keeps the contexts of both operands, and
 * `eqProbedRule` compares at the contexts of both sides. Each run of
 * `law.associative(arbProbedRule, thenProbed, eqProbedRule)` therefore
 * compares at three to six freshly generated contexts, which shrink and
 * print with the terms.
 */
export interface ProbedRule {
  readonly term: RuleTerm
  readonly at: readonly Context<Rest>[]
}

/**
 * A rule term with no contexts of its own: for a constant in a law
 * (`probed(budTerm)` as the identity of `thenProbed`). It is compared at
 * the contexts of whatever it is combined or compared with; comparing two
 * of these with each other throws.
 */
export function probed(term: RuleTerm): ProbedRule {
  return { term, at: [] }
}

export function thenProbed(first: ProbedRule, second: ProbedRule): ProbedRule {
  return { term: thenTerm(first.term, second.term), at: [...first.at, ...second.at] }
}

export const eqProbedRule: Eq<ProbedRule> = (a, b) => eqRuleTermsAt([...a.at, ...b.at])(a.term, b.term)

/** A rule term with one or two contexts to compare it at. */
export const arbProbedRule: fc.Arbitrary<ProbedRule> = fc.record({
  term: arbRuleTerm,
  at: fc.array(arbContext, { minLength: 1, maxLength: 2 }),
})

// ---------------------------------------------------------------------
// Slots of a shoot
// ---------------------------------------------------------------------

/** One slot of a shoot: its path and what it holds, without what grows below it. */
export type SlotAt<R> =
  | { readonly path: Path; readonly kind: 'bud'; readonly ctx: Context<R> }
  | { readonly path: Path; readonly kind: 'closed' }
  | { readonly path: Path; readonly kind: 'element'; readonly element: Element }

/**
 * Every slot of a shoot whose own slot is at `root`, parents before
 * children, slots in order. The paths are positions in the tree, counted
 * here; a bud's `ctx.path` is what the operations recorded.
 */
export function slots<R>(shoot: Shoot<R>, root: Path = []): SlotAt<R>[] {
  switch (shoot.kind) {
    case 'bud':
      return [{ path: root, kind: 'bud', ctx: shoot.ctx }]
    case 'closed':
      return [{ path: root, kind: 'closed' }]
    case 'element':
      return [
        { path: root, kind: 'element', element: shoot.element },
        ...shoot.children.flatMap((child, i) => slots(child, [...root, i])),
      ]
  }
}

/** Two slots are equal when their paths are and they hold the same thing: equal elements, equal bud contexts, or closed. */
export function eqSlot<R>(eqRestOf: Eq<R>): Eq<SlotAt<R>> {
  return (a, b) => {
    if (!eqPath(a.path, b.path)) return false
    switch (a.kind) {
      case 'bud':
        return (
          b.kind === 'bud' && eqPath(a.ctx.path, b.ctx.path) && a.ctx.seed === b.ctx.seed && eqRestOf(a.ctx.rest, b.ctx.rest)
        )
      case 'closed':
        return b.kind === 'closed'
      case 'element':
        return b.kind === 'element' && eqElement(a.element, b.element)
    }
  }
}
