import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { budTimes, growth, latestBudTime, settle } from '../generation/growth'
import { clashes, eqLife, meaning } from '../generation/life'
import type { Life } from '../generation/life'
import { budCount, buds, elements, eqPath, lifeOf, rootContext, seedAt } from '../generation/tree'
import type { Context, Shoot } from '../generation/tree'
import {
  MAX_BUDS,
  MAX_ELEMENTS,
  READINGS,
  arbClashFreeLife,
  arbContext,
  arbElement,
  arbElementTerm,
  arbFinishedRuleTerm,
  arbFinishedShoot,
  arbFixedCountRuleTerm,
  arbFixedTimingRuleTerm,
  arbLife,
  arbPath,
  arbPosition,
  arbPredicate,
  arbProbedRule,
  arbRest,
  arbRuleTerm,
  arbSeed,
  arbShoot,
  atPath,
  budTerm,
  clashFree,
  closedTerm,
  eqContext,
  eqFinishedShoot,
  eqProbedRule,
  eqRest,
  eqRestShoot,
  eqRuleTermsAt,
  finishTerm,
  hashPath,
  holdsAt,
  interpret,
  interpretElement,
  interpretFinished,
  isUnder,
  probed,
  read,
  readingEverything,
  sizeBound,
  slots,
  stretchAt,
  thenProbed,
  timeAt,
} from './arbitraries'
import type { Rest, RuleTerm } from './arbitraries'
import { law } from './laws'

// The law tests rely on what the generators promise: that a clash-free
// life has no clash, that a finished rule has no open bud, and so on. Those
// promises are checked here as properties. What a generator covers (that
// clashes do occur, that most rules read their context) cannot be a
// property of one generated value, so it is checked on a fixed sample: the
// same values on every run, with thresholds well below what was measured
// when the generators were written.

function sampleOf<T>(arb: fc.Arbitrary<T>): T[] {
  return fc.sample(arb, { seed: 20261209, numRuns: 500 })
}

function share<T>(values: readonly T[], test: (value: T) => boolean): number {
  return values.filter(test).length / values.length
}

// The outline of a shoot: where its elements, buds and closed slots are,
// ignoring what the elements and the buds' contexts hold.
function outline<R>(shoot: Shoot<R>): string {
  switch (shoot.kind) {
    case 'bud':
      return 'o'
    case 'closed':
      return 'x'
    case 'element':
      return `(${shoot.children.map(outline).join('')})`
  }
}

describe('lives', () => {
  const isHalf = (x: number) => Number.isInteger(x * 2)

  it('every duration and start in a generated life is a multiple of 0.5', () => {
    law.holds(arbLife, (life) => {
      const m = meaning(life)
      return isHalf(m.duration) && m.contributions.every((c) => isHalf(c.start) && isHalf(c.duration))
    })
  })

  it('a clash-free life has no clashes', () => {
    law.holds(arbClashFreeLife, (life) => clashes(meaning(life)).length === 0)
  })

  it('clashFree keeps the duration, and changes nothing in a life that has no clash', () => {
    law.holds(arbLife, (life) => meaning(clashFree(life)).duration === meaning(life).duration)
    law.holds(arbClashFreeLife, (life) => eqLife(clashFree(life), life))
  })

  it('arbitrary lives include clashes, repeated contributions and changes of duration 0', () => {
    const changeAtoms = (life: Life): Life[] => {
      switch (life.kind) {
        case 'pause':
          return []
        case 'change':
          return [life]
        case 'sequential':
          return [...changeAtoms(life.first), ...changeAtoms(life.second)]
        case 'concurrent':
          return [...changeAtoms(life.left), ...changeAtoms(life.right)]
      }
    }
    const lives = sampleOf(arbLife)
    expect(share(lives, (life) => clashes(meaning(life)).length > 0)).toBeGreaterThan(0.2)
    // Two change atoms that are one contribution: what E2 and E4 turn on.
    expect(share(lives, (life) => changeAtoms(life).length > meaning(life).contributions.length)).toBeGreaterThan(0.1)
    expect(share(lives, (life) => changeAtoms(life).some((atom) => meaning(atom).duration === 0))).toBeGreaterThan(0.1)
    expect(share(lives, (life) => meaning(life).duration === 0)).toBeGreaterThan(0)
  })
})

describe('elements', () => {
  it('a generated element has no clash in its whole life', () => {
    law.holds(arbElement, (element) => clashes(lifeOf(element).whole).length === 0)
  })

  it('primary durations include 0 and many other values', () => {
    const durations = sampleOf(arbElement).map((element) => lifeOf(element).primaryDuration)
    expect(share(durations, (d) => d === 0)).toBeGreaterThan(0.05)
    expect(share(durations, (d) => d === 0)).toBeLessThan(0.5)
    expect(new Set(durations).size).toBeGreaterThan(8)
  })

  it('an element term has no clash at any context', () => {
    law.holds(arbElementTerm, arbContext, (term, c) => clashes(lifeOf(interpretElement(term)(c)).whole).length === 0)
  })

  it('an element term copies what it reads into its values and adds its stretch to the primary duration', () => {
    law.holds(arbElementTerm, arbContext, (term, c) => {
      const element = interpretElement(term)(c)
      expect(term.reads.every((reading) => element.values[reading] === read(reading, c))).toBe(true)
      expect(lifeOf(element).primaryDuration).toBe(meaning(term.primary).duration + stretchAt(term, c))
    })
  })

  it('a stretch takes more than one value over generated contexts', () => {
    const cases = sampleOf(fc.tuple(arbElementTerm, arbContext)).filter(([term]) => term.stretchBy !== null)
    expect(cases.length).toBeGreaterThan(100)
    expect(new Set(cases.map(([term, c]) => stretchAt(term, c))).size).toBeGreaterThan(2)
  })
})

describe('contexts', () => {
  it('atPath from a root context gives the seed seedAt gives', () => {
    law.holds(arbSeed, arbRest, arbPath, (seed, rest, path) => {
      const c = atPath(rootContext(seed, rest), path)
      return c.seed === seedAt(seed, path) && eqPath(c.path, path) && eqRest(c.rest, rest)
    })
  })

  it('hashPath is equal exactly for equal paths', () => {
    law.holds(arbPath, arbPath, (a, b) => (hashPath(a) === hashPath(b)) === eqPath(a, b))
  })

  it('a path is under each of its prefixes and under nothing else of its length or shorter', () => {
    law.holds(arbPath, arbPath, (path, other) => {
      const prefixes = path.map((_, i) => path.slice(0, i))
      expect(prefixes.every((prefix) => isUnder(path, prefix))).toBe(true)
      expect(isUnder(path, path)).toBe(true)
      expect(isUnder(path, other)).toBe(eqPath(path.slice(0, other.length), other))
    })
  })

  it('every kind of predicate holds at some generated contexts and fails at others', () => {
    const cases = sampleOf(fc.tuple(arbPredicate, arbContext))
    for (const kind of ['seedBit', 'orderBelow', 'indexBelow', 'depthBelow', 'under']) {
      const ofKind = cases.filter(([predicate]) => predicate.kind === kind)
      const holding = share(ofKind, ([predicate, c]) => holdsAt(predicate, c))
      expect(holding).toBeGreaterThan(0.05)
      expect(holding).toBeLessThan(0.95)
    }
  })
})

describe('rule terms', () => {
  it('interpret depends only on the term and the context, as data', () => {
    law.holds(arbRuleTerm, arbContext, (term, c) =>
      eqRestShoot(interpret(term)(c), interpret(structuredClone(term))(structuredClone(c))),
    )
  })

  it('a generated rule grows no more buds and elements than its size bound, which is within the limits', () => {
    for (const arb of [arbRuleTerm, arbFixedCountRuleTerm, arbFixedTimingRuleTerm]) {
      law.holds(arb, arbContext, (term, c) => {
        const bound = sizeBound(term)
        const shoot = interpret(term)(c)
        expect(bound.buds).toBeLessThanOrEqual(MAX_BUDS)
        expect(bound.elements).toBeLessThanOrEqual(MAX_ELEMENTS)
        expect(budCount(shoot)).toBeLessThanOrEqual(bound.buds)
        expect(elements(shoot).length).toBeLessThanOrEqual(bound.elements)
      })
    }
  })

  it('a finished rule has no open buds, and growth accepts what it grows', () => {
    law.holds(arbFinishedRuleTerm, arbContext, (term, c) => budCount(interpret(term)(c)) === 0)
    law.holds(arbRuleTerm, arbContext, (term, c) => {
      const shoot = interpretFinished(term)(c)
      expect(budCount(shoot)).toBe(0)
      expect(growth(shoot).timed).toHaveLength(elements(shoot).length)
    })
  })

  it('finishing a rule keeps its elements', () => {
    law.holds(arbRuleTerm, arbContext, (term, c) => {
      const open = elements(interpret(term)(c))
      const finished = elements(interpret(finishTerm(term))(c))
      return open.length === finished.length && open.every((placed, i) => eqPath(placed.path, finished[i].path))
    })
  })

  it("a fixed-count rule's bud count is the same at two generated contexts", () => {
    law.holds(
      arbFixedCountRuleTerm,
      arbContext,
      arbContext,
      (term, a, b) => budCount(interpret(term)(a)) === budCount(interpret(term)(b)),
    )
  })

  it("a fixed-timing rule's bud times are the same at two generated contexts", () => {
    law.holds(arbFixedTimingRuleTerm, arbContext, arbContext, (term, a, b) => {
      const times = (c: Context<Rest>) => budTimes(interpret(term)(c)).map((opened) => opened.time)
      expect(times(a)).toEqual(times(b))
    })
  })

  it('readingEverything changes only what elements read', () => {
    law.holds(arbRuleTerm, arbContext, (term, c) => {
      const before = interpret(term)(c)
      const after = interpret(readingEverything(term))(c)
      expect(outline(after)).toBe(outline(before))
      expect(buds(after).every((ctx, i) => eqContext(ctx, buds(before)[i]))).toBe(true)
      expect(elements(after).every(({ element }) => READINGS.every((reading) => reading in element.values))).toBe(true)
    })
  })

  // A law about rules says little if the rules it is checked on ignore
  // their context. A rule that grows no element has nothing to show a
  // context with once its buds are closed, so the shares are of finished
  // shoots: the stricter measure.
  it('most generated rules grow a different finished shoot when the seed, the rest or the path changes', () => {
    const cases = sampleOf(fc.tuple(arbRuleTerm, arbContext, arbContext))
    const differs = (change: (a: Context<Rest>, b: Context<Rest>) => Context<Rest>) =>
      share(cases, ([term, a, b]) => {
        const rule = interpretFinished(term)
        return !eqFinishedShoot(rule(a), rule(change(a, b)))
      })
    expect(differs((a, b) => ({ ...a, seed: b.seed }))).toBeGreaterThan(0.6)
    expect(differs((a, b) => ({ ...a, rest: b.rest }))).toBeGreaterThan(0.6)
    expect(differs((a, b) => ({ ...a, path: b.path }))).toBeGreaterThan(0.6)
  })

  it('rules that grow no element, and rules that leave no bud open, are a minority', () => {
    const shoots = sampleOf(fc.tuple(arbRuleTerm, arbContext)).map(([term, c]) => interpret(term)(c))
    expect(share(shoots, (shoot) => elements(shoot).length === 0)).toBeLessThan(0.2)
    expect(share(shoots, (shoot) => elements(shoot).length === 0)).toBeGreaterThan(0)
    expect(share(shoots, (shoot) => budCount(shoot) === 0)).toBeLessThan(0.4)
    expect(share(shoots, (shoot) => budCount(shoot) > 1)).toBeGreaterThan(0.2)
  })

  it('the restricted rules still change shape with the context, and unrestricted ones change bud count and bud time', () => {
    const outlinesDiffer = (arb: fc.Arbitrary<RuleTerm>) =>
      share(sampleOf(fc.tuple(arb, arbContext, arbContext)), ([term, a, b]) => {
        const rule = interpret(term)
        return outline(rule(a)) !== outline(rule(b))
      })
    expect(outlinesDiffer(arbFixedCountRuleTerm)).toBeGreaterThan(0.05)
    expect(outlinesDiffer(arbFixedTimingRuleTerm)).toBeGreaterThan(0.05)

    const cases = sampleOf(fc.tuple(arbRuleTerm, arbContext, arbContext))
    expect(
      share(cases, ([term, a, b]) => budCount(interpret(term)(a)) !== budCount(interpret(term)(b))),
    ).toBeGreaterThan(0.05)
    expect(
      share(cases, ([term, a, b]) => latestBudTime(interpret(term)(a)) !== latestBudTime(interpret(term)(b))),
    ).toBeGreaterThan(0.1)
  })
})

describe('shoots as data', () => {
  it('a finished shoot has no open buds and no clashing element', () => {
    law.holds(arbFinishedShoot, (shoot) => {
      expect(budCount(shoot)).toBe(0)
      expect(growth(shoot).timed).toHaveLength(elements(shoot).length)
    })
  })

  it('generated shoots include empty ones, ones with several elements and ones with open buds', () => {
    const finished = sampleOf(arbFinishedShoot)
    expect(share(finished, (shoot) => elements(shoot).length === 0)).toBeGreaterThan(0)
    expect(share(finished, (shoot) => elements(shoot).length === 0)).toBeLessThan(0.2)
    expect(share(finished, (shoot) => elements(shoot).length > 3)).toBeGreaterThan(0.2)
    expect(share(sampleOf(arbShoot), (shoot) => budCount(shoot) > 0)).toBeGreaterThan(0.2)
  })

  it('slots lists every element and every bud, each at its position', () => {
    law.holds(arbShoot, arbPath, (shoot, root) => {
      const all = slots(shoot, root)
      const elementPaths = all.filter((slot) => slot.kind === 'element').map((slot) => slot.path)
      expect(elementPaths).toEqual(elements(shoot, root).map((placed) => placed.path))
      expect(all.filter((slot) => slot.kind === 'bud')).toHaveLength(budCount(shoot))
      expect(all.every((slot) => isUnder(slot.path, root))).toBe(true)
    })
  })
})

describe('times to sample at', () => {
  it('a time at a position is a multiple of 1/128', () => {
    law.holds(arbFinishedShoot, arbPosition, (shoot, position) =>
      Number.isInteger(timeAt(growth(shoot), position) * 128),
    )
  })

  it('positions fall before a growth starts, while it is growing and once it has settled', () => {
    // Measured on 20 000: 15% before, 55% strictly inside, 28% at or after
    // the settle time. A generator that put nearly every time at 0 or far
    // past the end would leave T2 and T4 comparing empty or settled
    // drawings only.
    const cases = sampleOf(fc.tuple(arbFinishedShoot, arbPosition)).map(([shoot, position]) => {
      const g = growth(shoot)
      return { t: timeAt(g, position), end: settle(g) }
    })
    expect(share(cases, ({ t }) => t < 0)).toBeGreaterThan(0.05)
    expect(share(cases, ({ t, end }) => 0 < t && t < end)).toBeGreaterThan(0.3)
    expect(share(cases, ({ t, end }) => t >= end)).toBeGreaterThan(0.1)
  })
})

describe('equality of rules', () => {
  it('a rule term equals itself at any contexts, and bud is not closed at any', () => {
    law.holds(arbRuleTerm, fc.array(arbContext, { minLength: 1 }), (term, contexts) => {
      const eq = eqRuleTermsAt(contexts)
      return eq(term, term) && !eq(budTerm, closedTerm)
    })
  })

  it('thenProbed keeps the contexts of both rules, and eqProbedRule compares at the contexts of both sides', () => {
    law.holds(arbProbedRule, arbProbedRule, (a, b) => {
      expect(thenProbed(a, b).at).toHaveLength(a.at.length + b.at.length)
      // A constant brings no contexts; it is compared at the other side's.
      expect(eqProbedRule(a, probed(b.term))).toBe(eqRuleTermsAt(a.at)(a.term, b.term))
      expect(eqProbedRule(probed(b.term), a)).toBe(eqRuleTermsAt(a.at)(b.term, a.term))
    })
  })

  it('comparing rules at no contexts throws: it would pass whatever the rules were', () => {
    expect(() => eqRuleTermsAt([])(budTerm, closedTerm)).toThrow()
    expect(() => eqProbedRule(probed(budTerm), probed(closedTerm))).toThrow()
  })
})
