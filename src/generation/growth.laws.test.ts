// The time laws of RFC 002 (T1 to T6), the equation that fails once time
// is normalised (XT1), and the timing measurements (C3, C4).
//
// What the tests compare the core with. The RFC gives start times, the
// settle time and a drawing in terms of the tree and of each element's
// life. Those definitions are restated below as small functions over the
// shoot and the life *terms* (`durationOf`, `changesOf`, `inTree`), so a
// test compares what `growth`, `settle` and `sample` return with the RFC's
// definition and not with the core's own intermediate results
// (`Timed.life`, `lifeOf`, `budTimes`).
//
// Exactness. The laws are statements about real numbers. Every
// duration generated is a multiple of 0.5 and every value a small integer,
// so the sums and maxima taken here are exact and the tests compare with
// ===. Times to sample at are multiples of 1/128 for the same reason. No
// test in this file uses a tolerance.

import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  arbContext,
  arbDuration,
  arbDurationSeconds,
  arbElementTerm,
  arbFinishedShoot,
  arbFixedTimingRuleTerm,
  arbFraction,
  arbKey,
  arbPlantInput,
  arbPosition,
  arbPositiveDuration,
  arbRootContext,
  arbRuleTerm,
  arbValue,
  atSlot,
  budTerm,
  elementTerm,
  eqContext,
  eqFinishedShoot,
  growTerm,
  interpret,
  interpretElement,
  interpretFinished,
  readingEverything,
  slots,
  thenTerm,
  timeAt,
  withRestTerm,
} from '../testing/arbitraries'
import type { Rest, RuleTerm } from '../testing/arbitraries'
import { Counterexample, law } from '../testing/laws'
import {
  budTimes,
  eqDrawing,
  eqGrowth,
  fractionOf,
  frame,
  growPlant,
  growth,
  latestBudTime,
  normalise,
  sample,
  settle,
} from './growth'
import type { Drawing, Drawn, Growth, Timed } from './growth'
import { change, concurrent, instant, pause, sequential } from './life'
import type { Key, Life } from './life'
import { bud, closed, elements, eqElement, eqPath, rootContext, seedAt } from './tree'
import type { Context, Element, Path, Placed, Shoot } from './tree'

// ---------------------------------------------------------------------
// The RFC's definitions, restated over terms
// ---------------------------------------------------------------------

// The duration of a life: E3 read as a definition.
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

// One change atom of a life, with when it begins and ends counted from the
// start of the life (§Life: `b` after `a` is shifted later by d(a)).
interface TimedChange {
  readonly key: Key
  readonly begin: number
  readonly end: number
  readonly from: number
  readonly to: number
}

function changesOf(life: Life, begin = 0): TimedChange[] {
  switch (life.kind) {
    case 'pause':
      return []
    case 'change':
      return [{ key: life.key, begin, end: begin + life.duration, from: life.from, to: life.to }]
    case 'sequential':
      return [...changesOf(life.first, begin), ...changesOf(life.second, begin + durationOf(life.first))]
    case 'concurrent':
      return [...changesOf(life.left, begin), ...changesOf(life.right, begin)]
  }
}

// The changes of an element's life, primary · secondary. Generated
// elements have no clash, so each key appears once.
function changesOfElement(element: Element): TimedChange[] {
  return [...changesOf(element.primary), ...changesOf(element.secondary, durationOf(element.primary))]
}

// An element of a shoot, found by walking the tree: its path, the element
// in the slot above it, and the start time §Growth gives it (0 at the
// root, otherwise the parent's start plus the parent's primary duration).
interface InTree {
  readonly path: Path
  readonly element: Element
  readonly parent: Element | null
  readonly start: number
}

// Parents before children, slots in order.
function inTree<R>(shoot: Shoot<R>, path: Path = [], parent: Element | null = null, start = 0): InTree[] {
  if (shoot.kind !== 'element') return []
  const childStart = start + durationOf(shoot.element.primary)
  return [
    { path, element: shoot.element, parent, start },
    ...shoot.children.flatMap((child, i) => inTree(child, [...path, i], shoot.element, childStart)),
  ]
}

// The latest element start or end of a change in a shoot, read from
// the tree and the life terms. Used only to build the shoots of
// `arbShootEndingInAStart`; no test compares `settle` with it.
function lastEvent<R>(shoot: Shoot<R>): number {
  return Math.max(
    0,
    ...inTree(shoot).flatMap(({ element, start }) => [start, ...changesOfElement(element).map(({ end }) => start + end)]),
  )
}

// ---------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------

// The one entry of a growth at a path. Throws when there is none or more
// than one, so a law that reads a start time also checks the path is there
// once.
function timedAt(g: Growth, path: Path): Timed {
  const found = g.timed.filter((timed) => eqPath(timed.path, path))
  if (found.length !== 1) throw new Error(`${found.length} elements of the growth at [${path.join('.')}], expected 1`)
  return found[0]
}

function sameKey(a: Key, b: Key): boolean {
  return a.property === b.property && a.source === b.source
}

// A drawn element's properties as a sorted list of strings, so that two
// sets of (key, value) compare with toEqual whatever order they are in.
function propertySet(properties: readonly { readonly key: Key; readonly value: number }[]): string[] {
  return properties.map(({ key, value }) => `${key.property}/${key.source} = ${value}`).sort()
}

function mapElements<R>(shoot: Shoot<R>, f: (element: Element, path: Path) => Element, path: Path = []): Shoot<R> {
  if (shoot.kind !== 'element') return shoot
  return {
    kind: 'element',
    element: f(shoot.element, path),
    children: shoot.children.map((child, i) => mapElements(child, f, [...path, i])),
  }
}

// The life with every change that goes nowhere (from equal to to) given
// somewhere to go. Durations, keys and so start times are unchanged.
function everyChangeMoving(life: Life): Life {
  switch (life.kind) {
    case 'pause':
      return life
    case 'change':
      return life.from === life.to ? change(life.key, life.duration, life.from, life.from + 1) : life
    case 'sequential':
      return sequential(everyChangeMoving(life.first), everyChangeMoving(life.second))
    case 'concurrent':
      return concurrent(everyChangeMoving(life.left), everyChangeMoving(life.right))
  }
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const part of Object.values(value) as unknown[]) deepFreeze(part)
  }
  return value
}

// ---------------------------------------------------------------------
// Local generators
// ---------------------------------------------------------------------

// A time before the settle time, as a fraction of it: a multiple of 1/64
// from -1/8 up to but not including 1.
const arbFractionBeforeSettling: fc.Arbitrary<number> = fc.integer({ min: -8, max: 63 }).map((n) => n / 64)

// How long after the settle time to sample: nothing, up to ten units in
// steps of 1/64, a whole number of units up to a million, or any double up
// to 1e9 (most of which are very small: fc.double is even over the
// representable doubles). Adding a number that is not negative never gives
// a smaller one, in floating point as in the reals, so `settle + later` is
// at or after the settle time whatever `later` is. It is only compared
// with (>=), never tested for equality with a sum.
const arbLater: fc.Arbitrary<number> = fc.oneof(
  { weight: 1, arbitrary: fc.constant(0) },
  { weight: 3, arbitrary: fc.integer({ min: 1, max: 640 }).map((n) => n / 64) },
  { weight: 2, arbitrary: fc.integer({ min: 1, max: 1_000_000 }) },
  { weight: 1, arbitrary: fc.double({ min: 0, max: 1e9, noNaN: true }) },
)

// Any double, infinities included and NaN left out: for the warps, which
// take whatever number a scrubber or a clock hands them.
const arbAnyNumber: fc.Arbitrary<number> = fc.double({ noNaN: true })

// A number for a warp to take: any double, or a position on and just
// around [0, 1]. Any double alone would leave the inside of the interval
// unchecked: fc.double draws evenly from the representable doubles, so two
// draws almost never both fall inside (0, 1) far enough from 0 to tell
// apart once scaled. With any double alone, a warp that ran backwards
// between its two ends failed the monotone check in one of two runs of
// the suite, and one that ran backwards within the duration in neither.
const arbWarped: fc.Arbitrary<number> = fc.oneof(arbAnyNumber, arbPosition)

// A finished shoot in which every change goes somewhere.
const arbShootOfMovingChanges: fc.Arbitrary<Shoot<never>> = arbFinishedShoot.map((shoot) =>
  mapElements(shoot, (element) => ({
    ...element,
    primary: everyChangeMoving(element.primary),
    secondary: everyChangeMoving(element.secondary),
  })),
)

// A finished shoot whose last event is an element starting, with nothing
// changing afterwards: any shoot, and beside it an internode that only
// waits and then bears a leaf with an instant life. The leaf starts at the
// shoot's last event or up to 4 units after it.
//
// `arbFinishedShoot` almost never ends this way (3 shoots in 1000): its
// elements nearly all have a change, and a change ends at or after its
// element's start. It is the case that decides whether the settle time
// counts element starts, and whether an element is drawn at the instant it
// starts.
const arbShootEndingInAStart: fc.Arbitrary<Shoot<never>> = fc
  .tuple(arbFinishedShoot, arbDuration)
  .map(([shoot, gap]) => {
    const still = (kind: string, primary: Life): Element => ({ kind, values: {}, primary, secondary: instant })
    const leaf: Shoot<never> = { kind: 'element', element: still('leaf', instant), children: [] }
    const wait: Shoot<never> = {
      kind: 'element',
      element: still('internode', pause(lastEvent(shoot) + gap)),
      children: [leaf],
    }
    return { kind: 'element', element: still('internode', instant), children: [shoot, wait] }
  })

// A finished shoot whose last event is the end of a change that goes
// nowhere (from equal to to): any shoot, and beside it an internode whose
// one change holds a value from 0 until `gap` after the shoot's last
// event. `quiet` is that last event, after which nothing drawn changes;
// `end` is when the hold ends.
const arbShootEndingInAHold: fc.Arbitrary<{ shoot: Shoot<never>; quiet: number; end: number }> = fc
  .tuple(arbFinishedShoot, arbPositiveDuration, arbKey, arbValue)
  .map(([shoot, gap, key, value]) => {
    const quiet = lastEvent(shoot)
    const end = quiet + gap
    const holding: Element = { kind: 'internode', values: {}, primary: change(key, end, value, value), secondary: instant }
    const root: Element = { kind: 'internode', values: {}, primary: instant, secondary: instant }
    return {
      shoot: { kind: 'element', element: root, children: [shoot, { kind: 'element', element: holding, children: [] }] },
      quiet,
      end,
    }
  })

// ---------------------------------------------------------------------
// T2 and XT1 share one comparison, read on two clocks
// ---------------------------------------------------------------------

// How a growth's times are read. T2 is stated in growth units; XT1 is the
// same statement with each growth's time divided by its own settle time,
// which is what the scrubber shows.
interface Clock {
  // A start time of `g`, as this clock reads it.
  readonly read: (g: Growth, start: number) => number
  // The time in growth units at which `g` shows this clock's reading `x`.
  readonly timeOf: (g: Growth, x: number) => number
}

const GROWTH_UNITS: Clock = { read: (_g, start) => start, timeOf: (_g, x) => x }

// A growth that settles at 0 has every start at 0. Division is correctly
// rounded, so two quotients that are equal as real numbers are equal
// doubles: a difference found on this clock is a real one.
const NORMALISED: Clock = {
  read: (g, start) => (settle(g) === 0 ? 0 : start / settle(g)),
  timeOf: (g, x) => normalise(g)(x),
}

// `f` grown alone and `f` continued with `g`, from one context, and the
// elements that are `f`'s.
//
// T2 says "the start times f alone gives them", and a start time is
// defined for a growth, which has no open buds. So "f alone" is
// then(f, closed): J1 says closing the buds keeps the shoot. And
// then(then(f, g), closed) = then(f, then(g, closed)) by F1, so both sides
// are `f` continued with some rule that leaves nothing open, and the law
// says which rule that is does not move anything of `f`'s.
interface Continued {
  readonly own: readonly Placed[]
  readonly alone: Growth
  readonly both: Growth
}

function continued(f: RuleTerm, g: RuleTerm, c: Context<Rest>): Continued {
  return {
    // Read from the open shoot, not from either growth. Paths are counted
    // from the slot the rule was grown in, as `growth` counts them.
    own: elements(interpret(f)(c)),
    alone: growth(interpretFinished(f)(c)),
    both: growth(interpretFinished(thenTerm(f, g))(c)),
  }
}

// Whether `f`'s elements are the same in both growths on a clock: each is
// there, is the element `f` grew, and starts at the same reading; and at
// the reading `x` the drawing of `both`, cut down to `f`'s elements, is
// the drawing of `alone`.
function prefixAgrees(clock: Clock, { own, alone, both }: Continued, x: number): boolean {
  const isOwn = (path: Path): boolean => own.some((placed) => eqPath(placed.path, path))
  return (
    alone.timed.length === own.length &&
    own.every(({ path, element }) => {
      const before = timedAt(alone, path)
      const after = timedAt(both, path)
      return (
        eqElement(before.element, element) &&
        eqElement(after.element, element) &&
        clock.read(alone, before.start) === clock.read(both, after.start)
      )
    }) &&
    eqDrawing(
      sample(alone, clock.timeOf(alone, x)),
      sample(both, clock.timeOf(both, x)).filter((drawn) => isOwn(drawn.path)),
    )
  )
}

// ---------------------------------------------------------------------
// Time
// ---------------------------------------------------------------------

describe('time laws (RFC 002)', () => {
  it('T1: every element starts exactly when the primary duration of its parent ends, and the root element at 0', () => {
    // The recurrence itself, on the start times `growth` returns: the
    // parent of each element is found in the tree, and both start times
    // are looked up by path. The secondary phase must not enter into it;
    // two generated elements in three have one.
    const causal = (shoot: Shoot<never>): void => {
      const g = growth(shoot)
      const want = inTree(shoot)
      // One start time for each element of the tree: none left out, none
      // added. (`timedAt` throws on a path that is there twice.)
      expect(g.timed.length).toBe(want.length)
      for (const { path, element, parent } of want) {
        const timed = timedAt(g, path)
        expect(eqElement(timed.element, element)).toBe(true)
        if (parent === null) expect(timed.start).toBe(0)
        else expect(timed.start).toBe(timedAt(g, path.slice(0, -1)).start + durationOf(parent.primary))
      }
    }
    law.holds(arbRuleTerm, arbContext, (term, c) => causal(interpretFinished(term)(c)))
    // Shoots as data are deeper and wider than a rule term grows.
    law.holds(arbFinishedShoot, causal)
  })

  it('T2: then(f, g) gives the elements of f the start times and lives that f alone gives them', () => {
    law.holds(arbRuleTerm, arbRuleTerm, arbContext, arbPosition, (f, g, c, position) => {
      const grown = continued(f, g, c)
      return prefixAgrees(GROWTH_UNITS, grown, timeAt(grown.both, position))
    })
  })

  it('XT1: prefix fails once the time of each growth is normalised to [0, 1]', () => {
    expect(() =>
      law.holds(arbRuleTerm, arbRuleTerm, arbContext, arbFraction, (f, g, c, fraction) =>
        prefixAgrees(NORMALISED, continued(f, g, c), fraction),
      ),
    ).toThrow(Counterexample)

    // The smallest case: g adds an element that is still changing after
    // everything of f's has finished, so the settle time moves from 1 to 2
    // and every fraction of it means a later time.
    const length: Key = { property: 'length', source: 'growth' }
    const extend = change(length, 1, 0, 1)
    const stem = elementTerm({ kind: 'internode', primary: extend })
    const f = growTerm(stem, growTerm(elementTerm({ kind: 'leaf' })), budTerm)
    const g = growTerm(elementTerm({ kind: 'petal', primary: extend }))
    const grown = continued(f, g, rootContext(1, { order: 0, index: 0 }))
    const { alone, both } = grown
    const leaf: Path = [0]

    // In growth units nothing of f's moved (T2).
    expect(timedAt(alone, leaf).start).toBe(1)
    expect(timedAt(both, leaf).start).toBe(1)
    expect(prefixAgrees(GROWTH_UNITS, grown, 0.5)).toBe(true)

    // Normalised, the leaf starts at the end of one growth and half-way
    // through the other.
    expect(settle(alone)).toBe(1)
    expect(settle(both)).toBe(2)
    expect(NORMALISED.read(alone, timedAt(alone, leaf).start)).toBe(1)
    expect(NORMALISED.read(both, timedAt(both, leaf).start)).toBe(0.5)

    // And half-way along the scrubber the two show different plants: the
    // stem at half its length with no leaf, against the stem at full
    // length with its leaf.
    const half = (g2: Growth): Drawing => sample(g2, normalise(g2)(0.5))
    expect(half(alone).map((drawn) => drawn.path)).toEqual([[]])
    expect(propertySet(half(alone)[0].properties)).toEqual(['length/growth = 0.5'])
    expect(half(both).map((drawn) => drawn.path)).toEqual([[], [0], [1]])
    expect(propertySet(half(both)[0].properties)).toEqual(['length/growth = 1'])
  })

  it('T3: at every time from the settle time on, the drawing is the one at the settle time', () => {
    const settled = (g: Growth, later: number): boolean => eqDrawing(sample(g, settle(g) + later), sample(g, settle(g)))
    law.holds(arbFinishedShoot, arbLater, (shoot, later) => settled(growth(shoot), later))
    // A leaf that appears last has to be in the drawing at the settle
    // time, or it would arrive after it.
    law.holds(arbShootEndingInAStart, arbLater, (shoot, later) => settled(growth(shoot), later))
    law.holds(arbRuleTerm, arbRootContext, arbLater, (term, c, later) => settled(growth(interpretFinished(term)(c)), later))
  })

  // Whether the drawing at a fraction of the settle time (below 1) is not
  // yet the settled one.
  const notYet = (shoot: Shoot<never>, fraction: number): boolean => {
    const g = growth(shoot)
    const end = settle(g)
    fc.pre(end > 0)
    return !eqDrawing(sample(g, fraction * end), sample(g, end))
  }

  it('T3: the settle time is the earliest such time: at every time before it the drawing is a different one', () => {
    // Without this, T3 passes for any `settle` that is late enough.
    //
    // Stated for shoots in which every change goes somewhere (from differs
    // from to). `settle` is the latest element start or contribution end,
    // and a contribution that ends at the value it began with still
    // counts, though nothing drawn changes while it runs. With such a
    // change last, the drawing is already the settled one before the
    // settle time (the next test).
    law.holds(arbShootOfMovingChanges, arbFractionBeforeSettling, notYet)
    // An element appearing is a change whatever its life holds, so here
    // the condition is not needed.
    law.holds(arbShootEndingInAStart, arbFractionBeforeSettling, notYet)
  })

  it('T3: a change that ends on the value it began with still counts towards the settle time, so the drawing can settle earlier', () => {
    // The settle time is the latest element start or contribution end,
    // whatever the contribution's values are. RFC 002 words it as "the
    // latest moment at which anything is still changing"; the two differ
    // exactly here, and this test records which one the core computes.
    //
    // The smallest case: one element holding its length at 1 for 2 units.
    // The drawing is the same at every time from 0 on; the settle time
    // is 2.
    const holding: Element = {
      kind: 'internode',
      values: {},
      primary: change({ property: 'length', source: 'growth' }, 2, 1, 1),
      secondary: instant,
    }
    const one = growth({ kind: 'element', element: holding, children: [] })
    expect(settle(one)).toBe(2)
    expect(eqDrawing(sample(one, 0), sample(one, 2))).toBe(true)

    // In general: with such a hold as the last thing to end, the settle
    // time is the end of the hold, and from the last other event on the
    // drawing is already the settled one. Exact: both times are multiples
    // of 0.5 and the fraction a multiple of 1/8.
    law.holds(arbShootEndingInAHold, arbFraction, ({ shoot, quiet, end }, fraction) => {
      const g = growth(shoot)
      const t = quiet + fraction * (end - quiet)
      return settle(g) === end && eqDrawing(sample(g, t), sample(g, end))
    })
    // So "the drawing differs at every time before the settle time" is not
    // a law without the condition of the test above. Three of these cases
    // in ten sample at or after the last other event (measured on 20 000).
    expect(() =>
      law.holds(arbShootEndingInAHold, arbFractionBeforeSettling, ({ shoot }, fraction) => notYet(shoot, fraction)),
    ).toThrow(Counterexample)
  })

  it('T4: sampling is a pure function of the rule, the context and t', () => {
    law.holds(arbRuleTerm, arbRootContext, arbPosition, arbPosition, (term, c, position, elsewhere) => {
      // Frozen all the way down, so a write to the shoot or to the growth
      // while sampling throws. (Modules are strict.)
      const g = deepFreeze(growth(deepFreeze(interpretFinished(term)(c))))
      const t = timeAt(g, position)
      const first = sample(g, t)
      const firstAsSampled = structuredClone(first)

      // Scrubbing: away to another time and back. The drawing handed out
      // first is not altered by sampling again, and coming back gives it
      // again. Each is compared with a copy taken when it was sampled, so
      // a drawing rewritten in place cannot be compared with itself.
      const away = sample(g, timeAt(g, elsewhere))
      const awayAsSampled = structuredClone(away)
      expect(first).toEqual(firstAsSampled)
      expect(eqDrawing(sample(g, t), firstAsSampled)).toBe(true)
      expect(away).toEqual(awayAsSampled)

      // The same rule, context and times, from inputs that share no object
      // with the first and sampled in the other order.
      const twin = growth(interpretFinished(structuredClone(term))(structuredClone(c)))
      expect(eqDrawing(sample(twin, timeAt(twin, elsewhere)), awayAsSampled)).toBe(true)
      expect(eqDrawing(sample(twin, t), firstAsSampled)).toBe(true)

      // Scrubbed to the end and then back to before the start, the canvas
      // is empty again: no element has started before 0. This is the one
      // comparison here with something other than another sample, so it
      // also fails for a `sample` that remembers the latest time it has
      // ever been given and would otherwise agree with itself throughout.
      expect(sample(g, settle(g)).length).toBe(g.timed.length)
      expect(sample(g, -1)).toEqual([])
    })
  })

  it('T5: the drawing at the settle time has exactly the elements of the shoot, each property at its final value', () => {
    const whole = (shoot: Shoot<never>): void => {
      const g = growth(shoot)
      const drawing = sample(g, settle(g))
      const want = inTree(shoot)
      // Exactly the elements of the tree, parents first and slots in
      // order.
      expect(drawing.map((drawn) => drawn.path)).toEqual(want.map((placed) => placed.path))
      drawing.forEach((drawn, i) => {
        const { element } = want[i]
        expect(drawn.kind).toBe(element.kind)
        expect(drawn.values).toEqual(element.values)
        // One property for each change in the element's life, at the value
        // that change ends on: read from the life terms, not from the
        // meaning the growth keeps.
        expect(propertySet(drawn.properties)).toEqual(
          propertySet(changesOfElement(element).map(({ key, to }) => ({ key, value: to }))),
        )
      })
    }
    law.holds(arbFinishedShoot, whole)
    law.holds(arbRuleTerm, arbRootContext, (term, c) => whole(interpretFinished(term)(c)))
    // The leaf that starts at the settle time is one of the elements: "has
    // started" includes the instant of starting.
    law.holds(arbShootEndingInAStart, whole)
  })

  it('T5: an element is drawn from its start time on and is absent before it', () => {
    // Sampled at, just before and just after the start of one of the
    // elements, where arriving a step early or late would show.
    const arbOffset = fc.oneof(
      fc.constant(0),
      fc.integer({ min: -128, max: 128 }).map((n) => n / 64),
    )
    law.holds(arbFinishedShoot, fc.nat(), arbOffset, (shoot, n, offset) => {
      const want = inTree(shoot)
      fc.pre(want.length > 0)
      const t = want[n % want.length].start + offset
      const drawn = sample(growth(shoot), t).map((element) => element.path)
      expect(drawn).toEqual(want.filter((placed) => placed.start <= t).map((placed) => placed.path))
    })
  })

  it('T6: two plants that differ only in duration have the same growth, and the same drawing at the same fraction of their durations', () => {
    law.holds(
      arbRuleTerm,
      arbPlantInput,
      arbDurationSeconds,
      arbFraction,
      arbLater,
      (term, input, otherSeconds, fraction, later) => {
        const rule = interpretFinished(term)
        const one = growPlant(rule, input)
        const other = growPlant(rule, { ...input, durationSeconds: otherSeconds })

        // The same tree, start times and lives in growth units.
        expect(eqFinishedShoot(one.growth.shoot, other.growth.shoot)).toBe(true)
        expect(eqGrowth(one.growth, other.growth)).toBe(true)

        // The same drawing at the same fraction. No tolerance: the
        // fraction is a multiple of 1/8 and each duration a multiple of
        // 1/4 s, so `fraction * duration` is exact and dividing it by the
        // duration in `fractionOf` gives the fraction back exactly.
        const atFraction = frame(one, fraction * input.durationSeconds)
        expect(eqDrawing(atFraction, frame(other, fraction * otherSeconds))).toBe(true)

        // What the fraction is a fraction of: the plant starts at 0 s, has
        // settled when its duration is up (the last frame is the image),
        // and holds still after that.
        const image = sample(one.growth, settle(one.growth))
        expect(eqDrawing(frame(one, 0), sample(one.growth, 0))).toBe(true)
        expect(eqDrawing(frame(one, input.durationSeconds), image)).toBe(true)
        expect(eqDrawing(frame(one, input.durationSeconds + later), image)).toBe(true)
        expect(eqDrawing(frame(other, otherSeconds), image)).toBe(true)
      },
    )
  })

  it('T6: a rule grown as a plant is handed the root context and nothing else, so it cannot read the duration', () => {
    // The generated rules read only seed, path and rest, so the test above
    // would not notice a duration passed in some other field.
    law.holds(arbPlantInput, (input) => {
      const handed: unknown[] = []
      growPlant<Rest>((c) => {
        handed.push(c)
        return closed(c)
      }, input)
      expect(handed).toStrictEqual([{ path: [], seed: input.seed, rest: input.rest }])
    })
  })

  it('a plant carries the input it was grown from, so the seed of each of its slots can be found again', () => {
    // Principle 2: a generated structure carries its seed lineage. An
    // element holds no seed; its slot's seed is seedAt(root seed, path)
    // (I1), so the plant has to keep the root seed. The elements here
    // record the seed they were handed, which is what is compared.
    law.holds(arbRuleTerm, arbPlantInput, (term, input) => {
      const plant = growPlant(interpretFinished(readingEverything(term)), input)
      expect(plant.input).toStrictEqual(input)
      return plant.growth.timed.every(({ path, element }) => element.values.seed === seedAt(plant.input.seed, path))
    })
  })

  it('T6: normalise is a monotone warp from [0, 1] onto the growth, and takes 1 to the settle time exactly', () => {
    law.holds(arbFinishedShoot, arbWarped, arbWarped, (shoot, a, b) => {
      const g = growth(shoot)
      const warp = normalise(g)
      const end = settle(g)
      const [low, high] = a <= b ? [a, b] : [b, a]
      return (
        warp(0) === 0 &&
        warp(1) === end &&
        warp(low) <= warp(high) &&
        // A scrubber value outside [0, 1] is held at the nearer end.
        warp(low) >= 0 &&
        warp(high) <= end &&
        (low > 0 || warp(low) === 0) &&
        (high < 1 || warp(high) === end)
      )
    })
    // Between the ends it is that fraction of the settle time, which is
    // what normalising means: a warp that stayed at 0 until the end, or
    // eased, is monotone and keeps both ends. Exact: the fraction is a
    // multiple of 1/8 and the settle time a multiple of 0.5.
    law.holds(arbFinishedShoot, arbFraction, (shoot, fraction) => {
      const g = growth(shoot)
      return normalise(g)(fraction) === fraction * settle(g)
    })
  })

  it('T6: fractionOf is a monotone warp from seconds onto [0, 1], and rejects a duration that is not finite and positive', () => {
    const arbSeconds = fc.oneof(arbDurationSeconds, fc.double({ min: Number.MIN_VALUE, max: Number.MAX_VALUE, noNaN: true }))
    // The two times are positions scaled by the duration, so that about
    // half of them fall within it whatever the duration is.
    law.holds(arbSeconds, arbWarped, arbWarped, (durationSeconds, positionA, positionB) => {
      const warp = fractionOf(durationSeconds)
      const [a, b] = [positionA * durationSeconds, positionB * durationSeconds]
      const [low, high] = a <= b ? [a, b] : [b, a]
      return (
        warp(0) === 0 &&
        warp(durationSeconds) === 1 &&
        warp(low) <= warp(high) &&
        warp(low) >= 0 &&
        warp(high) <= 1 &&
        (low > 0 || warp(low) === 0) &&
        (high < durationSeconds || warp(high) === 1)
      )
    })
    // Within the duration it is seconds over duration. Exact on these
    // inputs (a multiple of 1/8 of a multiple of 1/4 s), which is also
    // what lets the first T6 test compare drawings with ===.
    law.holds(
      arbDurationSeconds,
      arbFraction,
      (durationSeconds, fraction) => fractionOf(durationSeconds)(fraction * durationSeconds) === fraction,
    )

    const arbNotADuration = fc.oneof(
      fc.constantFrom(0, -0, NaN, Infinity, -Infinity),
      fc.double({ min: -Number.MAX_VALUE, max: -Number.MIN_VALUE, noNaN: true }),
    )
    law.holds(arbNotADuration, (durationSeconds) => {
      expect(() => fractionOf(durationSeconds)).toThrow(RangeError)
    })
  })
})

// ---------------------------------------------------------------------
// Timing as measurement: (max, +), with -Infinity for no open buds
// ---------------------------------------------------------------------

describe('timing measurements (RFC 002)', () => {
  it('C3: the latest bud time of grow(e, f1..fn) is the primary duration of e plus the latest among the children', () => {
    // The two rules with no element fix the scale: a bud opens at 0, and a
    // shoot with no open bud has -Infinity. Without them a measurement
    // that answered -Infinity for every shoot would satisfy C3 and C4.
    law.holds(arbContext, (c) => latestBudTime(bud(c)) === 0 && latestBudTime(closed(c)) === -Infinity)

    law.holds(arbElementTerm, fc.array(arbRuleTerm, { maxLength: 3 }), arbContext, (e, fs, c) => {
      const primary = durationOf(interpretElement(e)(c).primary)
      const below = fs.map((f, i) => latestBudTime(interpret(f)(atSlot(c, i))))
      // With no children, or none that leaves a bud open, the maximum is
      // -Infinity and so is the sum.
      return latestBudTime(interpret(growTerm(e, ...fs))(c)) === primary + Math.max(-Infinity, ...below)
    })
  })

  it('C4: for g whose bud times do not depend on the context, the latest bud time of then(f, g) is latest(f) + latest(g)', () => {
    // `g` is measured at a context that has nothing to do with where
    // then(f, g) grows it. -Infinity + a finite time is -Infinity: when
    // either rule leaves no bud open, neither does then(f, g).
    law.holds(arbRuleTerm, arbFixedTimingRuleTerm, arbContext, arbContext, (f, g, c, elsewhere) => {
      const latest = latestBudTime(interpret(thenTerm(f, g))(c))
      return latest === latestBudTime(interpret(f)(c)) + latestBudTime(interpret(g)(elsewhere))
    })
  })

  it('C4: the condition is needed: for a g that reads its context, the sum is not the latest bud time', () => {
    expect(() =>
      law.holds(arbRuleTerm, arbRuleTerm, arbContext, (f, g, c) => {
        const latest = latestBudTime(interpret(thenTerm(f, g))(c))
        return latest === latestBudTime(interpret(f)(c)) + latestBudTime(interpret(g)(c))
      }),
    ).toThrow(Counterexample)

    // g's element takes 0.5 longer for each step of the index, and f hands
    // its bud an index of 1. Measured from the context the plant starts
    // at, where the index is 0, g's bud opens at 0; grown at f's bud it
    // opens at 0.5.
    const f = growTerm(elementTerm(), withRestTerm({ kind: 'set', rest: { order: 0, index: 1 } }, budTerm))
    const g = growTerm(elementTerm({ stretchBy: 'index' }), budTerm)
    const c = rootContext(1, { order: 0, index: 0 })
    expect(latestBudTime(interpret(f)(c))).toBe(0)
    expect(latestBudTime(interpret(g)(c))).toBe(0)
    expect(latestBudTime(interpret(thenTerm(f, g))(c))).toBe(0.5)
  })

  it('the latest bud time is the latest start among elements then grown at the buds', () => {
    // Ties the measurement to the growth it measures: a bud's time is when
    // whatever grows there starts (§Growth, and T2).
    const marker = growTerm(elementTerm({ kind: 'marker' }))
    law.holds(arbRuleTerm, arbContext, (f, c) => {
      const shoot = interpret(f)(c)
      const open = slots(shoot).flatMap((slot) => (slot.kind === 'bud' ? [slot] : []))
      const g = growth(interpretFinished(thenTerm(f, marker))(c))
      const times = budTimes(shoot)
      return (
        latestBudTime(shoot) === Math.max(-Infinity, ...open.map((slot) => timedAt(g, slot.path).start)) &&
        // Bud by bud: `budTimes` gives one time for each open bud, in slot
        // order, with the context that bud carries, and the time is when
        // the marker grown at that bud starts.
        times.length === open.length &&
        times.every(({ ctx, time }, i) => eqContext(ctx, open[i].ctx) && time === timedAt(g, open[i].path).start)
      )
    })
  })
})

// ---------------------------------------------------------------------
// Properties with no law id
// ---------------------------------------------------------------------

describe('growth, settle and sample', () => {
  it('two growths are equal exactly when their shoots are, closed slots included', () => {
    // §Growth: a growth is its shoot together with the start times, and
    // is determined by the shoot. Independent draws are equal only when
    // both are empty, so the two directions are also stated separately.
    law.holds(arbFinishedShoot, arbFinishedShoot, (a, b) => eqGrowth(growth(a), growth(b)) === eqFinishedShoot(a, b))
    law.holds(arbFinishedShoot, (shoot) => eqGrowth(growth(shoot), growth(structuredClone(shoot))))

    // One closed slot more on the root element: a different shoot and so
    // a different growth, though no element, start time or drawing
    // differs. A slot that grows nothing is closed, not absent (J3).
    law.holds(arbFinishedShoot, arbPosition, (shoot, position) => {
      fc.pre(shoot.kind === 'element')
      const wider: Shoot<never> = { ...shoot, children: [...shoot.children, { kind: 'closed' }] }
      const g = growth(shoot)
      const w = growth(wider)
      expect(w.timed.map((timed) => [timed.path, timed.start])).toEqual(g.timed.map((timed) => [timed.path, timed.start]))
      expect(eqDrawing(sample(w, timeAt(g, position)), sample(g, timeAt(g, position)))).toBe(true)
      expect(eqFinishedShoot(wider, shoot)).toBe(false)
      expect(eqGrowth(w, g)).toBe(false)
    })
  })

  it('two drawings that differ in one thing in one element are not equal', () => {
    // T2 to T6 compare drawings with eqDrawing, and nearly always two
    // drawings of the same elements. An equality that skipped the paths,
    // the kinds, the values or the property keys passed every one of them
    // when tried. §Growth: a drawing is the elements that have started,
    // each with its path and the value of every property, and two drawings
    // are equal when those are.
    const unused: Key = { property: 'bend', source: 'test' } // no generated life has this key
    law.holds(arbFinishedShoot, arbPosition, fc.nat(), (shoot, position, n) => {
      const g = growth(shoot)
      const drawing = sample(g, timeAt(g, position))
      expect(eqDrawing(drawing, structuredClone(drawing))).toBe(true)
      fc.pre(drawing.length > 0)
      const at = n % drawing.length
      const drawn = drawing[at]
      const withDrawn = (other: Drawn): Drawing => drawing.map((x, i) => (i === at ? other : x))
      const withProperties = (properties: Drawn['properties']): Drawing => withDrawn({ ...drawn, properties })
      const [first, ...others] = drawn.properties
      const different: Drawing[] = [
        withDrawn({ ...drawn, path: [...drawn.path, 0] }),
        withDrawn({ ...drawn, kind: `${drawn.kind}, other` }),
        withDrawn({ ...drawn, values: { ...drawn.values, bend: 1 } }),
        withProperties([...drawn.properties, { key: unused, value: 0 }]),
        // The last element left out: one drawing is the start of the other.
        drawing.slice(0, -1),
        // One property of the element: another value, another source,
        // another property name.
        ...(drawn.properties.length === 0
          ? []
          : [
              withProperties([{ key: first.key, value: first.value + 1 }, ...others]),
              withProperties([{ key: { property: first.key.property, source: 'other' }, value: first.value }, ...others]),
              withProperties([{ key: { property: 'other', source: first.key.source }, value: first.value }, ...others]),
            ]),
      ]
      for (const other of different) {
        expect(eqDrawing(drawing, other)).toBe(false)
        expect(eqDrawing(other, drawing)).toBe(false)
      }
    })
  })

  it('NaN is not a time: sample, both warps and frame reject it, and take an infinite time as before the start or after the end', () => {
    // NaN is neither before nor after any start time. Unchecked, sampling
    // at it drew nothing and clamping it gave NaN back, so a frame asked
    // for at NaN seconds was an empty canvas with no error.
    law.holds(arbRuleTerm, arbPlantInput, (term, input) => {
      const plant = growPlant(interpretFinished(term), input)
      const g = plant.growth
      expect(() => sample(g, NaN)).toThrow(RangeError)
      expect(() => normalise(g)(NaN)).toThrow(RangeError)
      expect(() => fractionOf(input.durationSeconds)(NaN)).toThrow(RangeError)
      expect(() => frame(plant, NaN)).toThrow(RangeError)

      const image = sample(g, settle(g))
      expect(sample(g, -Infinity)).toEqual([])
      expect(eqDrawing(sample(g, Infinity), image)).toBe(true)
      expect(eqDrawing(frame(plant, -Infinity), sample(g, 0))).toBe(true)
      expect(eqDrawing(frame(plant, Infinity), image)).toBe(true)
    })
  })

  it('two growths of one shoot with different start times are not equal', () => {
    // A Growth is a plain record, so one can be written whose start times
    // are not the ones its shoot gives. Equality reads them too.
    law.holds(arbFinishedShoot, fc.nat(), arbPositiveDuration, (shoot, n, delay) => {
      const g = growth(shoot)
      fc.pre(g.timed.length > 0)
      const late = n % g.timed.length
      const shifted: Growth = {
        shoot: g.shoot,
        timed: g.timed.map((timed, i) => (i === late ? { ...timed, start: timed.start + delay } : timed)),
      }
      return !eqGrowth(shifted, g) && !eqGrowth(g, shifted)
    })
  })

  it('two growths that list a different path, element or life for one element are not equal', () => {
    // As above, for the other things a growth lists for each element.
    // `sample` reads the list and not the shoot, so two growths that agree
    // on the shoot and the start times but not on a listed life draw
    // differently.
    law.holds(arbFinishedShoot, fc.nat(), fc.constantFrom('path', 'element', 'life'), (shoot, n, field) => {
      const g = growth(shoot)
      fc.pre(g.timed.length > 0)
      const at = n % g.timed.length
      const other = (timed: Timed): Timed => {
        switch (field) {
          case 'path':
            return { ...timed, path: [...timed.path, 0] }
          case 'element':
            return { ...timed, element: { ...timed.element, kind: `not ${timed.element.kind}` } }
          case 'life':
            return { ...timed, life: { ...timed.life, duration: timed.life.duration + 1 } }
        }
      }
      const altered: Growth = { shoot: g.shoot, timed: g.timed.map((timed, i) => (i === at ? other(timed) : timed)) }
      return !eqGrowth(altered, g) && !eqGrowth(g, altered)
    })
  })

  it('growth throws for an element whose life has a clash, and names its path', () => {
    law.holds(
      arbFinishedShoot,
      fc.nat(),
      arbKey,
      arbDuration,
      arbValue,
      arbValue,
      fc.boolean(),
      (shoot, n, key, duration, from, to, inPrimary) => {
        const want = inTree(shoot)
        fc.pre(want.length > 0)
        const { path: target } = want[n % want.length]
        // Two changes to one key that differ in duration and in where they
        // end: two contributions to that key, whatever else the element's
        // life holds.
        const clash = concurrent(change(key, duration, from, to), change(key, duration + 0.5, from, to + 1))
        const clashing = mapElements(shoot, (element, path) => {
          if (!eqPath(path, target)) return element
          return inPrimary
            ? { ...element, primary: concurrent(element.primary, clash) }
            : { ...element, secondary: sequential(element.secondary, clash) }
        })
        // The path as the message prints it, brackets included, so that a
        // parent's or a child's path does not match.
        expect(() => growth(clashing)).toThrow(`[${target.join('.')}]`)
      },
    )
  })

  it('the same change twice at once is one contribution, not a clash', () => {
    // §Life: two contributions with the same key, start and values are one.
    law.holds(arbKey, arbDuration, arbValue, arbValue, (key, duration, from, to) => {
      const once = change(key, duration, from, to)
      const element: Element = { kind: 'leaf', values: {}, primary: concurrent(once, once), secondary: pause(0) }
      const g = growth({ kind: 'element', element, children: [] })
      const image = sample(g, settle(g))
      expect(image.map((drawn) => propertySet(drawn.properties))).toEqual([propertySet([{ key, value: to }])])
    })
  })

  it('settle is 0 for a growth with no elements', () => {
    // One rule in fourteen grows no element (bud, closed and combinations
    // of them). Finished, each is the one closed slot.
    law.holds(arbRuleTerm, arbContext, arbPosition, (term, c, position) => {
      const shoot = interpretFinished(term)(c)
      fc.pre(elements(shoot).length === 0)
      const g = growth(shoot)
      return settle(g) === 0 && normalise(g)(position) === 0 && sample(g, timeAt(g, position)).length === 0
    })
  })

  it('a trailing pause does not move the settle time', () => {
    // A pause after everything else in an element's life lengthens the
    // life and changes nothing, so nothing is still changing during it.
    law.holds(arbFinishedShoot, arbPositiveDuration, (shoot, duration) => {
      const padded = mapElements(shoot, (element) => ({
        ...element,
        secondary: sequential(element.secondary, pause(duration)),
      }))
      const g = growth(shoot)
      const paddedGrowth = growth(padded)
      return settle(paddedGrowth) === settle(g) && eqDrawing(sample(paddedGrowth, settle(g)), sample(g, settle(g)))
    })
  })

  it('a property keeps its first value until its change begins and has its last value once the change has ended', () => {
    // §Life: each contribution is clamped to its first value before it
    // starts and its last value after it ends. T3 and T5 fix only the
    // settled drawing; this is what ties a drawing part-way through to the
    // lives. Between the two ends the value is only required to lie
    // strictly between them: that it moves linearly is a choice made in
    // life.ts and not in the RFC, and asserting the interpolated number
    // would repeat the core's formula.
    law.holds(arbFinishedShoot, arbPosition, (shoot, position) => {
      const g = growth(shoot)
      const t = timeAt(g, position)
      const drawing = sample(g, t)
      for (const { path, element, start } of inTree(shoot)) {
        if (start > t) continue
        const drawn = drawing.filter((candidate) => eqPath(candidate.path, path))
        expect(drawn.length).toBe(1)
        for (const { key, begin, end, from, to } of changesOfElement(element)) {
          const values = drawn[0].properties.filter((property) => sameKey(property.key, key)).map((property) => property.value)
          expect(values.length).toBe(1)
          const value = values[0]
          if (t >= start + end) expect(value).toBe(to)
          else if (t <= start + begin) expect(value).toBe(from)
          else if (from === to) expect(value).toBe(from)
          else expect(Math.min(from, to) < value && value < Math.max(from, to)).toBe(true)
        }
      }
    })
  })
})
