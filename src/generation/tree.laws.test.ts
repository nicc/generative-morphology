// The form laws of RFC 002: F1 to F4 (then, bud, closed, grow), I1 to I3
// (paths and seeds), C1 and C2 (counting open buds), and the equations
// that deliberately do not hold (XF1, XF2).
//
// A law between rules is an equation between functions, so each is checked
// at generated contexts: path, seed and rest all vary, and most generated
// rules read all three (arbitraries.test.ts measures how many).
//
// Each test title starts with the law's id. The spec cites tests by title.

import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  READINGS,
  applyRestChange,
  arbContext,
  arbElement,
  arbElementTerm,
  arbFixedCountRuleTerm,
  arbPositiveDuration,
  arbProbedRule,
  arbRest,
  arbRestChange,
  arbRootContext,
  arbRuleTerm,
  arbShoot,
  atPath,
  atSlot,
  budTerm,
  chooseTerm,
  closedTerm,
  elementTerm,
  eqContext,
  eqProbedRule,
  eqRest,
  eqRestShoot,
  eqRuleTermsAt,
  eqSlot,
  finishTerm,
  growTerm,
  hashPath,
  interpret,
  interpretElement,
  isUnder,
  probed,
  readingEverything,
  slots,
  thenProbed,
  thenTerm,
  withRestTerm,
} from '../testing/arbitraries'
import type { Rest, RuleTerm, SlotAt } from '../testing/arbitraries'
import { Counterexample, law } from '../testing/laws'
import { change, pause, sequential } from './life'
import type { Key } from './life'
import { bud, budCount, buds, elements, eqElement, eqPath, grow, rootContext, seedAt } from './tree'
import type { Context, Element, Path, Rule, Shoot } from './tree'

// A non-law is asserted with toThrow(Counterexample), not a bare
// toThrow(), which would also pass if the comparison itself threw
// (`eqRulesAt` throws when it has no contexts) and the equation was never
// evaluated.

/** The shoot the rule a term describes grows from `c`. */
function grown(term: RuleTerm, c: Context<Rest>): Shoot<Rest> {
  return interpret(term)(c)
}

function sum(numbers: readonly number[]): number {
  return numbers.reduce((total, n) => total + n, 0)
}

function pairwiseDistinct(paths: readonly Path[]): boolean {
  return paths.every((p, i) => paths.every((q, j) => i === j || !eqPath(p, q)))
}

// The shoot in the slot at `path`, counted from the shoot's own root slot.
function slotAt(shoot: Shoot<Rest>, path: Path): Shoot<Rest> {
  return path.reduce((within, i) => (within.kind === 'element' ? within.children[i] : within), shoot)
}

// The shoot with what its slot at `target` holds replaced by `other`.
function replaceAt(shoot: Shoot<Rest>, target: Path, other: Shoot<Rest>, path: Path = []): Shoot<Rest> {
  if (eqPath(path, target)) return other
  if (shoot.kind !== 'element') return shoot
  return {
    kind: 'element',
    element: shoot.element,
    children: shoot.children.map((child, i) => replaceAt(child, target, other, [...path, i])),
  }
}

// Whether a slot shows that the operations handed it a context with this
// path and this seed. A bud carries its context. An element of a term
// passed through `readingEverything` copies the seed, the path's length
// and the path's hash into its values. A closed slot holds no context, so
// there is nothing to compare and it passes.
function showsContext(slot: SlotAt<Rest>, path: Path, seed: number): boolean {
  switch (slot.kind) {
    case 'bud':
      return eqPath(slot.ctx.path, path) && slot.ctx.seed === seed
    case 'closed':
      return true
    case 'element': {
      const { values } = slot.element
      return values.seed === seed && values.depth === path.length && values.pathHash === hashPath(path)
    }
  }
}

describe('then, bud, closed, grow (RFC 002, Form)', () => {
  // F1 to F3 use the equation checkers. Each generated rule carries one or
  // two generated contexts, and the two sides of an equation are compared
  // at the contexts of every rule in it.

  it('F1: then is associative', () => {
    law.associative(arbProbedRule, thenProbed, eqProbedRule)
  })

  it('F2: bud is the identity of then on both sides', () => {
    // The right identity is the half that fails if `then` grows its second
    // rule from anything but each bud's own context: then(f, bud) would
    // leave buds carrying the wrong path, seed or rest.
    law.identity(arbProbedRule, thenProbed, probed(budTerm), eqProbedRule)
  })

  it('F3: closed is a left zero of then', () => {
    law.leftZero(arbProbedRule, thenProbed, probed(closedTerm), eqProbedRule)
  })

  it('F4: then passes through an element to its children', () => {
    // then(grow(e, f1 … fn), h) = grow(e, then(f1, h) … then(fn, h)), for
    // n from 0 to 3.
    law.holds(arbElementTerm, fc.array(arbRuleTerm, { maxLength: 3 }), arbRuleTerm, arbContext, (e, fs, h, c) =>
      eqRuleTermsAt([c])(thenTerm(growTerm(e, ...fs), h), growTerm(e, ...fs.map((f) => thenTerm(f, h)))),
    )
    // n = 0 on every run, not only when the array above is empty: an
    // element with no slots has no bud, so nothing is continued.
    law.holds(arbElementTerm, arbRuleTerm, arbContext, (e, h, c) =>
      eqRuleTermsAt([c])(thenTerm(growTerm(e), h), growTerm(e)),
    )
  })

  it('an element with no slots leaves no bud open, so its rule fits wherever any bud type is wanted', () => {
    // RFC 002 writes the phytomer with the leaf on its own line:
    // leaf = grow(blade); phytomer = grow(internode, leaf, bud). That
    // type-checks only if grow(e) with no slots is a rule for every bud
    // type, as closed is. The two declarations below are the test of the
    // type (tsc fails the build without it); the property is what the
    // rule then grows.
    law.holds(arbElementTerm, arbElementTerm, arbContext, (blade, internode, c) => {
      const leaf = grow(interpretElement(blade))
      const phytomer: Rule<Rest, Rest> = grow(interpretElement(internode), leaf, bud)
      const shoot = phytomer(c)
      return (
        shoot.kind === 'element' &&
        shoot.children.length === 2 &&
        eqRestShoot(shoot.children[0], grown(growTerm(blade), atSlot(c, 0))) &&
        budCount(shoot) === 1
      )
    })
  })

  it('XF1: closed is not a right zero of then', () => {
    expect(() => law.rightZero(arbProbedRule, thenProbed, probed(closedTerm), eqProbedRule)).toThrow(Counterexample)
    // RFC 002's counterexample, for any element and at any context:
    // then(grow(e, bud), closed) is e with its slot closed. It is not
    // closed. (J1: a shoot that stops growing stays drawn.)
    law.holds(arbElementTerm, arbContext, (e, c) => {
      const stopped = grown(finishTerm(growTerm(e, budTerm)), c)
      const kept: Shoot<Rest> = { kind: 'element', element: interpretElement(e)(c), children: [{ kind: 'closed' }] }
      return eqRestShoot(stopped, kept) && !eqRestShoot(stopped, grown(closedTerm, c))
    })
  })

  it("XF2: the order of an element's children matters", () => {
    expect(() =>
      law.holds(arbElementTerm, arbRuleTerm, arbRuleTerm, arbContext, (e, q, r, c) =>
        eqRuleTermsAt([c])(growTerm(e, q, r), growTerm(e, r, q)),
      ),
    ).toThrow(Counterexample)
    // RFC 002's counterexample, with q a leaf that shows the seed it was
    // grown from and r a bud, which carries its context: grow(e, q, r)
    // puts q in slot 0 with slot 0's seed; grow(e, r, q) puts r there,
    // with slot 0's seed, and q in slot 1 with slot 1's. A seed belongs to
    // the slot and does not travel with the rule.
    const leaf = elementTerm({ kind: 'leaf', reads: ['seed'] })
    law.holds(arbElementTerm, arbContext, (e, c) => {
      const element = interpretElement(e)(c)
      const leafIn = (i: number): Shoot<Rest> => ({
        kind: 'element',
        element: interpretElement(leaf)(atSlot(c, i)),
        children: [],
      })
      const budIn = (i: number): Shoot<Rest> => ({ kind: 'bud', ctx: atSlot(c, i) })
      const leafFirst = grown(growTerm(e, growTerm(leaf), budTerm), c)
      const budFirst = grown(growTerm(e, budTerm, growTerm(leaf)), c)
      return (
        eqRestShoot(leafFirst, { kind: 'element', element, children: [leafIn(0), budIn(1)] }) &&
        eqRestShoot(budFirst, { kind: 'element', element, children: [budIn(0), leafIn(1)] }) &&
        !eqRestShoot(leafFirst, budFirst)
      )
    })
  })
})

describe('paths and seeds (RFC 002, Identity)', () => {
  // The shoots here are grown by then(f, g) of two generated rules, so
  // every case continues at buds as well as growing elements, and most
  // contain withRest and choices. Elements read everything, so each one
  // records the context it was handed.

  it("I1: a slot's seed is a function of the root seed and the slot's path, and of nothing else", () => {
    // From a root context: every bud and every element was handed exactly
    // the path it sits at and the seed `seedAt(rootSeed, path)`. The rule
    // and the rest vary from run to run and do not enter the right-hand
    // side, which is the "nothing else".
    law.holds(arbRuleTerm, arbRuleTerm, arbRootContext, (f, g, c) =>
      slots(grown(readingEverything(thenTerm(f, g)), c)).every((s) => showsContext(s, s.path, seedAt(c.seed, s.path))),
    )
    // The same relative to any context, whose path need not be empty and
    // whose seed is not derived from it: a slot's seed is the context's
    // seed carried down the slot's path below the context, one slot at a
    // time (`atPath`, the RFC's "c at slot i" repeated).
    law.holds(arbRuleTerm, arbRuleTerm, arbContext, (f, g, c) =>
      slots(grown(readingEverything(thenTerm(f, g)), c), c.path).every((s) =>
        showsContext(s, s.path, atPath(c, s.path.slice(c.path.length)).seed),
      ),
    )
    // The root slot is a slot like any other: its seed is
    // seedAt(seed, []). A plant's seed may be handed over as any integer,
    // negative ones included, and `rootContext` and `seedAt` have to make
    // the same seed of it. `arbRootContext` draws only unsigned 32-bit
    // seeds, for which a `rootContext` that kept the number as given would
    // pass the first statement.
    law.holds(fc.integer(), arbRest, arbRuleTerm, (seed, rest, f) =>
      slots(grown(readingEverything(f), rootContext(seed, rest))).every((s) =>
        showsContext(s, s.path, seedAt(seed, s.path)),
      ),
    )
  })

  it('I2: distinct slots of one shoot have distinct ids', () => {
    // A slot's id is its path. Positions in a tree are distinct whatever
    // the operations do, so counting positions would prove nothing. What
    // is checked is the paths the core reports and records: `elements`
    // for each element, and for each bud the path in the context the
    // operations handed it. A closed slot holds no context, so its id is
    // its position, and the claim for it is that no bud or element was
    // given that path.
    law.holds(arbRuleTerm, arbRuleTerm, arbContext, (f, g, c) => {
      const shoot = grown(thenTerm(f, g), c)
      const all = slots(shoot, c.path)
      const at = (kind: SlotAt<Rest>['kind']): Path[] => all.filter((s) => s.kind === kind).map((s) => s.path)
      const elementIds = elements(shoot, c.path).map((placed) => placed.path)
      const budIds = buds(shoot).map((ctx) => ctx.path)
      const ids = [...elementIds, ...budIds, ...at('closed')]
      const sameList = (a: readonly Path[], b: readonly Path[]): boolean =>
        a.length === b.length && a.every((p, i) => eqPath(p, b[i]))
      return (
        // Each id is the position of the slot it belongs to, so two ids
        // are not merely distinct but attached to the right slots.
        sameList(elementIds, at('element')) &&
        sameList(budIds, at('bud')) &&
        ids.length === all.length &&
        pairwiseDistinct(ids)
      )
    })
  })

  it('I3: two runs that differ only in what grows under one path agree on every slot not under it', () => {
    const slotsOutside = (shoot: Shoot<Rest>, root: Path, pi: Path): SlotAt<Rest>[] =>
      slots(shoot, root).filter((s) => !isUnder(s.path, pi))
    const slotCount = (shoot: Shoot<Rest>): number => slots(shoot).length
    const sameSlots = (a: readonly SlotAt<Rest>[], b: readonly SlotAt<Rest>[]): boolean =>
      a.length === b.length && a.every((s, i) => eqSlot(eqRest)(s, b[i]))

    // How a pair of runs is built. f is grown from c and π is the path of
    // one of its open buds. Each run continues f with a rule that grows x
    // at π and h at every other bud; the runs share f, h and c and differ
    // only in x. x1 and x2 are generated independently, and a pair is kept
    // only when the shoots they grow at π have a different number of
    // slots, so the runs always differ under π in size and not only in
    // values. f and h read everything, so every element outside π shows
    // the seed and path it was handed; buds outside π carry theirs.
    //
    // Compared: the slots not under π, in order, each by its path and by
    // what it holds (`eqSlot`). Measured on 20 000 generated cases: 65%
    // are kept (24% have no open bud, 10% grow the same number of slots at
    // π); of those kept, π has a later sibling slot in 39%, which is where
    // a model that let a bud grow several siblings (J2) would differ, and
    // 7% have no slot outside π at all (f is a bare bud). The second
    // statement below has the later sibling on every run.
    law.holds(arbRuleTerm, arbRuleTerm, arbRuleTerm, arbRuleTerm, arbContext, fc.nat(), (f0, x1, x2, h0, c, n) => {
      const f = readingEverything(f0)
      const h = readingEverything(h0)
      const open = buds(grown(f, c))
      fc.pre(open.length > 0)
      const pi = open[n % open.length].path
      const run = (x: RuleTerm): Shoot<Rest> => grown(thenTerm(f, chooseTerm({ kind: 'under', path: pi }, x, h)), c)
      const first = run(x1)
      const second = run(x2)
      const outsideFirst = slotsOutside(first, c.path, pi)
      const outsideSecond = slotsOutside(second, c.path, pi)
      fc.pre(slotCount(first) - outsideFirst.length !== slotCount(second) - outsideSecond.length)
      return sameSlots(outsideFirst, outsideSecond)
    })

    // The case J2 describes, on every run: grow(e, bud, bud) with both
    // buds continued, slot 0 by x and slot 1 by h. Whatever slot 0 grows,
    // and however many slots that has, slot 1 holds what h grows from c at
    // slot 1: same path, same seed, same contents. Were the bud in slot 0
    // replaced by several siblings, slot 1's contents would move along and
    // this would fail.
    law.holds(arbElementTerm, arbRuleTerm, arbRuleTerm, arbRuleTerm, arbContext, (e, x1, x2, h0, c) => {
      const h = readingEverything(h0)
      const pi = [...c.path, 0]
      const run = (x: RuleTerm): Shoot<Rest> =>
        grown(thenTerm(growTerm(e, budTerm, budTerm), chooseTerm({ kind: 'under', path: pi }, x, h)), c)
      const first = run(x1)
      const second = run(x2)
      if (first.kind !== 'element' || second.kind !== 'element') return false
      fc.pre(slotCount(first.children[0]) !== slotCount(second.children[0]))
      const besideIt = grown(h, atSlot(c, 1))
      return (
        first.children.length === 2 &&
        second.children.length === 2 &&
        eqElement(first.element, second.element) &&
        eqRestShoot(first.children[1], besideIt) &&
        eqRestShoot(second.children[1], besideIt)
      )
    })

    // The same at grow, where the two runs differ in the rule of one slot
    // and not in what continues a bud: grow(e, h, x, h). Whatever x grows
    // in slot 1, slots 0 and 2 hold what h grows from c at slot 0 and from
    // c at slot 2. In the two statements above every seed is fixed before
    // the runs part, so a grow that salted a slot's seed with a count of
    // the elements grown in the slots before it passed them (checked
    // against such a core); it fails here.
    law.holds(arbElementTerm, arbRuleTerm, arbRuleTerm, arbRuleTerm, arbContext, (e, x1, x2, h0, c) => {
      const h = readingEverything(h0)
      const run = (x: RuleTerm): Shoot<Rest> => grown(growTerm(e, h, x, h), c)
      const first = run(x1)
      const second = run(x2)
      if (first.kind !== 'element' || second.kind !== 'element') return false
      fc.pre(slotCount(first.children[1]) !== slotCount(second.children[1]))
      return [first, second].every(
        (shoot) =>
          shoot.children.length === 3 &&
          eqRestShoot(shoot.children[0], grown(h, atSlot(c, 0))) &&
          eqRestShoot(shoot.children[2], grown(h, atSlot(c, 2))),
      )
    })
  })

  // I1 and I2 are laws of the operations. The type Rule<A, B> is any
  // function from a context to a shoot, and a context is a plain record, so
  // a rule can be written that makes a context itself. The two tests below
  // keep that visible: such a rule type-checks and breaks the law. Every
  // generated rule is built from bud, closed, grow, then, withRest and
  // choices, so nothing above can meet one.

  it('I1: fails for a rule that writes a seed itself: the law is of the operations, not of every function of type Rule', () => {
    const reseeded: Rule<Rest, Rest> = (c) => bud({ path: c.path, seed: (c.seed ^ 1) >>> 0, rest: c.rest })
    const grownWith = (e: (c: Context<Rest>) => Element, c: Context<Rest>): Shoot<Rest> => grow(e, reseeded)(c)
    // The statement of I1 above, on e with the hand-written rule in its
    // one slot.
    expect(() =>
      law.holds(arbElementTerm, arbRootContext, (e, c) =>
        slots(grownWith(interpretElement({ ...e, reads: READINGS }), c)).every((s) =>
          showsContext(s, s.path, seedAt(c.seed, s.path)),
        ),
      ),
    ).toThrow(Counterexample)
    // What it grows: a bud in slot 0, at the right path, whose seed is not
    // the one the root seed and that path give.
    law.holds(arbElementTerm, arbRootContext, (e, c) => {
      const [open] = buds(grownWith(interpretElement(e), c))
      return eqPath(open.path, [0]) && open.seed !== seedAt(c.seed, [0])
    })
  })

  it('I2: fails for a rule that writes a path itself: two slots of one element can be given one id', () => {
    const repathed: Rule<Rest, Rest> = (c) => bud({ path: c.path.slice(0, -1), seed: c.seed, rest: c.rest })
    const recorded = (e: (c: Context<Rest>) => Element, c: Context<Rest>): Path[] =>
      buds(grow(e, repathed, repathed)(c)).map((ctx) => ctx.path)
    expect(() =>
      law.holds(arbElementTerm, arbContext, (e, c) => pairwiseDistinct(recorded(interpretElement(e), c))),
    ).toThrow(Counterexample)
    // Both buds record the path of the element they sit on.
    law.holds(arbElementTerm, arbContext, (e, c) => {
      const ids = recorded(interpretElement(e), c)
      return ids.length === 2 && ids.every((id) => eqPath(id, c.path))
    })
  })
})

describe('changing the context for one slot (RFC 002, Context)', () => {
  // `withRest` is not one of the four operations and has no law of its
  // own: it is f ∘ m. The laws above hold whatever it does to `rest`, since
  // both sides of each use the same rules, so its definition is held here.
  it('withRest applies the change to rest, leaves the path and the seed alone, and reaches only the rule it is in front of', () => {
    law.holds(arbRestChange, arbRuleTerm, arbElementTerm, arbContext, (restChange, f, e, c) => {
      const m = applyRestChange(restChange)
      // f ∘ m grows from c what f grows from c with m applied to its rest.
      const changed: Context<Rest> = { path: c.path, seed: c.seed, rest: m(c.rest) }
      expect(eqRestShoot(grown(withRestTerm(restChange, f), c), grown(f, changed))).toBe(true)
      // Read off two buds of one element. The bud behind the change
      // carries the changed rest with its own slot's path and seed. The
      // bud beside it carries the rest the element was grown from: the
      // change is scoped to the slot it was made for.
      const [behind, beside] = buds(grown(growTerm(e, withRestTerm(restChange, budTerm), budTerm), c))
      expect(eqContext(behind, { ...atSlot(c, 0), rest: m(c.rest) })).toBe(true)
      expect(eqContext(beside, atSlot(c, 1))).toBe(true)
    })
  })
})

describe('equality of elements and shoots', () => {
  // Any number a rule might compute, NaN and the infinities included. An
  // element's values are data the core carries and never calculates with.
  const arbAnyValue = fc.oneof(fc.double(), fc.constantFrom(NaN, Infinity, -Infinity, 0, -0))

  it('an element is equal to itself and to a copy of itself, whatever numbers its values hold', () => {
    law.holds(arbElement, fc.dictionary(fc.constantFrom('size', 'angle', 'bend'), arbAnyValue), (element, values) => {
      const held: Element = { ...element, values }
      const shoot: Shoot<Rest> = { kind: 'element', element: held, children: [{ kind: 'closed' }] }
      return eqElement(held, held) && eqElement(held, structuredClone(held)) && eqRestShoot(shoot, structuredClone(shoot))
    })
  })

  it('two elements that differ in one value, or in which values they have, are not equal', () => {
    const distinct = (a: number, b: number): boolean => a !== b && !(Number.isNaN(a) && Number.isNaN(b))
    law.holds(arbElement, arbAnyValue, arbAnyValue, (element, a, b) => {
      fc.pre(distinct(a, b))
      const withValue = (x: number): Element => ({ ...element, values: { ...element.values, bend: x } })
      expect(eqElement(withValue(a), withValue(b))).toBe(false)
      expect(eqElement(withValue(a), element)).toBe(false)
      expect(eqElement(element, withValue(a))).toBe(false)
    })
  })

  it('two shoots that differ in one thing in one slot are not equal', () => {
    // Every form law compares shoots with eqShoot, and the two sides of a
    // law are built from the same elements and contexts. An equality that
    // left something out (the life, where the primary part ends, a bud's
    // seed) would pass them all, and did when tried. Each pair below
    // differs in one thing eqShoot has to see.
    const unused: Key = { property: 'bend', source: 'test' } // no generated life has this key
    const closedSlot: Shoot<Rest> = { kind: 'closed' }

    // Pairs of shoots to put in one slot, made from what the slot holds.
    const differing = (slot: Shoot<Rest>, ctx: Context<Rest>, wait: number): [Shoot<Rest>, Shoot<Rest>][] => {
      switch (slot.kind) {
        case 'element': {
          const { element, children } = slot
          const holding = (other: Element): Shoot<Rest> => ({ kind: 'element', element: other, children })
          return [
            [slot, holding({ ...element, kind: `${element.kind}, other` })],
            // One change more in the life. The primary duration is the same.
            [slot, holding({ ...element, secondary: sequential(element.secondary, change(unused, wait, 0, 1)) })],
            // The same whole life, (p · wait) · s = p · (wait · s) by E1,
            // with the wait before or after the primary part ends. What
            // grows from the first starts later, so they are two elements.
            [
              holding({ ...element, primary: sequential(element.primary, pause(wait)) }),
              holding({ ...element, secondary: sequential(pause(wait), element.secondary) }),
            ],
            // One closed slot more: closed is not absent.
            [slot, { kind: 'element', element, children: [...children, closedSlot] }],
          ]
        }
        case 'bud': {
          const { ctx: own } = slot
          const carrying = (other: Context<Rest>): Shoot<Rest> => ({ kind: 'bud', ctx: other })
          return [
            [slot, carrying({ ...own, seed: (own.seed ^ 1) >>> 0 })],
            [slot, carrying({ ...own, path: [...own.path, 0] })],
            [slot, carrying({ ...own, rest: { order: own.rest.order, index: own.rest.index + 1 } })],
            [slot, closedSlot],
          ]
        }
        case 'closed':
          return [[slot, { kind: 'bud', ctx }]]
      }
    }

    law.holds(arbShoot, fc.nat(), arbContext, arbPositiveDuration, (shoot, n, ctx, wait) => {
      const all = slots(shoot)
      const { path } = all[n % all.length]
      for (const [one, other] of differing(slotAt(shoot, path), ctx, wait)) {
        const left = replaceAt(shoot, path, one)
        const right = replaceAt(shoot, path, other)
        expect(eqRestShoot(left, right)).toBe(false)
        expect(eqRestShoot(right, left)).toBe(false)
        // Each is still equal to a copy of itself.
        expect(eqRestShoot(left, structuredClone(left))).toBe(true)
        expect(eqRestShoot(right, structuredClone(right))).toBe(true)
      }
    })
  })
})

describe('counting open buds (RFC 002, Where a semiring does appear)', () => {
  it('C1: the bud count of grow(e, f1 … fn) is the sum of the counts of its children', () => {
    // The count is the number of open buds, counted here from the slots
    // and not by the core. The buds' contexts in `arbShoot` are arbitrary,
    // which a count does not read.
    law.holds(arbShoot, (shoot) => budCount(shoot) === slots(shoot).filter((s) => s.kind === 'bud').length)
    // The children are the shoots each rule grows from c at its own slot,
    // grown here separately; n is 0 to 3, and with none the count is 0.
    law.holds(arbElementTerm, fc.array(arbRuleTerm, { maxLength: 3 }), arbContext, (e, fs, c) =>
      budCount(grown(growTerm(e, ...fs), c)) === sum(fs.map((f, i) => budCount(grown(f, atSlot(c, i))))),
    )
  })

  it('C2: the bud count of then(f, g) is the product of the counts when the count of g does not depend on the context', () => {
    // What the meaning of then gives for any f and g: each bud of f is
    // replaced by what g grows from that bud's context, so the count is
    // the sum, over the buds of f, of the count of g there.
    law.holds(arbRuleTerm, arbRuleTerm, arbContext, (f, g, c) =>
      budCount(grown(thenTerm(f, g), c)) === sum(buds(grown(f, c)).map((ctx) => budCount(interpret(g)(ctx)))),
    )
    // When g's count is the same number at every context, that sum is a
    // product. g's count is taken at a context unrelated to c, since it
    // may be taken anywhere. f is unrestricted: its count is read at c on
    // both sides.
    law.holds(arbRuleTerm, arbFixedCountRuleTerm, arbContext, arbContext, (f, g, c, elsewhere) =>
      budCount(grown(thenTerm(f, g), c)) === budCount(grown(f, c)) * budCount(grown(g, elsewhere)),
    )
    // Without the condition on g the product fails, even when f's count is
    // fixed. g's count is taken at c, the context then(f, g) is grown
    // from. Five rules g are tried against each f because only 8% of
    // (f, g, c) are counterexamples (measured on 20 000): one g per run
    // would leave this assertion failing by chance about once in four
    // thousand runs of the suite.
    expect(() =>
      law.holds(
        arbFixedCountRuleTerm,
        fc.array(arbRuleTerm, { minLength: 5, maxLength: 5 }),
        arbContext,
        (f, gs, c) => gs.every((g) => budCount(grown(thenTerm(f, g), c)) === budCount(grown(f, c)) * budCount(grown(g, c))),
      ),
    ).toThrow(Counterexample)
    // The smallest such g: one bud where it is grown, two one slot deeper.
    // f = grow(e, bud) has one bud, one slot below c, so then(f, g) has
    // two buds where the product of the counts at c says one.
    law.holds(arbElementTerm, arbContext, (e, c) => {
      const f = growTerm(e, budTerm)
      const g = chooseTerm({ kind: 'depthBelow', bound: c.path.length + 1 }, budTerm, growTerm(e, budTerm, budTerm))
      return budCount(grown(f, c)) === 1 && budCount(grown(g, c)) === 1 && budCount(grown(thenTerm(f, g), c)) === 2
    })
  })
})
