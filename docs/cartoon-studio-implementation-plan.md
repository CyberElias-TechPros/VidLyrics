# VidLyrics Cartoon Studio — Implementation Plan

**Status:** Phase 0 is recorded complete. Phase 1 sprite rendering and substantial Phase 2 storyboard authoring are implemented; browser-dependent acceptance gates remain open. Phase 4 now has a minimal project-local whole-image preset registry/reuse flow and deterministic idle/walk/jump actions; staging guides are preview-only. Phase 3 now has a validated project audio-cue model, local cue import/editor, preview scheduling, offline export mixing and draggable/keyboard-editable timeline clips (format v9) with compact cue waveform thumbnails, persisted role-routed buses and configurable dialogue-triggered ducking for preview and offline mixes; browser listening/acceptance remains incomplete. Named action clips and the full character system, plus Phases 3 and 5–7, remain incomplete. Phase 8 remains demand-gated. Phase 1a of the creative-engine audit is implemented: a composable effect stack (vignette, film grain, colour grade, RGB split) with parameter schemas, a keyframe sampler, project format v10 / spec v4 and Android refusal of non-empty effect stacks. Phases 1b and 2 of the audit are also implemented: glitch, bloom and light-leak effects (seven total), audio-reactive `AudioBinding`s on effect instances (project v11 / spec v5, reduced-motion aware) and the three-tier beginner/pro/advanced interface modes (legacy `simple` migrates to `pro`).

**Pre-feature baseline (2026-12-05):** `npm ci` completed; `npm run verify` passed (lint, web/worker typecheck, 16 test files / 217 tests, app-only production build). Build reports large-chunk warnings; npm reported 18 dependency audit findings. This is the historical clean baseline; subsequent sections record cartoon feature work and current verification.

**Product target:** Extend the existing browser-first video editor into a practical 2D story and explainer animation studio. The first release is not a general-purpose frame-by-frame animation package. It produces short cartoons from reusable imported artwork, deterministic motion, scene/dialogue timing, audio, and local export.

**Non-negotiable constraints inherited from VidLyrics:** preserve current lyric/video projects; validate every imported or authored spec; never execute user-provided code; preserve local-first media processing; use one deterministic frame renderer for preview and export; keep export offline and constant-frame-rate; version project/spec formats with explicit migrations; test against realistic browser/device limits.

---

## Implementation log

### Phase 0 — completed

- Installed lockfile dependencies and recorded a clean pre-feature `npm run verify` baseline: 16 test files, 217 tests, lint, web/worker typecheck, app-only production build.
- Existing warnings: large output chunks and 18 npm audit findings; neither was introduced by cartoon changes.

### Phase 1 — in progress (first code slice)

- [x] Add bounded reusable whole-image sprite placement data (`assetId`, normalized x/y/width, rotation, opacity, z-order, simple motion enum).
- [x] Extend project/spec validation and bidirectional spec compilation for sprite layers, with per-scene unique sprite IDs.
- [x] Add deterministic float, bounce, fade, slide-left/right transforms to the shared frame-state computation.
- [x] Paint sprites through the existing Canvas renderer; preserve aspect ratio and z-order.
- [x] Include sprite image IDs in local image hydration and native frame rendering.
- [x] Centralize project asset references so sprite images are included in export manifests and protected from IndexedDB garbage collection.
- [x] Bump project format to v4 with explicit v3→v4 migration; bump video spec version to v2 while continuing to accept v1.
- [x] Add validation, compile/round-trip, deterministic placement, and shared-renderer tests.
- [x] Add sprite image picker plus accessible position/size/motion controls in the selected-scene panel.
- [x] Add rotation, opacity and z-order controls in the placement UI.
- [x] Add per-sprite replace and remove actions.
- [x] Add a local image library picker so imported art can be reused across scenes/projects without re-uploading.
- [x] Verify image persistence through an actual IndexedDB browser save/reopen cycle with the sprite-persistence Playwright flow; CI browser E2E passed on `385dec5`.
- [x] Verify sprite visibility and placement in a decoded exported MP4; the portrait-export E2E samples decoded frame pixels and passed in CI on `d4a49d1`.
- [x] Add a Playwright test covering sprite import, reuse from the local image library, asset storage, project persistence and reopen; executed successfully in CI.
- [x] Add a licensed example cartoon project/assets (CC0 Moonbot artwork and three-scene project); browser E2E imports its artwork and opens the project successfully.

All 34 authored Playwright tests passed in GitHub Actions on `385dec5`, including responsive and mobile viewport assertions; the speech-export release check also passed. This sandbox’s local Chromium remains unavailable because `libnspr4.so` is missing. CI browser coverage is not a substitute for manual checks on physical devices, other browser engines, or human listening review.

A selected-scene panel now supports sprite import, placement, motion, rotation, opacity, layer order, replacement, and removal. This is still a whole-image sprite workflow; rigging and scene-level independent object tracks remain future work.

**Latest verified slice (2026-12-05):** Added six scene starters (title, establishing shot, dialogue beat, character close-up, cutaway, and outro), per-scene background authoring, a read-only safe-area crop comparison for 16:9/9:16/1:1/4:5, timed scene creation, undoable reorder, direct scene duration and transition controls, duplicate/delete actions, and lazy 16:9 canvas thumbnails that render scene midpoints through the shared deterministic renderer. Lengthening or duplicating a scene reflows/preserves word cues, extends the export range when necessary, and remains undoable. Added a non-mutating-by-default scene-boundary review for script/spec storyboards: reports long pauses without changing them, distinguishes untransitioned from explicitly-transitioned overlaps, flags scene/word cue bounds, and offers navigation plus an explicit “Mark fade” action. Boundary analysis now handles invalid/non-finite timing deterministically and excludes invalid scenes from gap/overlap classification. Added exact-adjacency, 499,999/500,000µs threshold, valid cue endpoint, zero-duration and NaN timing unit coverage. Added an interaction regression covering duration edits creating an overlap, cue interpolation staying within bounds, export-range extension, global offset remaining independent of boundary analysis, explicit fade classification, and undo restoring the previous boundary state. Reordering now refuses malformed/non-finite scene ranges instead of reflowing them into guessed or NaN timings; both storyboard and list controls are disabled with an explanatory status until scene timing is valid. Added a fixture-level pause-threshold check against the 13-scene generated-story example and imported SRT cues (499ms remains unflagged; 500ms is reported). Added renderer-level regression coverage that reorders two background-transition scenes and checks pre-transition, halfway overlay/progress, settled background, and the shared frame-state transition result. Added project-file JSON round-trip coverage proving reordered timeline sequence, gaps, scene IDs, backgrounds, and transitions survive export/import; authored an E2E export/reopen regression for scene order, IDs and exact timings; expanded crop-preview E2E coverage to 320, 375, 390, 768 and 1440px viewport widths with dialog containment, overflow and responsive grid assertions. Added an explicit undoable word-cue repair that clamps only invalid unlocked cues inside valid scene bounds, preserves valid cues, lowers repaired confidence, and never guesses invalid scene timing; authored an E2E repair/undo scenario. Added a three-scene Moonbot explainer project and original CC0 transparent PNG with content-addressed manifest, reproducible generators, provenance, schema/hash tests, and an E2E asset-import/sample-open scenario. Added keyboard-only timeline start/end trimming in one-frame increments, with a visible shortcut hint, existing minimum-duration guards, undo support, and an authored E2E scenario. Mobile storyboard/list row actions now have 44×44px targets and wrap; an E2E target-size assertion is authored. The latest slice also completed the inspector tab keyboard pattern; added mobile marketing disclosure navigation with Escape, outside close and focus return; added a route recovery boundary with saved/unsaved messaging; added user-controlled pause and visibility/offscreen suspension for marketing animation; clarified available cartoon features versus planned rigging/lip-sync/AI; corrected privacy FAQ disclosure; added a browser-local backup reminder with a direct export path; added a deletion toast whose Undo action only runs while the exact delete command remains at the top of history; added live export capability preflight with an in-context explanation and safe alternatives; added an artwork-first no-audio storyboard entry point from the empty editor; added explicit confirmation and asset/session effects for permanent saved-project deletion; replaced primary editor rail glyphs with accessible inline SVGs; added reduced-motion-aware demo controls; exposed direct CC0 artwork/sample-project downloads and an embedded sample frame rendered via shared buildScene/renderFrame on the landing page, with explicit import-order guidance; documented the operational storyboard workflow and limits in the Guide; and clarified first-use TTS model downloads/progress without implying script or media upload. `npm run verify` passed (17 test files / 242 tests, lint, web/worker typecheck and production build); `npx playwright test --list` found 32 tests. Browser E2E was not run because Chromium is unavailable; a bundled-browser attempt fails on missing `libnspr4.so`. Build still reports the known large-chunk warning. Browser checks for thumbnails, persistence, editor flows, keyboard/touch/focus behavior, route recovery and marketing interactions remain outstanding.

**Implementation continuation (2026-12-05):** Added a format-v5 project-local reusable whole-image character/prop preset slice without changing the shared renderer. A scene sprite can be saved as a named preset with its asset reference, default normalized position/width and simple motion; names are editable, and saving the same asset again updates its defaults instead of duplicating the preset. A preset can be placed into any scene in the project and removed from the registry. Presets are undoable project data, capped at 64; per-scene placement remains capped at 32. Their image IDs participate in project image hydration/export/garbage-collection manifests, and the Moonbot example is now current-format. v4→v5 migration adds an empty registry to preserve old projects. This is not a cross-project global library, cross-project preset packaging, action clips, rigging, or dialogue voice mapping. Added migration/project-file/asset-manifest regression coverage and extended the authored sprite-persistence E2E flow to save, rename, reuse and assert a preset through IndexedDB. Latest `npm run verify` passed lint, both typechecks, 243 unit tests across 17 files, and production build; `npx playwright test --list` discovers 32 tests and `git diff --check` passes. Chromium E2E remains unavailable due to missing `libnspr4.so`; browser interaction and screen-reader/device verification remain outstanding. Production build continues to emit the known large-chunk warning.

**Implementation continuation 2 (2026-12-05):** Added an opt-in preview-only staging guide overlay with thirds, center lines and a ground baseline. It uses the shared renderer’s editor render options but defaults off; export and crop renders do not request it. Added responsive editor toggles and geometry unit coverage plus authored mobile E2E assertions that it toggles independently from safe-area guides. This does not add character-specific facing markers, staging presets, or real-device contrast/layout verification. Latest `npm run verify` passed with 244 tests across 17 files; Playwright discovers 33 tests. Browser E2E remains blocked by the missing `libnspr4.so` runtime dependency.

**Implementation continuation 3 (2026-12-05):** Expanded Phase 4 preset authoring so images can be saved directly from the local library, presets can carry optional user-entered provenance/license notes, and deletion confirmation reports retained scene placements. Preset deletion affects only the registry entry; existing scene placements remain intact. Cross-project packaging, filtering and thumbnails remain open. Authored browser assertions cover the save/rename/provenance/reuse/removal confirmation flow; browser execution remains blocked by missing `libnspr4.so`.

**Implementation continuation 4 (2026-12-05):** Added whole-image idle-bob, walk-in-place and single-jump actions to the sprite inspector and reusable presets. Their motion is a pure function of normalized scene progress; project format v6 and spec v3 carry the optional action, and v1/v2 specs remain readable while actions are restricted to v3. Added transform and project/spec round-trip coverage and expanded the authored preset browser flow for direct library creation, rename, provenance, reuse, jump selection, and removal confirmation with retained placements. `npm run verify` passes (245 tests / 17 files); Playwright discovers 33 tests; `git diff --check` passes. E2E execution remains blocked by missing `libnspr4.so`. This delivers only whole-image motion—not named clips, limb articulation, lip sync, or rigging.

**Implementation continuation 5 (2026-12-05):** Added a deterministic PCM layer mixer on the absolute composition clock, including sample-rate conversion, channel mapping, source in/out, gain, linear fades, looping, final clipping protection and a configurable output-memory ceiling. Existing music-plus-voiceover mixing now uses this utility, so it is exercised by the production path rather than being a disconnected helper. Added tests for overlapping layers, timing, fades, trim, loop and allocation limits. Track/cue project data, editor controls and imported dialogue/music/SFX integration remain unimplemented. `npm run verify` passes (247 tests across 17 files); 33 Playwright tests are discoverable; Chromium runtime remains blocked by missing `libnspr4.so`.

**Implementation continuation 6 (2026-12-05):** Added a bounded project audio-cue data model (dialogue/music/ambience/SFX role, local asset reference, composition start/duration, source trim, gain, fades, looping and enabled state), v6→v7 additive migration, and export-manifest asset tracking. The Moonbot fixture is current format and project-file round-trip/migration coverage passes.

**Implementation continuation 7 (2026-12-05):** Added local audio-cue import, project-asset persistence, a design-panel cue editor (role, timeline position/duration, source trims, gain, fades, loop, enable and remove), undoable store commands, local preview scheduling, and export mixing through the deterministic PCM mixer. Cue durations now bound loops and extend the composition timeline/export range. Cached decoded cue PCM avoids re-decoding for control edits; missing/unsupported assets remain in project data and export warns rather than silently deleting them. `npm run verify` passes 248 tests across 17 files (lint, web/worker typechecks, tests and production build); `git diff --check` passes. The production build still reports its known large-chunk warning. Browser E2E remains unavailable due to missing `libnspr4.so`.

**Implementation continuation 8 (2026-12-05):** Added compact normalized cue peak envelopes to the project file and waveform thumbnails to the timeline. Independent audio cue lanes support pointer-drag repositioning, edge trims, keyboard movement and Alt/Alt+Shift frame-based trim commands; edits share undoable cue store actions. Roles are labeled and muted cues are visually distinct. Added store regression coverage for add/edit/remove and undo/redo, plus an authored browser test for import and keyboard timeline editing. `npm run verify` passes 249 unit tests across 17 files; Playwright discovers 34 tests. Full browser runtime remains blocked by missing `libnspr4.so`.

**Implementation continuation 9 (2026-12-05):** Added project format v8 role-routed audio buses with an additive v7→v8 migration and current-format Moonbot fixture. Dialogue, music, ambience and SFX roles each have undoable bus gain, mute and solo controls; cue routing applies consistently to preview and offline export, and the legacy music/voice tracks share the music/dialogue buses. A soloed bus isolates that role; mute still wins for the muted bus. Added pure bus-routing/gain tests and an authored E2E assertion for solo isolation. Latest `npm run verify` passes 250 tests across 17 files; Playwright discovers 34 tests. Browser acceptance and per-cue routing refinements remain open.

**Implementation continuation 10 (2026-12-05):** Added dialogue-triggered ducking to offline mixing and live Web Audio preview. Dialogue-role cues and generated voiceover lower music/ambience using persisted attenuation, attack and release controls in the music-bus panel; Web Audio gain automation is recalculated on seek, pause/resume, rate changes and cue/bus edits. Project format v9 adds the v8→v9 migration. Added numerical envelope tests for onset, sustain and release plus an authored browser assertion for the ducking controls. Latest `npm run verify` passes 251 tests across 17 files; Playwright discovers 34 tests. Browser runtime and audible acceptance remain blocked by missing `libnspr4.so`.

**Implementation continuation 11 (2026-12-05):** Factored live-preview envelope evaluation and release-tail interval merging into deterministic helpers used by Web Audio scheduling. Added numerical tests for absolute-time seek points through attack/sustain/release, merging dialogue intervals across release tails, and disabled ducking. `npm run verify` passes 253 tests across 17 files, lint, web/worker typechecks and production build; Playwright discovers 34 tests. Browser listening acceptance remains outstanding.

**Implementation continuation 12 (2026-12-05):** Serialized project persistence requests in invocation order so asynchronous asset checks cannot let an older snapshot overwrite a newer edit. The queue recovers after failed writes; save completion only clears dirty state when the saved snapshot is still current. Added FIFO/failure-recovery tests. `npm run verify` passes 254 tests across 17 files, lint, web/worker typechecks and production build; the existing large-chunk warning remains.

**Implementation continuation 13 (2026-12-05):** Wired project tab-presence coordination into the editor and surfaced a persistent warning whenever the same project is open elsewhere, since independent browser tabs still use last-writer-wins storage. Repaired deterministic primary election, newcomer discovery/reply, crash pruning, close notifications and localStorage fallback; messages contain only opaque IDs/timestamps, never project content. Added cross-tab presence/election/close and project-isolation tests. `npm run verify` passes 256 tests across 18 files; Playwright lists 34 tests. Browser E2E runtime remains blocked by missing `libnspr4.so`.

**Implementation continuation 14 (2026-12-05):** Addressed browser-CI issues with project-scoped composer/code draft retention, an explicit export-panel render action, persistent sample artwork fallback, accessible route-error semantics, and mobile/test navigation fixes. Updated the sprite-persistence E2E to reopen into the script panel, select the intended scene, and service native preset confirmations immediately; the CI reporter now includes recent Playwright step titles for actionable timeout triage. Local `npm run verify` passes (lint, web/worker typechecks, 256 unit tests, production build), and Playwright discovers 34 tests. GitHub Actions verify E2E and production speech-export release-check both pass on `27d836d`; local Chromium remains unavailable due to missing `libnspr4.so`. The production build still reports its known large-chunk warning.

**Implementation continuation 15 (2026-12-05):** Updated checkout, Node setup, and artifact-upload workflows to their v5 releases, removing the Node 20 deprecation warning. Local `npm run verify` passes with 256 tests, and the updated workflows pass on `385dec5`: 34 browser E2E tests, production speech-export release-check, Vercel preview, and CodeRabbit. The PR remains open and unmerged. Remaining acceptance work is physical-device/non-Chromium review and human listening; the bundle-size warning remains.

**Implementation continuation 16 (2026-12-05):** Extended the portrait MP4 browser flow to import the CC0 Moonbot sprite, export video, decode the downloaded MP4 in Chromium, and assert expected warm sprite pixels in the frame at 0.5 seconds. Local `npm run verify` passes with 256 tests; Playwright discovers 34 tests. The new decoded-output E2E, full browser verify workflow, production speech-export release-check, Vercel preview, and CodeRabbit all pass on `d4a49d1`. Physical-device review and human listening remain separate acceptance tasks.

## 0. Repository baseline and technical decisions

### 0.1 Verified baseline

- Web app: React 18, TypeScript, Vite.
- State: Zustand; project persistence and media assets use IndexedDB.
- Runtime validation: Zod project schema, migration table, separate `vidlyrics.spec` schema/compiler.
- Renderer: Canvas 2D; `computeFrameState` and `renderFrame` are deterministic and shared by preview and WebCodecs export.
- Audio: browser decoding/analysis, Piper voice generation in a worker, narration mix, WebCodecs export/muxing.
- Existing visual vocabulary: typed caption/title/stat/bullets/quote/code/chart layouts, transitions, image backgrounds, theme and aspect-ratio presets.
- Project format is v11 with explicit v3→v4 sprite, v4→v5 character-preset, v5→v6 whole-image action, v6→v7 audio-cue, v7→v8 audio-bus, v8→v9 ducking, v9→v10 visual-effect-stack and v10→v11 three-tier-interface-mode migration steps; video-as-code spec is v5 and v1–v4 inputs remain accepted. Projects are safety-validated and unknown project keys are stripped. Android refuses bundles whose cut carries a non-empty effect stack.
- Whole-image sprite placements now provide a first independent character/prop layer. Reusable character definitions, action clips, rigging and independent scene-level object tracks remain future work.

### 0.2 Stack selection (add dependencies only when an acceptance test requires them)

| Concern | Initial choice | Decision rule for later change |
|---|---|---|
| App/UI | Keep React + TypeScript + Vite | No rewrite; retain current route/editor architecture. |
| Project state/history | Keep Zustand and existing command/undo patterns | Add cartoon mutations as undoable commands; never mutate project state out of band. |
| Validation | Keep Zod schemas and explicit migrations | Strict bounds, safe defaults, schema round-trip tests required. |
| 2D drawing | Extend existing Canvas 2D scene renderer | Benchmark before adopting PixiJS; use Pixi only if a measured sprite/load bottleneck justifies a second engine or controlled migration. |
| Animation | Pure deterministic keyframe interpolation/easing in renderer | Do not make GSAP the render clock; export cannot depend on wall-clock or RAF. GSAP may be used for UI-only interactions, not frame truth. |
| Assets | Existing local image import, hash IDs, IndexedDB | Add explicit asset roles/metadata and relink/cleanup handling; payloads remain outside project JSON. |
| Audio | Existing Web Audio, WAV/Piper, WebCodecs path | Add cue/track model and mixer functions; no real-time capture export. |
| Character format | VidLyrics-owned, versioned 2D rig JSON + SVG/PNG layers | Avoid vendor lock-in. Evaluate Spine/Live2D only after reviewing runtime/license/commercial constraints. |
| Optional 3D | No framework in initial phases | Reconsider Three.js/WebGL only after 2D usage validates demand and a render parity prototype passes. |
| AI | Provider-neutral interfaces, deferred | Never expose provider secrets in browser bundles; local model downloads must be optional, disclosed, lazy, and cancellable. |

### 0.3 Working definitions

- **Sprite:** one imported raster/SVG image placed and animated as a whole.
- **Character:** reusable named asset definition, with default origin/size and optional layered body parts/expressions.
- **Rig:** hierarchy of parts and pivots with deterministic transforms; not required for first sprite release.
- **Cue:** time-bounded dialogue, animation, expression, prop, music, or sound event in the composition clock.
- **Scene:** authored story segment with a background, its own cast/props, and cues. Preserve compatibility with current line-based project storage during early migration; move to a first-class scene graph only when needed.

---

## 1. Product scope and release gates

### Release A — Storyboard Cartoon MVP

A user can import a background and transparent character PNG/SVG, place reusable sprites in timed scenes, choose a small set of deterministic motions, add local narration/dialogue and export a short MP4. JSON remains available for precision; a simple visual UI must cover the normal workflow.

**Explicit non-goals:** AI artwork generation, automatic full-story generation, phoneme-accurate lip-sync, frame-by-frame drawing, collaboration/cloud project storage, 3D scenes, complex skeletal authoring.

### Release B — Character dialogue and audio production

Reusable character registry; speaker-to-voice mapping; dialogue cue editor; separate music/SFX cues with gain, trim, fades and ducking; dialogue timing validation; caption/subtitle options.

### Release C — Rigged 2D and expressive acting

Layered character packages, parent/pivot hierarchy, keyframes, expressions, reusable action clips, approximate viseme lip-sync, character consistency tests and authored rig editor.

### Release D — AI-assisted authoring (optional integrations)

Script-to-storyboard suggestions; promptable background/asset generation through opt-in adapters; consent and asset provenance; local or explicitly remote providers; no AI requirement for opening/rendering a project.

### Release E — Advanced motion / 2.5D (demand-gated)

Camera, depth ordering and parallax first. Prototype 3D only if a supported user segment needs it and devices pass preview/export parity/performance gates.

---

## 2. Phase 0 — Product and compatibility preparation

### Tasks

1. Record baseline lint/typecheck/unit/E2E/build results before changes.
2. Save representative fixtures: v1/v2/v3 project files, lyric-only video spec, multi-speaker narration spec, imported image background project, export test fixture.
3. Identify the app's content clock and existing intro/outro/global-offset behavior; document how all new cue times map to it.
4. Decide first cartoon format is additive to `vidlyrics.spec`; do not introduce an unvalidated `vidlyrics.cartoon` fork until an actual incompatibility requires one.
5. Draft schema compatibility matrix: old projects open unchanged; old specs round-trip without losing fields; new fields are optional in v1 and unknown fields are never executed.
6. Define supported first-release asset types, size/dimension limits, SVG sanitization policy, and offline export behavior.
7. Write a feature flag/route entry point plan so users can reach cartoon workflows without breaking lyric workflows.
8. Create a tiny public-domain/original test asset set with provenance/license records. Do not bundle copyrighted character art.

### Gate

Baseline tests pass, timebase is documented, asset policy is explicit, and no existing feature requires a destructive migration.

---

## 3. Phase 1 — Sprite layer vertical slice (first implementation milestone)

### Data and schema

1. Add a versioned, bounded sprite-placement type: stable ID, asset ID, normalized center position, normalized display size, z-order, opacity, rotation, and optional animation descriptor.
2. Attach placements to a scene/line in the internal project model using optional fields; preserve legacy records that omit them.
3. Extend `projectSchema`, scene visual schema, `videoSpecSchema`, parsing diagnostics and compiler mappings with identical bounds.
4. Define supported animation names as a closed enum (`none`, `fade-in`, `slide-in`, `float`, `bounce`, `walk-cycle` only when actually implemented); reject unsupported values.
5. Add migration only if persisted shape requires it; bump `PROJECT_FORMAT_VERSION` only with a complete migration and fixture.
6. Serialize/deserialize round trip every new field; keep existing spec/project versions readable.

### Asset lifecycle

1. Reuse existing image import path and image hash dedupe; label new selection as character/prop image rather than background.
2. Validate MIME/signature, size and decoded dimensions; account for SVG active content and either sanitize/convert or disallow SVG initially.
3. Store image payload in IndexedDB; keep only IDs/metadata in project JSON.
4. Collect sprite asset IDs for project hydration, export preparation and project-file manifest.
5. Release ImageBitmap resources on project switch and handle missing/relinked images without crashing preview/export.
6. Bound image memory and sprite count; surface actionable errors for missing/corrupt assets.

### Deterministic renderer

1. Add immutable sprite placements to the resolved scene/frame-state model.
2. Compute position, scale, rotation, opacity and animation from `(scene, compositionTime)` only.
3. Draw sprites in stable z-order with safe Canvas save/restore; use contain-fit and preserve alpha.
4. Define behavior for images outside canvas, zero dimensions, overlaps, invalid IDs and absent assets.
5. Keep background, typography and sprite draw order explicit and covered by tests.
6. Preview and WebCodecs export call the same renderer; use exact frame timestamps and no wall-clock/random input.
7. Add render tests at time 0, mid-transition, end, overlapping sprites and each motion.

### Authoring UI

1. Add a storyboard/cartoons entry point that does not replace the current editor.
2. Provide “add character image” with file picker, import progress, validation errors and asset reuse.
3. Provide selected scene placement controls: horizontal/vertical position, size, layer order, opacity, rotation, enter motion, duration.
4. Make all controls keyboard-operable and undoable; expose values accessibly, not through drag-only controls.
5. Show missing assets and an image relink action.
6. Add one authored sample storyboard and a no-art fallback template.
   - [x] Add the original three-scene Moonbot sample project plus a reusable 128×160 transparent PNG; CC0 provenance and a stdlib-based artwork generator are included under `examples/assets/`.
   - [x] Add an asset-manifest validation test and an E2E scenario that imports the PNG before opening the sample project; verified in the passing CI browser suite on `385dec5`.
   - [x] Add a landing-page Moonbot sample still rendered from the downloaded sample project and asset through shared `buildScene`/`renderFrame`; dynamically load rendering code and cap preview backing resolution. Author E2E assertions for the rendered canvas and paired downloads.
   - [x] Verify licensed sample sprite hydration and project reopen in CI browser E2E on `385dec5`.
   - [ ] Verify the licensed sample’s sprite placement in a decoded MP4 export.

### Gate

A user can import a transparent PNG, add two sprite placements to different scenes, scrub preview, save/reopen and export an MP4 whose decoded frames match preview in placement/timing. Existing lyric, spec and export regression suites remain green.

---

## 4. Phase 2 — Scene/storyboard authoring

1. Define scene identity separately from the old semantic “line” where necessary; avoid a large migration until Phase 1 demonstrates need.
2. Add scene list with create, duplicate, delete, reorder, duration, background and transition.
   - [x] Add a direct Add scene action that creates an undoable, timed title-card scene.
   - [x] Add an artwork-first onboarding action from the empty editor that creates an editable title storyboard without requiring audio; author a mobile E2E for preview/timeline/project export visibility.
   - [x] Add a Guide workflow for storyboard creation, scene artwork reuse, actual whole-image limits, sample import order and keyboard trim shortcuts; author documentation E2E coverage.
   - [x] Add accessible move-earlier/move-later actions to scene rows.
   - [x] Add direct duplicate/delete actions to storyboard cards; duplication selects the copy and extends the export range when necessary.
   - [x] Author a per-scene background override in the visual editor: inherit project background, gradient, horizon, mesh, solid, visualizer, or imported image, with scene-specific motion/scrim settings.
   - [x] Reflow timed lines deterministically on reorder while preserving duration, gaps, and valid word offsets; keep mutations undoable.
   - [ ] Complete E2E verification of reorder persistence and undo (authored, but browser runtime is unavailable in this sandbox).
3. Add storyboard overview, scene selection and timeline navigation; all times use integer microseconds internally.
   - [x] Add List/Storyboard views with scene cards, timings, layout/background labels, sprite counts, selection, and reorder controls.
   - [x] Add lazy, accessible midpoint thumbnails rendered by the shared `renderFrame` path; thumbnail assets resolve from the local image cache.
   - [x] Add direct storyboard controls for scene duration and transition; duration updates preserve valid word cues and use undoable store commands.
   - [x] Keep storyboard/list action hit areas at 44×44px on mobile; wrap control groups to avoid collapsing text columns. Author a touch-target assertion.
   - [x] Verify storyboard thumbnails, duration/transition edits, persistence/undo, and 44px touch targets through the CI browser suite on `385dec5`; the suite includes responsive crop-preview cases at 320–1440px.
   - [ ] Check these workflows on physical devices and non-Chromium browser engines.
4. Define scene-boundary rules: no accidental gaps/overlaps; explicit overlap allowed only for transitions; clamp cues to composition bounds.
   - [x] Add a deterministic, non-mutating boundary analyzer for script/spec scenes; sort by start time and stable ID, report pauses of at least 500ms without treating silence as an error, classify overlaps by the incoming scene's explicit transition, and flag invalid scene durations or authored word cues outside scene bounds.
   - [x] Surface the analysis in storyboard mode with scene navigation, a deliberate undoable “Mark fade” action for untransitioned overlap, and clear messaging that pauses/timings are not silently rewritten.
   - [x] Keep the initial informational threshold at 500ms: the 13-scene generated-story example uses 300ms default pacing without false pause flags, while imported SRT fixtures at 499ms and 500ms straddle the warning boundary as intended. This is representative fixture coverage, not user research; revisit if real projects show false positives/negatives.
   - [x] Execute CI browser coverage for boundary warnings/navigation, explicit fade marking/undo, and invalid-word-cue repair/undo; the full E2E suite passed on `385dec5`.
   - [ ] Manually review keyboard focus, screen-reader announcements, and narrow-width boundary-review legibility on physical devices and additional browser engines.
   - [x] Define an explicit repair contract: repair only word cues on scenes with valid ranges; leave valid cues byte-for-byte unchanged; clamp invalid unlocked cues to a positive interval inside the scene; mark repaired timings as low-confidence estimates; respect scene/word locks; never guess invalid scene start/end values.
   - [x] Add an undoable “Clamp cues” action in the storyboard boundary review; locked cues remain flagged, and invalid scene ranges continue to require deliberate manual timing edits.
   - [x] Verify boundary-review warning/repair/undo behavior in CI Chromium on `385dec5`.
   - [ ] Verify boundary-review focus behavior and narrow-width accessibility on physical devices and non-Chromium browsers.
   - [x] Add deterministic boundary-value tests for exact adjacency, just-below/at-threshold pauses, word cues touching scene bounds, zero-duration scenes, and non-finite scene/cue timestamps.
   - [x] Verify a duration edit can create a reported overlap without invalidating interpolated word cues; verify export-range extension, global-offset independence, explicit-transition classification, and undo restoration.
   - [x] Refuse scene reorder when any scene has non-finite, negative-start, or non-positive-duration bounds; disable reorder controls and explain the timing prerequisite instead of silently normalizing malformed data.
   - [x] Verify transition/background timing survives reordering: test the previous background before transition, deterministic halfway transition progress, settled background, and shared `computeFrameState` output for reordered fade/wipe scenes.
   - [ ] Review remaining line/word cue precision and rendering behavior using representative generated-story and lyric/song projects; browser pixel/runtime checks remain outstanding.
5. Add scene templates:
   - [x] Add starter presets for title/intro, establishing shot, dialogue beat, character close-up, cutaway, and outro, with starter text, layout, background/transition and duration.
   - [ ] Add richer two-person dialogue and role-specific templates after independent dialogue tracks are available.
6. Add safe zones and crop preview for 16:9, 9:16, square and 4:5.
   - [x] Add a read-only four-format preview using the shared renderer and each format’s safe-area geometry; it previews the current frame without changing project/export settings.
   - [x] Author responsive Playwright assertions for the crop dialog at 320, 375, 390, 768 and 1440px widths, checking viewport containment, horizontal overflow and expected two-/four-column grid layouts.
   - [x] Verify crop-dialog containment, overflow, and responsive grid layout at 320–1440px in CI Chromium (passing on `385dec5`).
   - [ ] Manually review legibility and confirm no project/export mutation for image-backed or animated scenes on physical devices and non-Chromium browsers.
7. Add commands/history for each operation, keyboard shortcuts, autosave and crash-recovery tests.
   - [x] Add visible, keyboard-only start/end trimming on focused timeline scenes using one-frame increments, 50ms minimum-duration guards, and the existing undoable timing commands.
   - [x] Verify frame-accurate keyboard trimming and undo/redo history ordering in the passing CI browser suite on `385dec5`.
   - [ ] Verify keyboard trimming with screen readers, browser zoom, small viewports and long-duration scenes.
8. Verify import/export of project JSON preserves scene order and IDs.
   - [x] Round-trip an actually reordered storyboard through the project-file JSON envelope; verify stable scene IDs, sorted timeline order, authored gaps/durations, backgrounds, and transitions.
   - [x] Verify in CI browser E2E that an exported reordered storyboard can be reimported with exact scene IDs/order/timings in IndexedDB; passed on `385dec5`.

### Gate

Users can build a multi-scene story without manually editing JSON, undo/reorder scenes, and export all supported aspect ratios without cropped essential content.

---

## 5. Phase 3 — Dialogue, voices, and multi-track sound

### Dialogue model

1. Add validated dialogue cue: cue ID, speaker/character ID, text, start/end or auto timing, language, voice override, emotion enum only when mapped, and optional caption behavior.
2. Reuse existing TTS worker; map character voice settings to already bundled models and expose clear model availability/licensing.
3. Synthesize per speaker or cue in cancellable worker jobs; retain generated audio locally, keyed by content/source signature.
4. Make regeneration invalidation precise: text, speaker, voice, speed, timing mode or relevant model version changes invalidate affected clips.
5. Keep existing A/B voice settings working; migrate them through a compatibility adapter rather than deleting them.
6. Provide dialogue preview, cue waveform/clip duration, trim/offset, silence and pronunciation guidance.

### Mixer

1. Introduce an audio cue/track model with source asset, start time, source in/out, gain, fade-in/out and looping policy.
   - [x] Add a bounded project-level audio-cue schema (role, source asset, composition start/duration, source in/out, gain, fades, loop and enable state), v6→v7 migration and asset-manifest references.
   - [x] Add a deterministic PCM-layer mixer utility on the absolute composition clock with sample-rate/channel mapping, source trims, gain, linear fades, looping, a final clip limiter and output-memory ceiling; adapt existing music-plus-voiceover export mixing to use it.
   - [x] Import/hydrate cue assets and connect them to real-time preview playback and offline export.
   - [x] Add a first cue editor for trim, role, gain, fades, loop, enable/mute, remove and undo.
   - [x] Add draggable timeline cue clips with pointer trims and keyboard move/trim commands.
   - [x] Persist compact normalized cue peak envelopes and draw timeline waveform thumbnails.
   - [x] Add role-routed dialogue/music/ambience/SFX buses with gain, mute, solo and undoable controls across preview and export.
   - [ ] Validate playback/export behavior in a supported browser; continue bus ergonomics and per-cue routing refinements.
2. Support dialogue, narration, music, ambience and SFX track roles without assuming one file per role.
3. Mix deterministically offline at a chosen sample rate; document clipping/limiting policy and channel layout.
4. Duck music under dialogue with attack/release and user override; test crossfades and overlapping cues.
   - [x] Add deterministic offline ducking and live preview of role-routed music/ambience from dialogue activity, with persisted depth/attack/release settings and numerical coverage.
   - [ ] Validate overlap, seek, pause/rate changes, fades and audible results in a supported browser.
5. Bound PCM allocation, provide short-range export/recovery, and avoid loading entire unbounded projects into memory.
6. Use existing muxer; verify AAC priming, audio/video duration equality, sample offsets, browser fallbacks and WAV fallback behavior.
7. Provide mute/solo/gain and cue edit UI; maintain accessible controls.

### Gate

Two distinct characters speak with distinct bundled voices; music/SFX mix and export locally, reopen correctly, and pass automated decoded-audio synchronization tests.

---

## 6. Phase 4 — Character library and simple actions

1. Define reusable character records separate from scene placement: stable ID, display name, asset references, default anchor/scale, default expression, voice ID and licensing/provenance note.
   - [x] Stable project-local ID, display name, image asset/name, normalized default x/y/width, and default whole-image motion.
   - [x] Optional provenance field is schema-validated and treated as plain data (no UI field yet).
   - [x] Bounded schema validation (64 presets/project; normalized bounds; safe string lengths) and v4→v5 additive migration.
   - [ ] Expression state and per-character voice ID/settings once the corresponding workflow/audio cue model lands.
2. Build local character library with create/import/duplicate/rename/delete and in-use asset protections.
   - [x] Save a selected scene sprite as a project preset; place it into any scene; remove a registry entry.
   - [x] Include preset assets in image hydration/export manifests and asset liveness/garbage-collection references.
   - [x] Inline rename with bounded length and blank-name rejection; saving the same asset again updates its defaults rather than creating duplicates.
   - [x] Create directly from an image in the local asset library with a clearly disclosed default placement.
   - [x] Capture an optional plain-text provenance/license reminder on each character preset.
   - [x] Confirm registry deletion, report how many scene placements remain, and preserve those scene instances when removing only the registry entry.
   - [ ] Cross-project import/export; search/filter; thumbnails.
   - [ ] Prove undo/redo, save/reload, malformed-file recovery and missing-asset behavior in the browser.
3. Support a whole-image character with configurable anchor and a small built-in action set.
   - [x] Reuse current placement controls and deterministic whole-image motion on preset instances.
   - [x] Add idle, walk and jump whole-image actions; presets retain the default action and scene placements can override it.
   - [ ] Named reusable action clips, per-scene action start/end timing, and cross-scene consistency tests.
4. Define each action as a pure function of normalized progress, with documented start/end pose and repeat behavior.
   - [x] Evaluate idle/walk loops and a single jump arc from normalized scene progress; no wall-clock animation state.
   - [ ] Add authored start/end poses, configurable repeat behavior and action blend/precedence rules.
5. For raster animation, allow authored pose sequences/sprite sheets; avoid promising a full skeleton editor.
6. Add reactions and expression states that are explicit cues; define precedence when action/expression overlap.
7. Add staging guides: ground line, center, thirds, facing direction, safe areas.
   - [x] Add an editor-only toggle that overlays composition thirds, center lines and a ground baseline through the shared renderer; it is a render option defaulting off and is not persisted or included in exports.
   - [ ] Add per-character facing direction/markers and validate the guide contrast/legibility on real devices.
8. Include license/provenance metadata, export/package behavior, missing asset handling and library cleanup.
9. Benchmark representative mobile hardware, sprite count, image size, preview FPS and export duration.

### Gate

A reused character stays visually consistent across scenes and supports selected idle/walk/wave/jump actions without frame-dependent preview/export differences.

---

## 7. Phase 5 — Rigged layered characters and lip sync

1. Specify a VidLyrics rig JSON format: hierarchy, pivots, transforms, constraints/limits, draw order, named slots, skins and expression/mouth variants.
2. Start with a tiny test rig and rendering prototype; validate Canvas performance and export determinism before editor work.
3. Add parent-child transform math, local/global coordinates, interpolation, easing, keyframes and timeline clamping with unit tests.
4. Add rig import validation: cycles, depth, node counts, bounds, unsafe paths, malformed geometry and file-size ceilings.
5. Add rig preview/editor only after runtime format stabilizes; support undoable pivot and keyframe edits.
6. Define mouth shapes/visemes and mapping; begin with speech activity/envelope or text-derived approximate mouth states.
7. Investigate phoneme timing availability from TTS and whether it is exposed by selected Piper runtime; do not assume it is.
8. Add phoneme-to-viseme mapping as an optional refinement, with fallback to simple mouth flap when timestamps unavailable.
9. Add actor-specific expression overrides, blinking and idle motion only as deterministic seeded/time functions (no runtime random).
10. Compare with third-party runtimes (Spine, Live2D) only after a license audit, size/performance review and portability assessment.

### Gate

A rigged character project round-trips, renders in a worker/device supported path, and exports identical poses at exact test timestamps; unsupported rigs fail safely with diagnostics.

---

## 8. Phase 6 — Authoring polish, performance and portability

1. Add drag handles only as a convenience; retain precise numeric controls and keyboard access.
2. Add scene thumbnails with bounded render caches and invalidation by project/asset hash.
3. Add autosave, undo/redo, project duplication and explicit import/export/relink documentation.
   - [x] Make scene/line deletion show a contextual Undo action tied to the exact delete command; disable it instead of undoing a newer edit. Verify safe undo semantics in unit tests and author a mobile E2E.
   - [x] Add an explicit confirmation for stored-project deletion, explain effects on the active session and orphaned-only assets, replace an active project with a new blank session after confirmation, and author E2E coverage.
   - [x] Clarify that browser-local saved projects are not durable backups; add a top-bar backup disclosure that links directly to project export and author an E2E path test.
   - [ ] Verify backup reminder placement/readability on mobile and validate storage-risk wording against supported browser persistence behavior.
4. Add image downsampling/proxy generation for huge assets; preserve original source for packaging as appropriate.
5. Use lazy loading, worker offloading for expensive decoding/mixing, and cancellation/progress states.
6. Define memory budgets per export preset; probe capabilities and reduce output size gracefully rather than crashing.
7. Test Chrome, Firefox and Safari support realistically; feature-detect WebCodecs and retain honest fallback paths.
8. Verify PWA offline behavior: app shell vs un-downloaded TTS models vs user asset storage; do not claim full offline unless each dependency is cached.
9. Add accessibility pass: keyboard traversal, screen-reader names, contrast, reduced motion, focus handling and 320px viewport.
   - [x] Complete inspector tab semantics with roving focus, associated tabpanel, arrow navigation and Home/End keys; add authored keyboard E2E.
   - [x] Replace editor tool-rail glyphs with shared-style inline SVGs while preserving descriptive accessible names; remaining timeline/transport/action glyphs stay on the polish list.
   - [x] Probe live WebCodecs/codec support in the editor; explain unavailable MP4 export and provide supported alternatives before the primary export action; author a browser-dependent E2E assertion.
   - [x] Add a mobile marketing disclosure menu with expanded state, Escape/focus return, outside close and authored E2E.
   - [x] Disclose first-use TTS model download and cancellable progress at the editor control; clarify that script/media are not uploaded in the empty-state and Guide.
   - [x] Add a route render/lazy-load error boundary with reload/retry (to reset rejected lazy imports), keyboard focus transfer and honest saved-versus-unsaved recovery messaging; do not transmit error/project data.
   - [x] Author a failure-injected E2E that blocks the lazy editor chunk and checks the fallback can navigate home; runtime execution remains blocked.
   - [x] Add a user-controlled marketing animation pause toggle and suspend waveform and timed lyric animation off-screen/backgrounded; reduced-motion remains static and disables the misleading play control. E2E coverage checks reduced-motion semantics and off-screen animation suspension.
   - [ ] Runtime-verify these controls with keyboard, touch, screen reader, reduced motion and route-failure injection; browser runtime is unavailable in this sandbox.
10. Add telemetry only if explicitly privacy-reviewed and opt-in; no project media/content collection.

### Gate

Representative low-memory/mobile systems can author, preview and export a short project with clear recovery paths; all key workflows pass accessibility and browser regression checks.

---

## 9. Phase 7 — Optional AI assistance

1. Keep rendering and project editing functional with all AI features disabled.
2. Define provider-neutral request/result contracts; ensure generated output goes through normal Zod validation and explicit user review.
3. Script assistant: generate outline/scene suggestions only; user edits and approves before project mutation.
4. Asset generation: begin with backgrounds/props; record prompt/provider/model/license/provenance locally where appropriate.
5. Character consistency: prototype reference/seed/turnaround approaches and evaluate with user tests; do not promise persistent identity without proof.
6. Local inference: optional model pack, size disclosure, storage management, cache invalidation, cancellation, device capability check and deletion UI.
7. Remote inference: explicit opt-in, clear data sent, provider terms, no secrets in the client bundle; implement secure server mediation only if product accepts that architecture/privacy change.
8. Abuse/safety controls and generated-content/license guidance before public release.

### Gate

AI is additive and reversible; users can inspect/edit outputs; the project remains portable and renderable without the original provider.

---

## 10. Phase 8 — Demand-gated 2.5D / 3D exploration

1. Interview/test with active 2D users; define the unmet use case before choosing Three.js or another framework.
2. Make a 30-second technical prototype with camera, depth ordering and one character.
3. Verify deterministic timestamp seeking, preview/export parity, GPU fallback and memory budget.
4. Decide whether it belongs in the same scene model or a separately versioned composition mode.
5. Review WebGL context loss, browser compatibility, worker export/offscreen support and device classes.
6. Only proceed if user demand and support burden justify the engineering cost; do not make 3D a prerequisite for 2D.

---

## 11. Cross-cutting engineering checklist (required for every phase)

### Data safety and compatibility

- [ ] Schemas are strict, bounded and tested against malicious/malformed files.
- [ ] Existing project and spec fixtures still load; no unknown code execution.
- [ ] Every format change has a migration and a downgrade/forward-version policy.
- [ ] Asset payloads are local and not embedded accidentally into large JSON.
- [ ] Exported project includes a complete asset manifest and relink path.

### Deterministic rendering

- [ ] All animation is a pure function of scene data and composition time.
- [ ] Same input/time produces pixel-stable output where browser rasterization allows.
- [ ] No Date.now, Math.random, RAF elapsed delta, DOM layout or mutable UI state affects exported frame results.
- [ ] Preview and exporter invoke the same `renderFrame` path.
- [ ] Layer ordering, clipping, alpha, transforms and missing asset behavior are specified.
- [ ] Frame-boundary tests cover first, transition, midpoint, last and out-of-range timestamps.

### Audio/export

- [ ] Audio timing uses sample/frame clocks and explicit offsets, not playback wall clock.
- [ ] Dialogue, music and SFX gain/fades/clipping policy are tested.
- [ ] AAC priming, codec fallback, mux duration and WAV fallback are tested with decoded output.
- [ ] Export cancel/error cleanup releases encoders, bitmaps, audio buffers and object URLs.
- [ ] Very long projects are range-exportable and allocation-limited.

### UX, QA and release

- [ ] Mutations are undoable; reload persistence and crash recovery work.
- [ ] Keyboard-only workflows and reduced-motion behavior exist.
- [ ] Real device/browser export tested; tests do not overstate unsupported browser capabilities.
- [ ] Example assets have licenses/provenance and are not copyrighted franchises.
- [ ] `npm run lint`, `npm run typecheck`, `npm test`, `npm run build:app-only`, E2E and applicable speech/export release tests pass.
- [ ] The deployed experience is checked against the repo version; no claim that a production site changed until deployed.

---

## 12. Delivery sequence and definition of done

Implement one vertical slice at a time in this order:

1. Phase 0 baseline and compatibility fixtures.
2. Phase 1 sprite import → data → render → preview → save/reopen → export (first user-visible cartoon capability).
3. Phase 2 storyboard visual authoring.
4. Phase 3 dialogue and independent audio cues.
5. Phase 4 reusable characters and action clips.
6. Phase 5 rigging and approximate lip-sync.
7. Phase 6 production polish/performance/accessibility.
8. Phase 7 optional AI; Phase 8 only after demand validation.

For each vertical slice: write tests first for schema/transform/render behavior; implement the smallest end-to-end capability; run focused tests; run full verification; inspect generated preview/export; update examples and documentation; report exact supported behavior and known limitations. A phase is not “done” because its UI exists—the full user journey, persisted data, export result, compatibility and recovery paths must pass its gate.
