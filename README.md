# generative-morphology

A generative WebGL artwork that animates plant growth. Load the page and see a plant with randomly selected morphologies (e.g. pinnately compound leaves, oppositely arranged) grow according to [Goethe's model](rfcs/rfc_003_goethean_morphology.md). I will focus on trees because that's what I know.

**1. Mathematically encode Goethe's observations in _[Metamorphosis of Plants](https://en.wikipedia.org/wiki/Metamorphosis_of_Plants)_ (1790)**

Goethe made some very interesting albeit idealised observations about plants. This project adopts the archetypal recurrence of fundamental morphologies ([_all is leaf_](PRINCIPLES.md#design-principles)), and the alternation of [expansion and contraction](rfcs/rfc_003_goethean_morphology.md) along the axis, with [anastomosis](GLOSSARY.md) at extreme contraction. Alongside these it models rare [mutations](rfcs/rfc_004_traits_rarity_mutation.md) such as a weeping form.

One project goal is to apply formal methods of verifying the correctness of such complex system properties. So far that means laws derived from a stated meaning and checked by property tests. Whether a proof tool adds anything is still open. The method borrows heavily from [Conal Elliott's](http://conal.net/papers/type-class-morphisms/) idea of [denotational design](rfcs/rfc_001_meaning_first.md).

![One axis from vegetative leaves through calyx, corolla, stamens and pistil, labelled as expansions and contractions; and five sepals drawn separately and as the union of their fusion group](docs/diagrams/plant/stages.svg)

_The stages along one axis, each an expansion or a contraction of the one leaf archetype. From the [glossary](GLOSSARY.md#diagrams)._

**2. Create something beautiful**

Correctness alone, however, says nothing about the lived experience of using software. It makes no guarantees about meaning or beauty. Much of Goethe's account did not survive as botany. What we can observe is not the result of a progressive refinement of sap after all, and expansion and contraction did not hold as law. Yet his central claim, that the organs of a flower are transformed leaves, is supported by modern genetics, and the work remains relevant over two centuries later. Another project goal is to emphasise meaning, and seek it in dialogue with correctness.

Goethe's botanical work applied a practice of participatory observation that he went on developing for the rest of his life. He later named it 'gentle empiricism' (_zarte Empirie_), which both deeply appreciates and subtly de-emphasises evidence-based reasoning. It's a disciplined practice of entwining oneself in the object of study, making room for intuition without sacrificing rigour. I'm exploring this as an analogy to the act of design in highly technical environments. I also just think it's fun and cool.

## Intended output

**Step 1:**
Open a web page and see a randomly generated, theoretical plant grow. It animates from a point, grows to maturity, then settles into the final frame as a static image. The plant structure is generated in 3D and rendered as an animated line drawing. Whether that drawing is 2D or 3D is still open.

**Step 2:**
Open a web page and select a species. The key traits of that species get locked in, and a theoretical model of that set of morphologies is rendered. This is likely an interim step towards:

**Step 3:**
Hook it into the [Hackney Tree Map](https://github.com/nicc/hackney-tree-filter) to generate a plant derived from a distribution of the morphologies observable in your immediate vicinity.

## Status

It's early. The work so far is mostly design: [RFCs](rfcs/), one approved [spec](specs/SPEC_001_growth_algebra.md) and the [glossary](GLOSSARY.md), with a tested core underneath that nothing draws from yet.

Implemented and visible:
* a "[jig](src/ui/controls.ts)" (real-time simulation environment with parameter controls) for development and design
* parameter locks (to override the random draw / generate an approximation of a real species)
* a placeholder slice that exercises the pipeline end to end, from seed to canvas
* [illustrated glossaries](GLOSSARY.md#diagrams) that establish a shared design language

Implemented and tested, not yet drawn (see [the two algebras](#the-two-algebras)):
* an algebra of form that governs structural growth ([SPEC 001](specs/SPEC_001_growth_algebra.md)): rules that grow shoots, composed by `then`, with [property tests](src/generation/tree.laws.test.ts)
* an algebra of lives that governs the '[life](docs/diagrams/model/life.svg)' of each element (i.e. time): changes composed in sequence and concurrently, with [property tests](src/generation/life.laws.test.ts)
* determinism by seed (an animation frame is just a function of a plant and a time, and all randomness derives from one seed)

Designed:
* [morphological traits](rfcs/rfc_004_traits_rarity_mutation.md)
* stages that alternate [expansion and contraction](rfcs/rfc_003_goethean_morphology.md)
* a simplified, geometry-based form of [anastomosis](rfcs/rfc_003_goethean_morphology.md)
* mutations ([sports](rfcs/rfc_004_traits_rarity_mutation.md) and cultivars e.g. 'weeping')
* a [time-scrubber](rfcs/rfc_002_growth_algebra.md) for frame-by-frame animation preview

## Running it

Node 22 (the version CI uses).

```sh
npm install
npm run dev      # the app, with the jig
npm run build    # tsc, then vite build
npm test         # vitest
npm run lint     # eslint, then check:specs
```

You'll see a very basic jig and a crude tree structure. At this point we're still establishing some fundamental correctness upon which meaning will be built.

## How it works

```
seed + GenerationParams → generation → StructureNode tree (with provenance) → render → canvas
                              ↑
                   ui (the jig: params, locks, new seed)
```

The code is in four parts, and lint rules restrict what each may import:

- **Generation** ([src/generation/](src/generation/)) decides what a structure is. It is pure and seeded: the same seed and parameters always give the same structure, and it does not know WebGL exists.
- **Render** ([src/render/](src/render/)) draws whatever structure it is handed. Every WebGL2 call is here.
- **The jig** ([src/ui/](src/ui/)) is the control panel: parameters, locks and the new-seed button. A change in the panel regenerates the structure.
- **Testing** ([src/testing/](src/testing/)) holds the support for property tests: checkers for algebraic laws, and the generators they run over.

Generation and rendering are kept apart so that a structure can be inspected and tested without a GPU, and so that how it is drawn can change without touching the rules. Every structure node records the rule, parameters and seed lineage that produced it.

The diagram shows what is drawn today, which comes from a placeholder rule (`stub-branch`). The growth algebra of [SPEC 001](specs/SPEC_001_growth_algebra.md) is in `src/generation` beside it ([tree.ts](src/generation/tree.ts), [life.ts](src/generation/life.ts), [growth.ts](src/generation/growth.ts)), with a property test for each law. Nothing draws from it yet; connecting the two is the next slice.

Stack: TypeScript, Vite, raw WebGL2 with [twgl.js](https://twgljs.org/) for shader and buffer boilerplate, [Tweakpane](https://cocopon.github.io/tweakpane/) for the jig, and Vitest with [fast-check](https://fast-check.dev/) for the law tests. There is no scene-graph engine and no app framework. Three.js was considered and ruled out: the object model is shaped by generation, not by a general 3D scene.

## How it is designed

**Principles first.** [PRINCIPLES.md](PRINCIPLES.md) holds thirteen numbered rules in three groups: software, workflow and design. Every generative rule traces back to one of them, and a violation has to be explicit and justified. The design principles are written deliberately, not inferred from what looks good.

**Meaning before representation.** Each generation type has a stated meaning: a mathematical object simpler than the code. An operation is specified by what it does to the meaning, laws are derived from the meaning, and each law is a property test over generated inputs. An equation that looks right but does not hold gets a test too, so that it isn't restored by accident. This is Conal Elliott's denotational design. [RFC 001](rfcs/rfc_001_meaning_first.md) says what is taken from it and what is left out.

**RFCs explore, specs decide.** A design starts as an RFC in [rfcs/](rfcs/), which records what was considered and why. Once approved, the decision moves into a spec in [specs/](specs/), or into PRINCIPLES.md if it is a principle. Specs are canonical and the code must match them; RFCs are not kept up to date afterwards. There is one spec so far, [SPEC 001](specs/SPEC_001_growth_algebra.md), for the growth algebra. RFCs 003 and 004 (stages, traits) are still in discussion.

**A shared vocabulary.** [GLOSSARY.md](GLOSSARY.md) defines terms as this project uses them, and botanical words keep their botanical sense. A term that names a structure is drawn in a labelled diagram, in one or both of two sets: the plant as it is seen, and the plant as the model composes it ([docs/diagrams/](docs/diagrams/)).

### The two algebras

The project began with a semiring in mind: addition for animations in parallel, multiplication for animations in sequence. Working out what a plant and its growth mean replaced that with two smaller algebras, one for form and one for time. The reasoning is in [RFC 002](rfcs/rfc_002_growth_algebra.md), the rules and laws are in [SPEC 001](specs/SPEC_001_growth_algebra.md), and [docs/growth-algebra.md](docs/growth-algebra.md) draws them without assuming the maths.

Each law is a property test over generated inputs. So is each equation that looks right and fails, such as right distributivity and a right zero.

## Working with Claude

This repo is built in conversation with [Claude Code](https://claude.com/claude-code). [CLAUDE.md](CLAUDE.md) is the working agreement: it is loaded into every session and says how changes are proposed, checked and landed. In practice:

- **Propose before building.** Anything non-trivial is described and approved before it is written.
- **Meaning first.** A new generation type starts with the Meaning and laws section of its RFC, which I read before the rest is drafted.
- **Issues, not TODO files.** Work, and notes that should outlive a session, are tracked in [bd](https://github.com/gastownhall/beads).
- **The toolchain enforces what it can.** The module boundaries, and the ban on ambient randomness and clocks in generation, are ESLint rules, so breaking one fails CI.
- **Every change lands through a pull request.** CI runs the build, tests and lint, and an independent Claude review checks the change against the principles, the specs and the glossary ([.github/pr-review.md](.github/pr-review.md)). The review is advisory; I read it and merge.

## Where to read more

| For | Read |
|---|---|
| Why this exists | [VISION.md](VISION.md) |
| The rules the work is held to | [PRINCIPLES.md](PRINCIPLES.md) |
| Terms, with diagrams | [GLOSSARY.md](GLOSSARY.md) |
| The design method | [RFC 001](rfcs/rfc_001_meaning_first.md) |
| What the growth core must do: each rule and law, with its test | [SPEC 001](specs/SPEC_001_growth_algebra.md) |
| Growth: shoots, buds, lives, laws | [RFC 002](rfcs/rfc_002_growth_algebra.md), drawn in [docs/growth-algebra.md](docs/growth-algebra.md) |
| Stages and the leaf archetype | [RFC 003](rfcs/rfc_003_goethean_morphology.md) |
| Traits, rarity, mutation | [RFC 004](rfcs/rfc_004_traits_rarity_mutation.md) |
| Spikes and findings | [docs/learnings/](docs/learnings/) |
