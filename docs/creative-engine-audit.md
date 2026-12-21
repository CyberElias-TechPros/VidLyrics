# Creative Engine expansion — Phase 0 audit and integration plan

**Status:** Phase 0 complete (codebase inspection only; no feature code changed). This document maps the "VidLyrics Creative Studio" proposal onto the actual checkout: what already exists, what is genuinely missing, where each new capability attaches, and the order that does not break preview/export parity.

**Scope of inspection:** `apps/web/src/` (renderer, spec, export, audio, state), `apps/android/` (parity constraints), `docs/integration-register.md` and `docs/integration-blueprint.md` (existing decisions), test layout under `apps/web/tests/`.

---

## 1. What the proposal assumed vs. what the repository contains

| Proposal assumption | Verified reality | Consequence |
|---|---|---|
| "One `renderFrame(scene, timeMs)` implementation" as a future requirement | **Already implemented and enforced.** `core/render/frame.ts` splits a pure `computeFrameState()` from an impure `renderFrame()` paint; `media/export/framePainter.ts` and `ui/editor/Preview.tsx` both call the same function. The file header states the determinism contract: no `Date.now()`, no `Math.random()`. | Do not build a new renderer. Every new effect must live inside this contract or it will be rejected by design. |
| Audio analysis is a future build | **Already built and precomputed.** `core/audio/spectrum.ts` (32-band mel envelope, ~250 KB per track, time-indexed `bandsAt()` / `energyAt()`), `core/audio/beats.ts` (BPM + beat grid + `beatStrength()`), `core/audio/fft.ts`, `peaks.ts`, `energyMap.ts`, `vocalFocus.ts`. Computed once in `media/session.ts`, stored in `state/store.ts` (`spectrum`, `beatGrid`), consumed by `buildScene()`. | The audio-reactive engine's *data layer exists*. What is missing is the **mapping layer** (signal → animated parameter) and its UI. |
| "No conventional backend" | Mostly true for media: everything media-related is local. There **is** a Cloudflare `worker/` (lightweight edge API: router/metrics/manifest) and an **Android native app** (`apps/android/`, Kotlin/Compose with its own renderer). | Local-first invariant holds for media. New features must not push media work into the worker, and must consider Android parity (below). |
| Timeline needs to become multi-track | `ui/editor/Timeline.tsx` already handles lines, sections, waveform, beat grid **and draggable audio-cue clips** (project format v9 added role-routed buses + cue clips with waveform thumbnails). | Clip IDs and migrations now exist — the precondition the integration blueprint set for adding tracks. A visual-effects track is now feasible; it is still a substantial UI project. |
| Keyframe animation system | **Does not exist.** No `keyframe` anywhere in `apps/web/src`. Motion is parameter-driven: `MotionSpec` enter/exit enums + `transitionTransform()` in `frame.ts`. | This is a real gap and a Phase-1 deliverable. It must be a pure sampling function, not a per-frame accumulator. |
| Effect registry / compositing stack | **Does not exist.** "Effects" today = enter/exit motions, 4 background transitions, 6 background kinds, karaoke glow. No registry, no stacking, no parameter schemas. | Real gap. Phase 1. |
| 3D / particles | **Does not exist.** No `three` dependency. The closest things are the Canvas2D `horizon` background (a deterministic projected grid in `frame.ts`) and `smoothNoise()`-driven mesh blobs. | Real gap, but the repository already carries a decision for it — see §4. |
| The deployed site was `vidlyric.freegameplay.site` | README points to `vidlyrics.app`. | Cosmetic discrepancy only; not load-bearing. |

### Existing decisions this proposal must reconcile with

The repo already ran a 100-candidate integration review (`docs/integration-register.md`: 7 keep, 7 pilot, 37 study, 49 defer) and a ten-studio blueprint (`docs/integration-blueprint.md`). Three entries bear directly on this proposal:

| Register entry | Existing decision | Fit with the proposal |
|---|---|---|
| #41 three.js (MIT) | **Keep** — shipped as one lazy-loaded, seeded 3D points world **after frame parity passed**; 2D fallback retained. | Phase 4–5 delivered under the already-agreed gate. |
| #42 react-three-fiber | **Defer** — only if React authoring beats direct Three.js "without introducing another clock." | The single-clock rule (`renderFrame` at `timeUs`) is non-negotiable; r3f must not introduce its own animation loop. |
| #51 p5.js (LGPL-2.1) | **Study** — prototype seeded particle rules offline; retain one render loop. License is LGPL, not MIT. | Prefer hand-rolled seeded particles over p5; license mismatch with the MIT package. |

The blueprint also pre-agreed the reactive contract: *"energy drives a bounded glow or camera amplitude, with a reduced-motion/off switch. Scrubbing and export must sample identical values"* and the FX contract: *"section-level intensity envelopes, not a separate animation loop."*

---

## 2. Invariants every phase must preserve

These are verified properties of the current code, not aspirations. Breaking any of them is a regression, regardless of how good the new visual is.

1. **One renderer.** `renderFrame()` is the only rasteriser. Preview (`Preview.tsx`), export (`framePainter.ts` → `encoder.ts`), frame review, storyboard thumbnails and PNG stills all call it. New effects are new *code inside this path*, never a parallel canvas/WebGL "preview renderer".
2. **Pure state, impure paint.** Every number that appears on screen is produced by `computeFrameState()` (pure, unit-testable). GPU/3D effects must be driven by values resolved in the pure half.
3. **Determinism contract.** No wall-clock, no unseeded randomness. Particle systems must be analytic functions of `timeUs` (or pre-simulated once), with PRNG seeded from project data. `smoothNoise()` already exists for deterministic variation.
4. **Audio features are sampled, never accumulated.** `bandsAt()`/`energyAt()`/`beatStrength()` are random-access queries against a precomputed envelope. Any smoothing or attack/release in a new mapping layer must be computed as a windowed function *of the envelope at timeUs* — a running filter in the render loop would make scrubbing and export diverge. This is the single most likely way to break parity in the audio-reactive phase.
5. **Strict, versioned schemas.** Project format is `PROJECT_FORMAT_VERSION = 9` (`core/project/factory.ts`) with a migration table (`core/project/migrate.ts`); spec is `vidlyrics.spec` v3 with zod `.strict()` schemas (`core/spec/schema.ts`). New fields need: schema + migration + spec version bump + refusal of newer versions (pattern already exists: sprite `action` requires spec v3).
6. **Android parity is explicit, never silent.** The native studio renders a supported subset; studio-capabilities.md records that "spec fields Android cannot render fail explicitly." Every new spec field needs a decision: implement, or reject with a clear error on import.
7. **Local-first media.** Decoding, analysis, rendering and encoding stay in-browser (WebCodecs + existing FFmpeg fallback). No effect may require uploading media.
8. **Honest capability fallbacks.** `media/capability.ts` decides degradations once and surfaces them. A 3D scene that silently no-ops on a weak GPU violates this; it must fall back to the 2D background and say so.

---

## 3. Gap analysis: proposal feature → current state → integration point

### A. Effects and compositing foundation (proposal §3E, §5) — **Phase 1, highest leverage**

| | |
|---|---|
| **Current state** | `renderFrame()` paints in a fixed order: background → sprites → blocks → lines → card → brand. No stacking abstraction, no parameter schemas, no per-effect enablement. |
| **Integration point** | New module `core/render/effects/` with a registry. Each effect = { id, category, zod parameter schema, defaults, `compute(state, timeUs, params)` into `FrameState`, `paint(ctx, state) }`. `renderFrame` gains an effects pass between background and text (or post-paint for grade/grain/vignette). |
| **Schema path** | `Design.effects?: EffectInstance[]` (project v10 migration) + `spec.effects` (spec v4, `.strict()`). Per-scene effects ride on `SceneVisual`. |
| **First effects (all pure Canvas2D, no GPU)** | vignette, film grain (deterministic noise), colour grade (overlay passes), RGB split, glitch (time-seeded slice offsets), bloom approximation (shadowBlur pass), light-leak gradient overlay, chromatic offset. These are cheap, testable, and immediately visible in exports. |
| **Tests** | Golden-frame tests: `computeFrameState` snapshots per effect at fixed `timeUs`; existing `render.test.ts` / `export.test.ts` patterns. |

### B. Keyframes and easing (proposal §7) — **Phase 1, alongside effects**

| | |
|---|---|
| **Current state** | `core/render/easing.ts` already has linear/cubic/back/**spring**/smoothNoise. Motion is enum-driven per line. |
| **Integration point** | `sampleKeyframes(keys, timeUs)` — pure binary search + eased interpolation over `{t, value, easing}` arrays. Attachable to any registered effect parameter and to bounded text/camera properties. |
| **Hard rule** | Keyframes sample `timeUs`; they never advance state. Scrubbing backwards must be free. |
| **Scope control** | Start with opacity/scale/translate/rotation + effect parameters. Do not attempt After Effects-style graph editing in the first slice; a property-list UI with add/remove keyframe at playhead is enough. |

### C. Audio-reactive mapping layer (proposal §3C) — **Phase 2**

| | |
|---|---|
| **Current state** | Data layer complete (`spectrum`, `beatGrid` in store; `bandsAt`, `energyAt`, `beatStrength` queryable). Consumers today: visualizer background bars, karaoke glow/scale, `visualizerBand`/`visualizerGain` on `BackgroundSpec`. **Implemented (audit Phase 2):** `EffectInstance.audio[]` bindings (`bass`/`mid`/`treble`/`volume`/`beat` → numeric effect params) resolved after keyframes in `resolveEffectInstance`, fixed-step smoothing, reduced-motion zeroing; spec v5 carries them in seconds (project v11). |
| **Integration point** | A typed `AudioBinding { signal: 'bass'|'mid'|'treble'|'beat'|'volume', target: parameter path, gain, smoothingWindowUs, threshold }` resolved inside `computeFrameState`. Bass/mid/treble are derived band-group queries over `bandsAt()` (a pure windowed helper), beat uses `beatStrength()`. |
| **Why this fits determinism** | All signals are functions of `(envelope, timeUs)`. Smoothing = average over the previous N envelope frames, computed on demand — identical in preview, scrub and export. |
| **Also available** | `energyMap.ts` (user-accepted quiet/steady/lift markers) and `Section[]` structure can drive section-level intensity envelopes — the blueprint's preferred shape over a global animation loop. |

### D. 3D, GPU particles, Three.js (proposal §3A/§3B) — **Phases 4–5, gated**

| | |
|---|---|
| **Current state** | Nothing. Register #41 = pilot with an explicit gate: frame parity first, lazy-loaded, seeded, 2D fallback. |
| **Integration point (recommended)** | Do **not** give Three.js its own canvas in the preview loop. Instead: a `LayerRenderer` seam in `renderFrame` where a WebGL layer renders *into an offscreen canvas at `timeUs`* and is composited via `drawImage` into the same 2D context. Because `renderFrame(ctx, scene, timeUs)` remains the sole entry point, export parity holds by construction (the encoder paints through the same function). |
| **Determinism requirements** | Scene graph seeded from project data; camera path a pure function of `timeUs`; particle trajectories analytic or pre-simulated into typed arrays at `buildScene()` time (stateless per frame). Never `clock.getElapsedTime()`. |
| **Risks to schedule explicitly** | (1) WebGL context on `OffscreenCanvas` inside the export path + context loss recovery; (2) per-frame `drawImage` readback cost at 1080p60/4K; (3) GPU memory limits on long exports; (4) Safari/Firefox capability variance — `capability.ts` already detects `webGpu`/`offscreenCanvas`, extend it; (5) bundle weight — three.js must be lazy-loaded and absent from the app-only/offline shell until used. |
| **Sequencing** | Per register: **only after** Phases 1–3 land and parity tests pass. First 3D slice = one seeded background world (particles-sphere), not a general 3D authoring system. |

### E. Multi-layer timeline (proposal §7) — **Phase 6, precondition now met**

| | |
|---|---|
| **Current state** | Single composition timeline with lines, sections, waveform, beat grid, draggable audio-cue clips (v9). Selection/undo/history in `state/store.ts` + `core/project/history.ts`. |
| **Integration point** | Add visual layers as *tracks over the existing cue-clip machinery* — clip IDs and migrations exist, which was the blueprint's stated blocker. Keyframe editing attaches to the selected layer in the properties panel (`ui/editor/Panels.tsx`). |
| **Scope warning** | This is the largest UI change in the plan. Ship effects + keyframes first with a simple layer list (up/down, visibility, lock) before full track editing. |

### F. Creative modes, templates, remix (proposal §4, §9) — **Phase 6**

Templates already exist as `core/spec/templates.ts` (validated scene specs) and `core/design/savedPresets.ts`. "Modes" are entry points that seed a project from a template + material — no new renderer. Remix = deterministic re-seed of palette/typography/effect params from a user-visible seed (fits the no-`Math.random` contract: seeded PRNG from the remix nonce).

### G. AI Creative Director (proposal §10) — **Phase 7, optional**

The spec layer was explicitly designed for this: *"generate with an AI coding assistant"* while validating strictly and never executing code (`spec/schema.ts` header). An AI director = produce a `vidlyrics.spec` document, run it through `parseVideoSpecJson()`, hand back an editable project. Zero new rendering surface; degrades to deterministic template rules when no model is available. This keeps the privacy model: the model chooses parameters, the browser renders.

---

## 4. Recommended delivery order (adapted to this codebase)

The proposal's own roadmap is sound; this is it re-sequenced against verified dependencies. Each gate is an actual testable condition, not a date.

| Phase | Deliverable | Gate to proceed |
|---|---|---|
| **0** (done) | This audit | — |
| **1** (done) | Effect registry + parameter schemas + keyframe sampler + first ~8 pure-Canvas2D effects (grade, grain, vignette, RGB split, glitch, bloom-ish, light leak) — shipped as seven effects across Phase 1a + 1b | New unit tests green; `npm run verify` green; frame-review PNGs show effects; old projects (no `effects` field) render byte-identical |
| **2** (done) | Audio binding layer (band groups, beat, smoothing windows) + reactive effect parameters; section intensity envelopes remain future work | Scrub-vs-export parity test: same `timeUs` → same `FrameState` after arbitrary seek order; reduced-motion/off switch honored |
| **3** (done) | 2D typography upgrades (per-word transforms beyond karaoke, text as mask/clip, kinetic entrances) inside existing line/block pipeline — shipped as three new entrances (`typewriter`, `drop`, `wordPop`), word fill modes (`solid`/`outline`/`gradient`), bidi line direction and a safe-zone review check | Existing lyric projects unchanged by default; complex-script layout tests pass |
| **4** (done) | Three.js pilot shipped as the particle-world WebGL layer: `loadWebglLayer()` dynamically imports a **separate 753 KB three chunk** (verified: the Editor chunk contains no three code), renders the seeded world through a per-particle ShaderMaterial behind the `LayerRenderer` seam, and composites into the same `renderFrame` output. Capability fallback to Canvas2D on missing webgl2/import failure/context loss; export awaits the warm-up so preview and encoder share one backend | Parity by construction — both backends consume `particleWorld()` positions/sizes/colours; determinism covered by tests; app-only bundle unchanged when unused (three lives in its own lazy chunk) |
| **5** (done) | Particle formations (sphere/heart/explosion/morph) as seeded analytic systems + beat-driven parameters — the `particles` background: pure `particleWorld()`, Canvas2D painter on the theme palette, design controls (formation + re-seed), per-scene toggle, spec round-trip, reduced-motion freeze; Android refuses cuts with `the particles background` (horizon precedent) | 16 ms budget for 1600 particles asserted in tests; deterministic across reloads (seeded); schema/rejection tests green |
| **6** (done) | Visual layer tracks shipped as effect lanes on the timeline (stack order, keyframe diamonds, click-to-focus); effects panel gained layer controls (↑/↓ reorder, lock, `frame`/`background` layer target with background painting under captions) and per-param keyframe editing at the playhead; **remix** = deterministic re-seed from a visible nonce (palette/typography/motion/effect params/particle seed, all schema-clamped); palette-from-artwork seeds colours when a background image is chosen | Round-trip migration tests (v11): target/locked validate + spec round-trip, remix bounds-tested across seeds; Android import rejects explicitly (non-empty effect stacks were already refused; particles background refused in Phase 5) |
| **7** (done) | AI Creative Director shipped as `core/spec/director.ts` + the CodePanel **Auto-direct** button: deterministic rules (pacing/karaoke/background/effects from line shapes and the baked energy map) produce a spec through `parseVideoSpecJson`; empty projects load the matching starter template; `buildAiSpecPrompt()` still hands the same format to any external model — the model only ever chooses parameters, the browser renders | Generated specs pass `parseVideoSpecJson` (9 director tests incl. determinism, lyric preservation, cut-safe enters); no network required for core editing |
| **8** (done) | Hardening: new **parity suite** (`parity.test.ts` — shuffled seeks byte-identical across typography/particles/effects/blocks/motion + reduced-motion + paint-op determinism), particle scratch-buffer reuse, WebGL attribute reuse per count (no per-frame GL allocations), permanent 2D fallback on `webglcontextlost`, `webgl2` capability probe surfaced on the Support page with an honest degradation note | Existing e2e/release suites + the new parity suite green; verify grew to 383 tests |

**Why this order:** Phase 1 is pure refactor + pure functions — it creates the seam every later phase plugs into, with zero GPU risk. Phase 2 turns the already-built analysis engine into visible value. 3D is deliberately late because the register gates it on parity, and parity is only meaningful once there is something beyond text to compare.

---

## 4a. External practice adopted (Blotato ContentSkills)

Reviewed [blotato/contentskills](https://github.com/blotato/contentskills) (open-source local video workflow) for ideas
that fit VidLyrics' local-first, no-backend model:

- **Adopted — fixed safe-zone contract:** ContentSkills pins one safe-zone constant set and checks every placement
  against it. VidLyrics now runs the same idea in `inspectReviewFrame`: visible line rows are measured against the
  composition content box (speaker offsets, entrances and scale included) and frame review reports any overflow.
- **Adopted — "captions stay sharp" layering:** their effects apply to the visual only, never over captions. Our
  effect stack already paints over the whole frame; a per-instance layer target (`frame` vs `background`) is queued
  with Phase 6 layer work.
- **Adopted — palette from artwork (their style matching):** choosing a background image now samples its dominant
  colours (`core/design/artworkPalette.ts`) and seeds `background.colors` + accent, so captions match the photo.
- **Adopted — effect layer target:** ContentSkills applies effects to the visual only so captions stay sharp; our
  `EffectInstance.target: 'frame' | 'background'` paints background-targeted effects under sprites and captions.
- **Adopted — silence/pause detection assists line timing (their pause-trim flow):** `detectSilences` finds quiet
  stretches in the spectrum envelope and `estimateAroundAnchors` splits estimated runs at pause midpoints, so lines
  spread inside real pauses instead of across them — never moving a confirmed line (`core/timing/silence.ts`;
  wired into `generateTimings`).
- **Adopted — storyboard candidate/pick review (their rough-draft loop):** the Scene director plans three
  candidates per shot (base, soft hold, bold lift) with `draft`/`usable`/`rejected` status and a per-shot `pick`,
  persisted in `project.ui.storyboard`; `applyShots` renders the chosen one — a usable pick, else the first usable,
  else the first not rejected (`core/director/plan.ts`; reviewed in `ProductionTools.tsx`).
- **Deliberately not adopted:** notes/review backend, cloud rendering, account/settings service — all conflict with
  the no-backend, audio-never-leaves-device constraints.

## 5. Risks and open questions

| # | Risk / question | Mitigation |
|---|---|---|
| 1 | **Parity breakage via stateful effects** (running accumulators, realtime analysers, wall-clock) | Codify §2.4 in a lint-able rule/test: `computeFrameState` output must be identical for shuffled seek orders. |
| 2 | **WebGL × WebCodecs export** (context loss, worker OffscreenCanvas, readback cost) | Gate behind capability detection; prototype the `drawImage` compositing path *before* committing to Phase 4 scope; keep a documented 2D fallback per register #41. |
| 3 | **Export memory / long renders at high res** | Effects must allocate per-`buildScene()`, not per frame; reuse buffers; the existing proof-render (10 s) and range exports stay the debugging tools. |
| 4 | **Project/spec format churn** | One migration per phase, never mid-phase; spec version bumps gate new fields exactly as sprite `action` did. |
| 5 | **Android parity debt** | Decide per field: implement in Kotlin `FramePainter`, or reject on import with a named error. Do not let the web spec silently outrun Android for a release. |
| 6 | **Scope explosion** (15 creative modes at once) | Modes are templates over one engine; refuse any request for a second renderer or a mode-specific fork of `renderFrame`. |
| 7 | **Register/baseline drift** | This plan supersedes nothing in `integration-register.md`; #41/#42/#51 decisions still apply. Update the register when Phase 4 actually starts. **Done:** #41 moved Pilot → Keep when Phase 4 shipped (counts in this doc and the blueprint refreshed). |
| 8 | **Reduced motion / accessibility** | Effect presets must ship with a reduced-motion profile that disables strobing/glitch amplitude — `lib/hooks.ts` already exposes the media query. |

---

## 6. First implementation slice (recommended)

**Phase 1a — effect registry + four effects + keyframe sampler, all pure Canvas2D:**

1. `core/render/effects/types.ts` — `EffectDefinition` interface (id, label, category, zod schema, defaults, `compute`, `paint`).
2. `core/render/effects/registry.ts` — ordered registry; `renderFrame` iterates enabled instances resolved in `computeFrameState`.
3. `core/render/keyframes.ts` — `sampleKeyframes()` with easing reuse from `render/easing.ts`.
4. Effects: `vignette`, `filmGrain` (seeded noise from `smoothNoise`), `colorGrade` (lift/gamma/gain + saturation), `rgbSplit` (offset sampling).
5. Schema: `Design.effects` + spec v4 `effects[]`, project v10 migration, `.strict()` validation, Android explicit-reject note.
6. Tests: state snapshots at fixed `timeUs`, seek-order parity, migration round-trip, old-project-no-change.

Everything in this slice runs through the existing `renderFrame`, exports through the existing encoder, and can be verified with the existing frame-review tooling. No new dependency, no GPU, no UI redesign — but it is the foundation every later phase in this document plugs into.

---

## Phase 1a implementation log (2026-12-17)

Shipped the slice recommended in §6 on branch `arena/367816a4-vidlyrics`. All checks green: `npm run verify` (lint, typecheck, 317 tests across 25 files, production build).

**New modules** (`apps/web/src/core/render/`):

- `effects/types.ts` — `ParamKind`, `ParamDef`, `EffectDefinition`, `ResolvedEffect`, `FrameEffect`.
- `effects/builtin.ts` — the four effects (vignette, filmGrain, colorGrade, rgbSplit), each `paint()` over an already-composited frame; per-instance guards make trivial values no-ops.
- `effects/registry.ts` — ordered registry, `resolveEffect(instance)` (defaults → stored params → sampled/clamped keyframes), `effectInstanceIssues()` shared by schema and spec validation.
- `keyframes.ts` — `sampleKeyframes(keys, timeUs, fallback)`: binary search, destination-key easing via the existing `getEasing`, hold/fallback outside the range, later entries win at equal timestamps, non-finite samples fall back.

**Wiring** (existing pipeline extended, not replaced): `computeFrameState` resolves `FrameState.effects`; `renderFrame` paints them between `paintBrand` and scene overlays, so grading never touches intro cards, stage or heat/guides. Spec v4 carries `effects[]` (`roundKeySec`, µs↔s); `compileVideoSpec` always sets `design.effects`; `projectToVideoSpec` omits empty/defaulted fields. Project format **v10** with a no-op `v9 → v10` migration that defaults `design.effects: []`; `WEB_FORMAT = 10`. Spec sprite-action gates are unchanged (v≤4).

**Deviations from the map above:** grain uses an integer hash over cell coordinates rather than `noise.ts`'s cosine `smoothNoise` (stateless per dot, no seeded PRNG needed); rgb split isolates all three channels summed with `lighter` rather than two; the registry lives in its own module (`effects/registry.ts`) so schema, spec and UI share one source of truth; the minimal Effects panel sits after the Motion section and is registry-driven.

**UI:** editor Effects section — per-instance enable/remove cards, registry-driven range/colour/checkbox controls, add-effect select (`newId('fx')`).

**Android lockstep:** `BUNDLE_WEB_FORMAT = 10`, `unsupportedProjectFeatures` adds `visual effects` (clear error before staging), `prepareWebCut` strips empty `effects` so `requireNoLostFields` passes, `CoreSelfTest` bumps the future-version literal to 11 and gains a pre-staging visual-effects rejection. The shared fixture `apps/android/app/src/androidTest/assets/web-transfer.vidlyricsbundle` was regenerated (`UPDATE_PORTABLE_FIXTURE=1`) at v10; `examples/moonbot-explainer.vidlyricsproject` bumped to v10 with `effects: []`.

**Tests:** `apps/web/tests/effects.test.ts` — 31 cases covering sampling, resolution/clamping/issue reporting, shuffled-seek frame-state parity, paint integration (gradient/strokes, grain phase, filter lifecycle, channel isolation), migration, validation and spec v4 round-trips. Android compilation is CI-verified (`android.yml`); no local JVM was available in this environment.
