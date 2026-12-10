// Growth: a finished shoot with a start time for each element, and the
// function from time to a drawing (RFC 002, §Growth).
//
// Times are in growth units. Seconds and the [0, 1] scrubber range reach
// `sample` only through the warps at the end of this file.

import { clashes, contributionEnd, eqLifeMeaning, valueAt } from './life'
import type { Key, LifeMeaning } from './life'
import { eqElement, eqPath, eqShoot, eqValues, lifeOf, rootContext } from './tree'
import type { Context, Element, Path, Rule, Shoot } from './tree'

/** An element of a growth: where it is, what it is, when it starts, and the meaning of its life. */
export interface Timed {
  readonly path: Path
  readonly element: Element
  readonly start: number
  /** The meaning of `primary · secondary`, kept so that a frame does not recompute it. */
  readonly life: LifeMeaning
}

/**
 * A shoot with no open buds, with the start time of each of its elements.
 * Determined by the shoot. `timed` lists parents before children, slots in
 * order.
 */
export interface Growth {
  readonly shoot: Shoot<never>
  readonly timed: readonly Timed[]
}

function timedElements<R>(shoot: Shoot<R>, path: Path, start: number): Timed[] {
  if (shoot.kind !== 'element') return []
  const life = lifeOf(shoot.element)
  const clashing = clashes(life.whole)
  if (clashing.length > 0) {
    const keys = clashing.map((k) => `${k.property}/${k.source}`).join(', ')
    throw new Error(
      `element at [${path.join('.')}] has more than one contribution to ${keys}; how they combine is not defined (RFC 002, open question 1)`,
    )
  }
  // T1: a child starts when its parent's primary duration ends.
  const childStart = start + life.primaryDuration
  return [
    { path, element: shoot.element, start, life: life.whole },
    ...shoot.children.flatMap((child, i) => timedElements(child, [...path, i], childStart)),
  ]
}

/**
 * The growth of a finished shoot: the root element starts at 0. To finish
 * a shoot that still has open buds, continue it with `closed`.
 *
 * Paths are counted from the shoot's own root slot, which has the empty
 * path. For a plant that is the root of the plant. For a shoot grown from
 * any other context they are not the paths that context's slots carry.
 */
export function growth(shoot: Shoot<never>): Growth {
  return { shoot, timed: timedElements(shoot, [], 0) }
}

/** The time at which each open bud of a shoot opens: the sum of primary durations along its path. */
export function budTimes<R>(shoot: Shoot<R>, start = 0): { readonly ctx: Context<R>; readonly time: number }[] {
  switch (shoot.kind) {
    case 'bud':
      return [{ ctx: shoot.ctx, time: start }]
    case 'closed':
      return []
    case 'element': {
      const childStart = start + lifeOf(shoot.element).primaryDuration
      return shoot.children.flatMap((child) => budTimes(child, childStart))
    }
  }
}

/** The latest time at which a bud of the shoot opens; -Infinity for a shoot with no open buds. */
export function latestBudTime<R>(shoot: Shoot<R>): number {
  return Math.max(-Infinity, ...budTimes(shoot).map((b) => b.time))
}

/**
 * The settle time: the latest element start or contribution end. 0 for a
 * growth with no elements. A pause is not a contribution and does not move
 * it. A contribution counts whatever its values are, so one that ends on
 * the value it began with moves the settle time although nothing drawn
 * changes while it runs; the drawing is then the settled one before the
 * settle time.
 */
export function settle(g: Growth): number {
  let latest = 0
  for (const { start, life } of g.timed) {
    latest = Math.max(latest, start)
    for (const c of life.contributions) {
      latest = Math.max(latest, contributionEnd(c, start))
    }
  }
  return latest
}

export interface Drawn {
  readonly path: Path
  readonly kind: string
  readonly values: Readonly<Record<string, number>>
  /** The value of each contribution at the sampled instant, one per key, in key order. */
  readonly properties: readonly { readonly key: Key; readonly value: number }[]
}

/** What is drawn at one instant: the elements that have started, in the order of `Growth.timed`. */
export type Drawing = readonly Drawn[]

// NaN is not a time. It compares as neither before nor after anything, so
// sampling at it would draw nothing and clamping it would leave it NaN.
function checkTime(t: number): void {
  if (Number.isNaN(t)) throw new RangeError('a time is a number, got NaN')
}

/** The drawing at time `t`. A pure function of the growth and `t`. Infinite times are times; NaN is rejected. */
export function sample(g: Growth, t: number): Drawing {
  checkTime(t)
  return g.timed
    .filter(({ start }) => start <= t)
    .map(({ path, element, start, life }) => ({
      path,
      kind: element.kind,
      values: element.values,
      properties: life.contributions.map((c) => ({ key: c.key, value: valueAt(c, start, t) })),
    }))
}

const eqFinishedShoot = eqShoot<never>(() => true)

/**
 * Two growths are equal when their shoots are, closed slots included, and
 * so is everything listed for each element: its path, the element, its
 * start time and the meaning of its life. (All of that follows from the
 * shoot for a growth made by `growth`. It is compared because a Growth is
 * a plain record, and `sample` reads the list, not the shoot.)
 */
export function eqGrowth(a: Growth, b: Growth): boolean {
  return (
    eqFinishedShoot(a.shoot, b.shoot) &&
    a.timed.length === b.timed.length &&
    a.timed.every((x, i) => {
      const y = b.timed[i]
      return (
        eqPath(x.path, y.path) &&
        x.start === y.start &&
        eqElement(x.element, y.element) &&
        eqLifeMeaning(x.life, y.life)
      )
    })
  )
}

export function eqDrawing(a: Drawing, b: Drawing): boolean {
  return (
    a.length === b.length &&
    a.every((x, i) => {
      const y = b[i]
      return (
        eqPath(x.path, y.path) &&
        x.kind === y.kind &&
        eqValues(x.values, y.values) &&
        x.properties.length === y.properties.length &&
        x.properties.every((p, j) => {
          const q = y.properties[j]
          return p.key.property === q.key.property && p.key.source === q.key.source && p.value === q.value
        })
      )
    })
  )
}

// ---------------------------------------------------------------------
// Warps: monotone functions applied to time before sampling. Presentation,
// outside the algebra.
// ---------------------------------------------------------------------

function clampToUnit(u: number): number {
  checkTime(u)
  return Math.min(1, Math.max(0, u))
}

/** From a fraction of the growth in [0, 1] (the scrubber) to growth units. 1 maps to the settle time. Clamped; NaN is rejected. */
export function normalise(g: Growth): (fraction: number) => number {
  const end = settle(g)
  return (fraction) => clampToUnit(fraction) * end
}

/** From wall-clock seconds to a fraction of a plant's duration, clamped to [0, 1]. NaN seconds are rejected. */
export function fractionOf(durationSeconds: number): (seconds: number) => number {
  if (!(durationSeconds > 0) || !Number.isFinite(durationSeconds)) {
    throw new RangeError(`a plant's duration is finite and positive, got ${durationSeconds}`)
  }
  return (seconds) => clampToUnit(seconds / durationSeconds)
}

// ---------------------------------------------------------------------
// A plant: one seed's growth and how long it takes to show.
// ---------------------------------------------------------------------

/** What one plant is grown from. `durationSeconds` is read only by the warp (T6). */
export interface PlantInput<R> {
  readonly seed: number
  readonly durationSeconds: number
  readonly rest: R
}

/**
 * A grown plant with what it was grown from. The input is kept so that a
 * plant carries its own provenance (principle 2): the seed of the slot at
 * `path` is `seedAt(input.seed, path)`.
 */
export interface Plant<R> {
  readonly growth: Growth
  readonly input: PlantInput<R>
}

/**
 * Grow a plant: `rule` from the root context, which is made of the input's
 * seed and `rest`. The duration never enters the context, so no rule can
 * read it.
 */
export function growPlant<R>(rule: Rule<R, never>, input: PlantInput<R>): Plant<R> {
  return { growth: growth(rule(rootContext(input.seed, input.rest))), input }
}

/** The drawing `seconds` after a plant starts growing. */
export function frame<R>(plant: Plant<R>, seconds: number): Drawing {
  return sample(plant.growth, normalise(plant.growth)(fractionOf(plant.input.durationSeconds)(seconds)))
}
