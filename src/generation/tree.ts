// Tree: a plant's form, ignoring time (RFC 002, §Form).
//
// A shoot is a finite tree of elements whose slots hold a further element,
// an open bud, or closed. A rule grows a shoot from a context. Four
// operations build every rule: bud, closed, grow, andThen. They are the only
// code that extends a path or derives a seed, and laws I1 to I3 hold for
// rules built from them (with `withRest`, and choices made by reading the
// context). The type does not enforce that: `Rule` is any function from a
// context to a shoot, and one that writes a path or a seed itself breaks
// I1 and I2.
//
// Shoots are plain data with no stored functions, so structural equality
// (with lives compared by meaning) is the equality of meanings.

import { eqLifeMeaning, meaning, sequential } from './life'
import type { Life, LifeMeaning } from './life'
import { deriveSeed } from './rng'

/** A slot's position, and its id: the slot indices from the root. The root slot has the empty path. */
export type Path = readonly number[]

/**
 * What a rule grows from, and what a bud carries. `path` and `seed` belong
 * to the slot and are set by the operations below. `rest` is everything a
 * rule may change for the slots it fills (see `withRest`).
 */
export interface Context<R> {
  readonly path: Path
  readonly seed: number
  readonly rest: R
}

/**
 * One drawn part. `primary` must finish before anything grows from the
 * element's slots; `secondary` follows it and runs alongside what grows
 * next. The element's life is `primary · secondary`.
 */
export interface Element {
  readonly kind: string
  /** The values the element's geometry is drawn from. */
  readonly values: Readonly<Record<string, number>>
  readonly primary: Life
  readonly secondary: Life
}

/** A shoot whose open buds carry contexts with a `rest` of type `R`. */
export type Shoot<R> =
  | { readonly kind: 'bud'; readonly ctx: Context<R> }
  | { readonly kind: 'closed' }
  | { readonly kind: 'element'; readonly element: Element; readonly children: readonly Shoot<R>[] }

/** Grows a shoot from a context whose `rest` is `A`; the shoot's buds carry `B`. */
export type Rule<A, B> = (ctx: Context<A>) => Shoot<B>

/** The context a plant is grown from: the root slot, with the plant's seed. */
export function rootContext<R>(seed: number, rest: R): Context<R> {
  return { path: [], seed: seed >>> 0, rest }
}

/** The seed of the slot at `path` in a plant grown from `rootSeed` (I1). */
export function seedAt(rootSeed: number, path: Path): number {
  return path.reduce(deriveSeed, rootSeed >>> 0)
}

// `c` at slot `i`: the path extended by `i`, the seed derived for that
// slot, and nothing else changed.
function atSlot<R>(c: Context<R>, i: number): Context<R> {
  return { path: [...c.path, i], seed: deriveSeed(c.seed, i), rest: c.rest }
}

/** One open bud carrying the context. The identity of `andThen` (F2). */
export function bud<A>(c: Context<A>): Shoot<A> {
  return { kind: 'bud', ctx: c }
}

// One object stands for every closed slot, so it is frozen: nothing can be
// written to one tree through another.
const CLOSED = Object.freeze({ kind: 'closed' } as const)

/** One closed slot. A left zero of `andThen` (F3). */
export function closed<A, B = never>(_c: Context<A>): Shoot<B> {
  return CLOSED
}

/**
 * The element `e(c)` with one slot per rule given, slot `i` holding the
 * shoot `slots[i]` grows from `c` at slot `i`.
 *
 * With no slots the element leaves no bud open, so the rule fits wherever
 * any bud type is wanted: `B` is then `never`, as it is for `closed`.
 */
export function grow<A, B = never>(e: (c: Context<A>) => Element, ...slots: readonly Rule<A, B>[]): Rule<A, B> {
  return (c) => ({ kind: 'element', element: e(c), children: slots.map((f, i) => f(atSlot(c, i))) })
}

function substitute<B, C>(shoot: Shoot<B>, g: Rule<B, C>): Shoot<C> {
  switch (shoot.kind) {
    case 'bud':
      return g(shoot.ctx)
    case 'closed':
      return shoot
    case 'element':
      return { kind: 'element', element: shoot.element, children: shoot.children.map((child) => substitute(child, g)) }
  }
}

/**
 * Continue, written `then(f, g)` in RFC 002 and the diagrams: the shoot
 * `f` grows, with each open bud replaced by the shoot `g` grows from that
 * bud's context.
 *
 * Named `andThen` here because a module that exports `then` is taken for
 * a promise by `await import()`, which then never settles.
 */
export function andThen<A, B, C>(f: Rule<A, B>, g: Rule<B, C>): Rule<A, C> {
  return (c) => substitute(f(c), g)
}

/**
 * `f ∘ m`: the rule that grows from `c` what `f` grows from `c` with `m`
 * applied to its `rest`. How a rule changes the context for one slot.
 * Function composition, not a fifth operation: `m` sees neither the path
 * nor the seed.
 */
export function withRest<A, B, C>(m: (rest: A) => B, f: Rule<B, C>): Rule<A, C> {
  return (c) => f({ path: c.path, seed: c.seed, rest: m(c.rest) })
}

/** An element in a shoot, with the path of the slot it occupies. */
export interface Placed {
  readonly path: Path
  readonly element: Element
}

/** Every element of a shoot whose own slot is at `root`, parents before children, slots in order. */
export function elements<R>(shoot: Shoot<R>, root: Path = []): Placed[] {
  if (shoot.kind !== 'element') return []
  return [{ path: root, element: shoot.element }, ...shoot.children.flatMap((child, i) => elements(child, [...root, i]))]
}

/** The contexts of a shoot's open buds, in slot order. */
export function buds<R>(shoot: Shoot<R>): Context<R>[] {
  switch (shoot.kind) {
    case 'bud':
      return [shoot.ctx]
    case 'closed':
      return []
    case 'element':
      return shoot.children.flatMap((child) => buds(child))
  }
}

/** The number of open buds: the sum over an element's slots. */
export function budCount<R>(shoot: Shoot<R>): number {
  return buds(shoot).length
}

/** The meaning of an element's life: the whole life, and how much of it is primary. */
export function lifeOf(element: Element): { readonly whole: LifeMeaning; readonly primaryDuration: number } {
  return {
    whole: meaning(sequential(element.primary, element.secondary)),
    primaryDuration: meaning(element.primary).duration,
  }
}

// Values are compared as data, so NaN is the same value as NaN (and -0 as
// 0). With ===, an element holding a NaN would not be equal to itself.
function sameValue(a: number, b: number): boolean {
  return a === b || (Number.isNaN(a) && Number.isNaN(b))
}

/** Equality of two elements' values: the same names, each with the same number. */
export function eqValues(a: Readonly<Record<string, number>>, b: Readonly<Record<string, number>>): boolean {
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && sameValue(a[k], b[k]))
}

/** Two elements are equal when their kind, their values and the meaning of their lives are. */
export function eqElement(a: Element, b: Element): boolean {
  if (a.kind !== b.kind || !eqValues(a.values, b.values)) return false
  const la = lifeOf(a)
  const lb = lifeOf(b)
  return la.primaryDuration === lb.primaryDuration && eqLifeMeaning(la.whole, lb.whole)
}

export function eqPath(a: Path, b: Path): boolean {
  return a.length === b.length && a.every((slot, i) => slot === b[i])
}

/** Equality of shoots, given the equality of what their buds' contexts carry in `rest`. */
export function eqShoot<R>(eqRest: (a: R, b: R) => boolean): (a: Shoot<R>, b: Shoot<R>) => boolean {
  const eq = (a: Shoot<R>, b: Shoot<R>): boolean => {
    switch (a.kind) {
      case 'bud':
        return (
          b.kind === 'bud' && eqPath(a.ctx.path, b.ctx.path) && a.ctx.seed === b.ctx.seed && eqRest(a.ctx.rest, b.ctx.rest)
        )
      case 'closed':
        return b.kind === 'closed'
      case 'element':
        return (
          b.kind === 'element' &&
          eqElement(a.element, b.element) &&
          a.children.length === b.children.length &&
          a.children.every((child, i) => eq(child, b.children[i]))
        )
    }
  }
  return eq
}
