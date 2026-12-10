# SPEC 001: Growth algebra

Status: Approved
Date: 2026-12-09
Source: RFC 002

## Summary

- The tree: contexts, elements, shoots, rules, and the four operations that build rules (`bud`, `closed`, `grow`, `then`).
- Paths and seeds: what a slot's id is, and where its seed comes from.
- Lives: the two atoms, the two operations, the meaning of a life, and what a clash is.
- Growth: start times, the settle time, `sample`, and what a drawing holds.
- Time outside the algebra: the two warps, and a plant's duration in seconds.
- The laws, the equations that do not hold, and the measurements, each with the property test that checks it.

Scope. This is the core in [src/generation/tree.ts](../src/generation/tree.ts), [src/generation/life.ts](../src/generation/life.ts) and [src/generation/growth.ts](../src/generation/growth.ts). It says nothing about which rules build a plant (RFC 003), where their values come from (RFC 004), or how a drawing is rendered. Nothing renders from this core yet; that is slice 1b (generative-morphology-p3p). The rules serve principles 1, 2, 3, 4 and 7; R18, R22 and R24 serve principle 10.

Figures. The linked figures were drawn before this spec. Where the text inside one disagrees with a rule here, the rule is right; two do so today: the life figure words the settle time as "the latest moment anything still changes" (R21 is exact), and the form-laws figure says slice 1a is still to test the laws (generative-morphology-6l8).

Notation. `then(f, g)` is the operation named `andThen` in code (R6). `a · b` is sequential, `a + b` is concurrent, `d(a)` is the duration of the life `a`. Times are in growth units unless seconds are named.

## Rules

### Tree

Code: [src/generation/tree.ts](../src/generation/tree.ts). Drawn: [the four operations](../docs/diagrams/algebra/operations.svg), [the tree](../docs/diagrams/model/tree.svg).

**R1. Context.** `Context<R> = { path, seed, rest: R }`. A path is the sequence of slot indices from the root; the root slot has the empty path. `rootContext(seed, rest)` is the context `{ path: [], seed, rest }`, with the seed taken as an unsigned 32-bit integer.

**R2. Element.** An element is plain data: `{ kind, values, primary, secondary }`. `kind` is a string, `values` are the named numbers its geometry is drawn from, `primary` and `secondary` are lives. The element's life is `primary · secondary`.

**R3. Shoot.** `Shoot<R>` is one of: a bud holding a `Context<R>`; closed; an element with one child shoot per slot, in slot order. A shoot is plain data and stores no function.

**R4. Rule.** `Rule<A, B>` is a function from a `Context<A>` to a `Shoot<B>`: it grows from a context whose `rest` is an `A`, and the buds it leaves open carry a `B`. Two rules are equal when they grow equal shoots from every context.

**R5. The four operations.** Each is given by the shoot it grows from a context `c`.

| Operation | Type | The shoot it grows from `c` |
|---|---|---|
| `bud` | `Rule<A, A>` | one open bud carrying `c` |
| `closed` | `Rule<A, B>` | one closed slot |
| `grow(e, f₁ … fₙ)`, `n ≥ 0` | `e : Context<A> → Element`, each `fᵢ : Rule<A, B>`; gives `Rule<A, B>` | the element `e(c)` with `n` slots, slot `i` holding the shoot `fᵢ` grows from `c` at slot `i` |
| `then(f, g)` | `f : Rule<A, B>`, `g : Rule<B, C>`; gives `Rule<A, C>` | the shoot `f` grows from `c`, with each open bud replaced by the shoot `g` grows from that bud's context |

"`c` at slot `i`" is the context whose path is `c`'s extended by `i`, whose seed is `deriveSeed(c.seed, i)` ([src/generation/rng.ts](../src/generation/rng.ts)), and whose `rest` is `c`'s.

With no slots, `grow(e)` leaves no bud open, so it is a `Rule<A, B>` for every `B`, as `closed` is (in code both default `B` to `never`). A leaf written on its own, `leaf = grow(blade)`, therefore fits in a slot of any element. Test, in `src/generation/tree.laws.test.ts`: "an element with no slots leaves no bud open, so its rule fits wherever any bud type is wanted".

**R6. `then` is exported as `andThen`.** No module exports or re-exports anything named `then`. (`await import()` takes a module that exports `then` for a promise and never settles.)

**R7. Changing `rest` for one slot.** `withRest(m, f)`, with `m : A → B` and `f : Rule<B, C>`, is the `Rule<A, C>` that grows from `c` what `f` grows from `c` with `m` applied to its `rest`. The path and the seed pass through unchanged and `m` receives neither. It is function composition (`f ∘ m` in RFC 002), not a fifth operation. Test, in `src/generation/tree.laws.test.ts`: "withRest applies the change to rest, leaves the path and the seed alone, and reaches only the rule it is in front of".

**R8. Only the operations extend a path or derive a seed.** A slot's id is its path. Laws I1 to I3 hold for rules built from `bud`, `closed`, `grow`, `then`, `withRest` and choices between such rules made by reading the context. The type does not enforce this: `Rule` is any function from a context to a shoot, and a function that builds a context itself breaks I1 and I2 (the tests are listed with those laws).

**R9. A finished shoot** is a `Shoot<never>`: one with no open buds. A rule is finished by continuing it with closed, `then(f, closed)`.

**R10. Reading a shoot.** `elements(shoot, root)` lists the shoot's elements, parents before children and slots in order, each with the path of the slot it occupies, counted from `root` (the empty path if not given). `buds(shoot)` lists the contexts of its open buds in slot order. `budCount(shoot)` is the number of open buds.

**R11. Equality of elements and shoots.** Two elements are equal when their kinds are equal, their values have the same names each with the same number, the meanings of their whole lives are equal (R14) and their primary durations are equal. In values, NaN equals NaN and −0 equals 0. Two shoots are equal when they have the same shape, slot for slot: closed equals closed; two buds are equal when their paths, seeds and `rest` are (`eqShoot` is given the equality of `rest`); two elements are equal as above with the same number of slots and equal children. An element's values are not checked: the core carries them and never calculates with them. Tests, in `src/generation/tree.laws.test.ts`: "an element is equal to itself and to a copy of itself, whatever numbers its values hold"; "two elements that differ in one value, or in which values they have, are not equal"; "two shoots that differ in one thing in one slot are not equal".

### Life

Code: [src/generation/life.ts](../src/generation/life.ts). Drawn: [one element's life](../docs/diagrams/model/life.svg), panel a. Tests for R12 to R17 are in `src/generation/life.laws.test.ts`.

**R12. A life is a term.** It is built from two atoms and two operations:

- `pause(duration)`: nothing changes for `duration`.
- `change(key, duration, from, to)`: one key goes from `from` to `to` over `duration`.
- `sequential(a, b)`, written `a · b`: `b` after `a`.
- `concurrent(a, b)`, written `a + b`: both from the same start.

`instant` is `pause(0)`. A key is a pair (property, source): two sources may contribute to one property, each under its own key.

**R13. Numbers.** A duration is finite and not negative. A `from` or `to` is finite. `pause`, `change` and `meaning` throw a `RangeError` for any other number, wherever it sits in a term, including a term written as a literal without `pause` and `change`. A sum of durations is a duration: `meaning` throws for a sequence whose durations sum to more than a double can hold. −0 and 0 are one number and a meaning holds 0 for both. Tests: "pause and change reject a negative, NaN or infinite duration, and accept every other"; "change rejects a NaN or infinite value, and accepts every finite one"; "a change with a NaN value would otherwise pass for another change to the same key"; "meaning rejects a literal term that pause and change would have rejected, wherever it sits in a life"; "meaning rejects a sequence whose durations sum past the largest number, so every duration is finite"; "-0 and 0 are one number: a life written with either has the same meaning, structurally".

**R14. The meaning of a life** is a duration and a set of contributions. A contribution is `{ key, start, duration, from, to }`, with `start` measured from the start of the life.

| Life | Duration | Contributions |
|---|---|---|
| `pause(x)` | `x` | none |
| `change(k, x, from, to)` | `x` | one: `{ k, start 0, duration x, from, to }` |
| `a · b` | `d(a) + d(b)` | those of `a`, united with those of `b` each started `d(a)` later |
| `a + b` | `max(d(a), d(b))` | those of `a` united with those of `b` |

Two contributions are the same contribution when key, start, duration, `from` and `to` are all equal, and the set holds it once. `meaning` returns the set in one order (by property, source, start, duration, `from`, `to`), so equal meanings are structurally equal. `meaning` is total over the terms R13 allows. Tests: "the core gives every life the meaning RFC 002 gives it"; "meaning is deterministic and leaves the term unchanged"; "contributions are held in one order, by key and then by time and values, without duplicates".

**R15. Two lives are equal when their meanings are** (`eqLife`). The term is only how a life was written. Test: "eqLife is equality of meanings".

**R16. The value of a contribution** at time `t`, for an element that started at `origin`, is `from` for `t` before `origin + start`, `to` for `t` at or after `origin + start + duration`, and between the two it moves linearly from `from` to `to`. A contribution of duration 0 has the value `to` from its start on. (`valueAt`; holds while `to − from` is finite as a double.) Tests: "is from before the start, to at and after the end, and between the two in between"; "is linear from the start to the end"; "a zero-duration change is to from its start on, and from before it".

**R17. A clash** is a key with more than one contribution in one meaning. `clashes(meaning)` lists each such key once. It reads the meaning, so a clash is found without sampling. A life with a clash has a meaning and can be composed and compared: E1 to E4 hold for every life. It cannot be sampled (R19). The same change twice at the same start is one contribution and not a clash. For a life `a` that has a contribution and takes time, `a · a` clashes on every key `a` contributes to, so one key cannot change in two successive phases of one element. Tests: "clashes are exactly the keys with more than one contribution, each reported once"; "a clash-free life has no clash, alone or concurrent with itself"; "a · a clashes on every key of a when a has a contribution and takes time".

### Growth

Code: [src/generation/growth.ts](../src/generation/growth.ts). Drawn: [growth, a sample, the settle time and the warps](../docs/diagrams/model/life.svg), panel b. Tests for R18 to R28 are in `src/generation/growth.laws.test.ts`.

**R18. A growth** is a finished shoot together with a start time for each of its elements. `growth(shoot)` gives the root element the start time 0 and every other element its parent's start time plus its parent's primary duration (T1). Elements are listed parents before children, slots in order. Paths are counted from the shoot's own root slot, which has the empty path, whatever context the shoot was grown from. A growth is determined by its shoot.

**R19. `growth` rejects a clash.** It throws for a shoot holding an element whose life `primary · secondary` has a clash. The message names the element's path as `[i.j.k]` and the clashing keys. Tests: "growth throws for an element whose life has a clash, and names its path"; "the same change twice at once is one contribution, not a clash".

**R20. Two growths are equal** when their shoots are equal, closed slots included, and so is what each lists for every element: its path, the element, its start time and the meaning of its life. `grow(e)` and `grow(e, closed)` grow different shoots and so have different growths, although their elements, start times and drawings are the same. Tests: "two growths are equal exactly when their shoots are, closed slots included"; "two growths of one shoot with different start times are not equal"; "two growths that list a different path, element or life for one element are not equal".

**R21. The settle time** is the latest element start or contribution end in the growth, and 0 for a growth with no elements. A contribution ends at its element's start time plus its own start plus its duration. A pause is not a contribution and does not move the settle time. A contribution counts whatever its values are: one whose `from` equals its `to` moves the settle time, although the drawing does not change while it runs (T3). Tests: "settle is 0 for a growth with no elements"; "a trailing pause does not move the settle time"; "T3: a change that ends on the value it began with still counts towards the settle time, so the drawing can settle earlier".

**R22. A drawing** is what `sample(g, t)` returns: the elements of `g` whose start time is at or before `t`, in the order of R18, each with its path, its kind, its values and one value per contribution of its life, by key in key order, that value being the contribution's value at `t` (R16). An element is drawn at the instant it starts, and a contribution has its last value at the instant it ends. A drawing gives one value per (property, source) key; combining several sources into one value for a property is not defined. Two drawings are equal when they hold the same elements in the same order with equal paths, kinds, values and property values. Tests: "a property keeps its first value until its change begins and has its last value once the change has ended"; "two drawings that differ in one thing in one element are not equal".

**R23. Times.** A time is any number except NaN. `sample` at −∞ is the drawing with no elements, and at +∞ it is the drawing at the settle time. `sample` and both warps throw a `RangeError` for NaN. Test: "NaN is not a time: sample, both warps and frame reject it, and take an infinite time as before the start or after the end".

**R24. The image** of a growth is `sample(g, settle(g))`.

**R25. Warps.** Seconds and the scrubber's `[0, 1]` reach `sample` only through two monotone functions applied to time first:

- `normalise(g)` takes a fraction to growth units: the fraction held to `[0, 1]`, times the settle time. 0 maps to 0 and 1 to the settle time.
- `fractionOf(durationSeconds)` takes seconds to a fraction: seconds divided by the duration, held to `[0, 1]`. The duration is finite and positive; any other throws a `RangeError`.

**R26. A plant's duration is beside the context, not in it.** A plant input is `{ seed, durationSeconds, rest }`. `growPlant(rule, input)` grows `rule`, a `Rule<R, never>`, from `rootContext(seed, rest)` and returns a plant: the growth with the input it was grown from. The duration is not a field of any context, so no rule can read it. `growPlant` stores it without reading it, and it reaches a time only through `fractionOf`, which `frame` calls; a duration that is not finite and positive is therefore rejected when a frame is asked for, not when the plant is grown. `frame(plant, seconds)` is `sample(g, normalise(g)(fractionOf(durationSeconds)(seconds)))`. (T6.)

**R27. Provenance.** A plant carries its input, so the seed of the slot at path `π` is `seedAt(input.seed, π)` (I1) and the `rest` the plant was grown from is `input.rest`. An element carries its kind and values. Which rule grew an element is not recorded (Not specified, below). Serves principle 2. Test, in `src/generation/growth.laws.test.ts`: "a plant carries the input it was grown from, so the seed of each of its slots can be found again".

**R28. Bud times.** The time a bud opens is the sum of the primary durations of the elements above it in the shoot (`budTimes`). `latestBudTime(shoot)` is the maximum over the shoot's open buds, and −∞ for a shoot with none. Test: "the latest bud time is the latest start among elements then grown at the buds".

## Laws

Each law is checked over generated inputs with the checkers in [src/testing/laws.ts](../src/testing/laws.ts) and the generators in [src/testing/arbitraries.ts](../src/testing/arbitraries.ts). A law about rules is checked at generated contexts in which the path, the seed and `rest` all vary. An equation that does not hold is asserted to fail with a `Counterexample`, and its smallest counterexample is asserted directly beside it.

The laws are statements about real numbers. The generators draw durations, starts and values from numbers whose sums are exact in floating point (multiples of 0.5, small integers; sample times in multiples of 1/128), and every comparison is exact. No law is tested to a tolerance.

Each law names its test by title. A title starts with the law's id; do not change an id.

### Form

Tests in [src/generation/tree.laws.test.ts](../src/generation/tree.laws.test.ts). Drawn: [form laws](../docs/diagrams/algebra/form-laws.svg). Equality is equality of shoots (R11), with bud contexts compared in full.

- **F1.** `then(then(f, g), h) = then(f, then(g, h))`. Test: "F1: then is associative".
- **F2.** `then(bud, f) = f = then(f, bud)`. Test: "F2: bud is the identity of then on both sides".
- **F3.** `then(closed, f) = closed`. Test: "F3: closed is a left zero of then".
- **F4.** `then(grow(e, f₁ … fₙ), h) = grow(e, then(f₁, h) … then(fₙ, h))` for `n ≥ 0`. With no slots, `then(grow(e), h) = grow(e)`: nothing is continued after an element that has no slots. Test: "F4: then passes through an element to its children".

Equations that do not hold:

- **XF1.** `then(f, closed) = closed` does not hold: closed is not a right zero. Counterexample: `then(grow(e, bud), closed)` is the element `e` with its one slot closed, for every `e` and every context. It is not closed. Test: "XF1: closed is not a right zero of then".
- **XF2.** `grow(e, q, r) = grow(e, r, q)` does not hold: slots are ordered. Counterexample: `q` a leaf whose values record the seed it was grown from, `r = bud`. `grow(e, q, r)` has the leaf in slot 0 with slot 0's seed and a bud in slot 1 carrying `c` at slot 1; `grow(e, r, q)` has a bud in slot 0 carrying `c` at slot 0 and the leaf in slot 1 with slot 1's seed. A seed belongs to the slot and does not travel with the rule. Test: "XF2: the order of an element's children matters".

### Identity

Tests in [src/generation/tree.laws.test.ts](../src/generation/tree.laws.test.ts). Drawn: [paths in a tree](../docs/diagrams/model/tree.svg). These hold for the rules of R8.

- **I1.** In a shoot grown from a root context with seed `s`, the bud or element in the slot at path `π` was handed the path `π` and the seed `seedAt(s, π)`, which is `deriveSeed` applied along `π` starting from `s`. Neither the rule nor `rest` enters. In a shoot grown from any context `c`, the slot at `π` below `c` was handed `c`'s seed derived slot by slot along `π`. A closed slot holds no context, so the law says nothing checkable about one. Test: "I1: a slot's seed is a function of the root seed and the slot's path, and of nothing else".
- **I2.** The slots of one shoot have pairwise distinct paths, and the path a bud or an element was handed is the position of its slot. Test: "I2: distinct slots of one shoot have distinct ids".
- **I3.** Locality. Take `f` grown from `c`, the path `π` of one of its open buds, and two runs that continue `f` with a different rule at `π` and the same rule `h` at every other bud. Every slot not under `π` has the same path, the same seed and the same contents in both runs. In particular, in `grow(e, bud, bud)` with slot 0 continued by either of two rules and slot 1 by `h`, slot 1 holds what `h` grows from `c` at slot 1 in both runs, however many slots slot 0's shoot has. Test: "I3: two runs that differ only in what grows under one path agree on every slot not under it".

I3 is about a change in what grows at one bud. It does not cover a change to `rest` at the root, which every rule may read (Not specified, below).

Outside R8 the laws fail:

- I1 fails for `grow(e, r)` with `r = (c) => bud({ path: c.path, seed: c.seed ^ 1, rest: c.rest })`: the bud at path `[0]` carries a seed that is not `seedAt(s, [0])`. Test: "I1: fails for a rule that writes a seed itself: the law is of the operations, not of every function of type Rule".
- I2 fails for `grow(e, r, r)` with `r = (c) => bud({ path: c.path.slice(0, -1), seed: c.seed, rest: c.rest })`: both buds record the path of the element they sit on. Test: "I2: fails for a rule that writes a path itself: two slots of one element can be given one id".

### Life

Tests in [src/generation/life.laws.test.ts](../src/generation/life.laws.test.ts). Drawn: [life laws](../docs/diagrams/algebra/life-laws.svg). Equality is equality of meanings (R15). E1 to E4 hold for every life, with or without a clash.

- **E1.** `(a · b) · c = a · (b · c)`, and `instant · a = a = a · instant`. Test: "E1: sequential is associative, with identity instant".
- **E2.** `(a + b) + c = a + (b + c)`, `a + b = b + a`, `a + a = a`, and `instant + a = a = a + instant`. Test: "E2: concurrent is associative, commutative and idempotent, with identity instant".
- **E3.** `d(a · b) = d(a) + d(b)` and `d(a + b) = max(d(a), d(b))`, with `d(pause(x)) = x`, `d(change(k, x, from, to)) = x` and `d(instant) = 0`. Every duration is finite and not negative. Duration is a homomorphism onto the non-negative numbers under `+` and `max`, where 0 is the identity of both; it is not onto the whole `(max, +)` semiring, whose identity of `max` is −∞. Test: "E3: duration is a homomorphism into (max, +)".
- **E4.** `a · (b + c) = a · b + a · c`. Test: "E4: sequential distributes over concurrent from the left".

Equations that do not hold:

- **XE1.** `(a + b) · c = a · c + b · c` does not hold. Counterexample: `a = pause(1)`, `b = pause(2)`, `c = change(k, 1, 0, 1)`. The left side has one contribution, starting at 2. The right side has two, starting at 1 and at 2: a clash on `k`. Test: "XE1: sequential does not distribute over concurrent from the right".

  What does hold: the two sides have the same duration for every `a`, `b` and `c`; and the two sides are equal wherever `a · c + b · c` has no clash. So the sides differ only where the right side cannot be sampled (R19). Test: "right distributivity holds for durations, and for whole lives wherever a·c + b·c has no clash".
- **XE2.** Lives have no zero: no life `z` has `z · a = z`, `a · z = z` or `z + a = z` for every `a`. Counterexample, for any `z`: any `a` with `d(a) > 0`. `z · a` and `a · z` last `d(z) + d(a)`, longer than `z`; and `z + (z · a)` lasts longer than `z`. It rests on E3 and on durations being finite and not negative (R13). `instant`, the identity of concurrent, is the identity of sequential and not its zero. Test: "XE2: lives have no zero".

### Time

Tests in [src/generation/growth.laws.test.ts](../src/generation/growth.laws.test.ts). Drawn: [growth](../docs/diagrams/model/life.svg), panel b.

- **T1.** Causality. A growth has one start time for each element of its shoot. The root element's is 0. Every other element's is its parent's start time plus its parent's primary duration. The parent's secondary phase does not enter. Test: "T1: every element starts exactly when the primary duration of its parent ends, and the root element at 0".
- **T2.** Prefix. For any rules `f` and `g` and any context `c`, every element `f` grows from `c` is in the growth of `then(f, closed)` and in the growth of `then(then(f, g), closed)`, with the same start time and an equal element in both; and at every time `t` the drawing of the second, cut down to `f`'s elements, equals the drawing of the first. ("`f` alone" is `then(f, closed)`: a start time is defined only for a finished shoot.) Test: "T2: then(f, g) gives the elements of f the start times and lives that f alone gives them".
- **T3.** Settling. `sample(g, t) = sample(g, settle(g))` for every `t ≥ settle(g)`. Test: "T3: at every time from the settle time on, the drawing is the one at the settle time".

  The converse is conditional. In a growth in which every change has `from` different from `to`, or whose last event is an element starting, the drawing at every time before the settle time differs from the settled one. Without the condition it fails: one element whose primary is `change(k, 2, 1, 1)` has settle time 2, and its drawing is the same at every time from 0 on (R21). Tests: "T3: the settle time is the earliest such time: at every time before it the drawing is a different one"; "T3: a change that ends on the value it began with still counts towards the settle time, so the drawing can settle earlier".
- **T4.** Sampling is a pure function. `sample` is a function of the growth and `t`, and a plant's growth is a function of the rule and the root context (seed and `rest`). Sampling writes nothing to the shoot, the growth or a drawing already returned, so samples taken in any order give the same drawing for the same `t`; and after a sample at the settle time, a sample before 0 holds no elements. Test: "T4: sampling is a pure function of the rule, the context and t".
- **T5.** The drawing at the settle time holds exactly the elements of the shoot, parents before children and slots in order, each with its kind and values and each key of its life at the `to` of that key's contribution. At any time `t`, a drawing holds exactly the elements whose start time is at or before `t`. Tests: "T5: the drawing at the settle time has exactly the elements of the shoot, each property at its final value"; "T5: an element is drawn from its start time on and is absent before it".
- **T6.** Duration is presentation. Two plant inputs that differ only in `durationSeconds` give equal growths (R20), and `frame` at the same fraction of each duration gives equal drawings. `frame(plant, 0)` is `sample(g, 0)`, and `frame(plant, s)` is the image for every `s` at or after the duration. A rule grown by `growPlant` is handed exactly `{ path: [], seed, rest }`. `normalise(g)` is monotone, takes 0 to 0 and 1 to the settle time, and holds a fraction outside `[0, 1]` at the nearer end; `fractionOf(d)` is monotone, takes 0 to 0 and `d` to 1, and holds seconds outside `[0, d]` at the nearer end. Tests: "T6: two plants that differ only in duration have the same growth, and the same drawing at the same fraction of their durations"; "T6: a rule grown as a plant is handed the root context and nothing else, so it cannot read the duration"; "T6: normalise is a monotone warp from [0, 1] onto the growth, and takes 1 to the settle time exactly"; "T6: fractionOf is a monotone warp from seconds onto [0, 1], and rejects a duration that is not finite and positive".

Equation that does not hold:

- **XT1.** T2 does not hold once each growth's times are divided by its own settle time. Counterexample: `f = grow(internode, grow(leaf), bud)`, where the internode's primary is `change(length, 1, 0, 1)` and the leaf's life is instant; `g = grow(petal)` with the same primary. In growth units the leaf starts at 1 in both growths. The settle time is 1 for `then(f, closed)` and 2 for `then(then(f, g), closed)`, so the leaf's normalised start is 1 in the first and 0.5 in the second. At fraction 0.5 the first draws the internode at length 0.5 and no leaf; the second draws the internode at length 1, the leaf and the petal. Test: "XT1: prefix fails once the time of each growth is normalised to [0, 1]".

### Measurements

A measurement of a shoot that adds across the slots of an element and multiplies along `then`. Both are conditional along `then`, and the condition is on the second rule only.

Counting open buds, in `(ℕ, +, ×)`. Tests in [src/generation/tree.laws.test.ts](../src/generation/tree.laws.test.ts).

- **C1.** `budCount(grow(e, f₁ … fₙ)(c))` is the sum over `i` of `budCount(fᵢ(c at slot i))`, and 0 when `n = 0`. Test: "C1: the bud count of grow(e, f1 … fn) is the sum of the counts of its children".
- **C2.** For any `f` and `g`, `budCount(then(f, g)(c))` is the sum, over the open buds of `f(c)`, of the bud count of `g` grown from that bud's context. When the bud count of `g` is the same number at every context, that sum is `budCount(f(c)) × budCount(g)`. `f` may be any rule. Without the condition on `g` the product fails: with `f = grow(e, bud)` and `g` the rule that grows a bud from a context no deeper than `c` and `grow(e, bud, bud)` from a deeper one, `f` and `g` each have one bud at `c` and `then(f, g)` has two. Test: "C2: the bud count of then(f, g) is the product of the counts when the count of g does not depend on the context".

Latest bud time, in `(max, +)` with −∞ for a shoot with no open buds. Tests in [src/generation/growth.laws.test.ts](../src/generation/growth.laws.test.ts).

- **C3.** `latestBudTime(bud(c)) = 0`, `latestBudTime(closed(c)) = −∞`, and `latestBudTime(grow(e, f₁ … fₙ)(c))` is the primary duration of `e(c)` plus the maximum over `i` of `latestBudTime(fᵢ(c at slot i))`, the maximum of none being −∞. Test: "C3: the latest bud time of grow(e, f1..fn) is the primary duration of e plus the latest among the children".
- **C4.** When the latest bud time of `g` is the same at every context, `latestBudTime(then(f, g)(c)) = latestBudTime(f(c)) + latestBudTime(g)`, with −∞ plus any time being −∞. `f` may be any rule. Test: "C4: for g whose bud times do not depend on the context, the latest bud time of then(f, g) is latest(f) + latest(g)".

  Without the condition it fails: `f` an element with an instant life that hands its one bud an index of 1, and `g` an element with one bud whose primary duration is 0.5 times the index. From a root context with index 0, the latest bud time of `f` is 0 and of `g` is 0, and of `then(f, g)` is 0.5. Test: "C4: the condition is needed: for a g that reads its context, the sum is not the latest bud time".

## Not specified

Undecided, so not to be assumed from the code:

- How several contributions to one key combine, and how several sources combine into one value for a property (RFC 002, open question 1). Until it is decided a clash cannot be sampled (R19) and a drawing keeps sources apart (R22).
- Any shape of change other than linear (R16).
- Whether an element's values must be finite (R11).
- Whether a contribution whose `from` equals its `to` should count towards the settle time (R21 says it does).
- Locality when `rest` changes at the root, as when a control in the jig moves. I3 does not cover it.
- Whether a context should be impossible to build outside the operations, so that the type enforces R8.
- Durations that are not exact in floating point. The laws are stated for real numbers and tested on numbers whose sums are exact. E1 fails in floating point for others: `(pause(0.1) · pause(0.2)) · pause(0.3)` and `pause(0.1) · (pause(0.2) · pause(0.3))` are not equal lives, and one change reached through both groupings is two contributions, a clash. Whether durations are held to a grid is undecided.
- Which rule grew an element. Principle 2 asks for it; no rule exists in this core yet to name (R27).
- Limits of size. The operations and `growth` recurse once per element along a path, and nothing states how deep a shoot may be.
