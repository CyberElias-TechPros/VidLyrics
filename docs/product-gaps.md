# VidLyrics — product gap analysis

**Question:** what is missing, in any area, for VidLyrics to completely work and give every class of user what they need?

This document inventories the gaps found by auditing the codebase, the existing audits (`ui-ux-audit.md`, `creative-engine-audit.md`) and the approved redesign spec. Each gap is marked:

- ✅ **Implemented this branch** — code + tests landed here.
- 🟡 **Recommended next** — required for the product to feel complete; sequenced below.
- ⚪ **Deliberately out of scope** — would change the product's identity or promises; listed so the trade-off is explicit.

---

## 1. Discovery & onboarding (first 5 minutes)

| Gap | Status | Notes |
| --- | --- | --- |
| The app exposed ~15 toolbar decisions before the first edit | ✅ | Header reorganised into Project menu / Add menu / Export; see `redesign-spec.md`. |
| Empty state was a flat button stack, not a decision | ✅ | `StartScreen.tsx`: four starters → one engine. |
| No way to find hidden features (tap-sync, transcription, frame review…) | ✅ | Command palette (`Ctrl/⌘ K`), ~38 ranked commands. |
| No guided first project (checklist: import → lyrics → timing → export) | ✅ | Beginner mode now opens a floating 4-step tour (add content → lyrics → timing → export) — non-modal, Skip/Finish both persist via `project.ui.tourCompleted`, never on the undo stack. Unit-pinned in `studioUi.test.tsx` + schema round-trip in `project.test.ts`, e2e in `guided-tour.spec.ts`. |
| Sample content discoverability (demo, CC0 Moonbot, templates) | ✅ | Project menu now has a **Try an example** gallery: the song demo plus the Script explainer and Vertical Social Reel Video-as-Code templates (empty-project-only apply, with a notice instead of overwrite when the project has content) — e2e-covered in `studio-discovery.spec.ts`. |
| Onboarding for local-first storage risk ("Saved locally ≠ backed up") | ✅ | Status pill detail, Project menu note, existing backup reminder (e2e-covered). |

## 2. Creation flows (user stories)

| User story | Status | Notes |
| --- | --- | --- |
| "I have a song and lyrics → lyric video" | ✅ complete flow | Import → composer/import/transcription → timing → design → export. |
| "I have a script → narrated video" | ✅ complete flow | Script → scenes → Piper narration → design → export. |
| "I have artwork → storyboard/cartoon" | ✅ current scope | Scene starters, sprites, presets, simple motion. Rigging/lip-sync explicitly out of scope (documented). |
| "I can write JSON → programmatic video" | ✅ complete flow | Spec editor, templates, validation, compile; now also via agent plugin. |
| "I don't know what to type" — starter prompts per path | ✅ | Every starter card now carries an example-input hint (e.g. `[Verse] / [Chorus]` tags, a two-sentence script opener, a JSON scene) rendered as `.ed-start-card-hint` — unit-pinned in `studioUi.test.tsx`. |
| Script pacing preview before building scenes (WPM estimate vs audio length) | ✅ | Split-by/WPM controls plus a live estimate (`estimateScriptPace`): scene count, duration at the chosen WPM, and over/under-run vs the linked track, rendered in the composer. |
| Multi-song / re-edits with a different track (re-link keeps timing today) | ✅ | Re-link by content hash exists; the "replace track and re-match cues" wizard now appears after a *different* track replaces the current one while cues exist — Keep current timing / Redistribute cues (re-estimates unlocked lines over the new duration, confirmed timings kept, undoable) / Re-transcribe new track. Same-hash re-imports and first import stay prompt-free. |

## 3. Timing

| Gap | Status | Notes |
| --- | --- | --- |
| Tap-sync, auto-timing, Whisper, transcript matching, confidence heat | ✅ | Existing core. |
| Word-level review + clamping repairs | ✅ | Existing, audited. |
| Bulk timing tools (shift selection, stretch region, beat-grid snap toggle) | ✅ | Zoom + nudge exist; the timing step now has a Bulk timing block: From/To line range, signed shift (ms), stretch (%), and a beat-grid snap toggle with BPM — one undoable commit each, locked lines refused, neighbour collisions reported instead of silently overlapping (ripple-along is a possible iteration). |
| Show a persistent "pending low-confidence words" counter outside Timing | ✅ | The workflow guide now counts on every step and shows an amber **"N words to review"** chip whenever the count is nonzero and you are not already on Timing (storyboards excluded); clicking it opens the word timing review — e2e-covered in `studio-discovery.spec.ts`. |

## 4. Design

| Gap | Status | Notes |
| --- | --- | --- |
| Themes, typography, karaoke, backgrounds, effects, audio layers, energy map, director presets, style library | ✅ | Existing. |
| Preset sharing (export/import style presets as files) | ✅ | **Share file** downloads the selected preset as a `.json` envelope; **Import preset file** accepts envelopes or bare arrays (zod-validated) and merges with conflict renaming — importing never overwrites an existing style. Core logic in `savedPresets.ts` (7 unit tests) + e2e round-trip in `song-production.spec.ts`. |
| Per-scene effect keyframe editing beyond current tracks | ⚪ → 🟡 | Keyframe tracks exist; a visual curve editor is nice-to-have, not blocking. |

## 5. Preview & export

| Gap | Status | Notes |
| --- | --- | --- |
| Frame review, proof render, aspect crop check, codec preflight | ✅ | Existing + audited. |
| Export as a **delivery centre** (video / audio / subtitles / specs / backup grouped, preflight summary, progress with ETA) | ✅ | Phase 4 shipped: Render / Video settings / Subtitles & lyrics / Project files groupings plus a pure `exportPreflight` checklist; progress + ETA were already present. Render queue below remains separate. |
| Render queue for multiple aspect ratios in one pass | 🟡 | Common short-video need; architecture (shared timeline) supports it. |
| Publish destinations (YouTube/TikTok upload) | ⚪ | Requires accounts, OAuth and API keys — contradicts local-first/no-account promise. Download + captions is the intended hand-off. |

## 6. Projects, durability & collaboration

| Gap | Status | Notes |
| --- | --- | --- |
| Autosave, revision recovery, tab-lock, portable bundles, portable-project Android import | ✅ | Existing, tested. |
| Cloud sync / accounts | ⚪ | Deliberate: local-first is the product promise (privacy page, offline tests). Portable backup is the sync mechanism. |
| Version history UI beyond "previous revision as a copy" | ✅ | Shipped: Projects dialog shows a per-project autosave history (`vidlyrics.revision-log.v1`, best-effort localStorage timeline with scene counts) plus the existing single-slot “Open previous revision as a copy” restore — the log records when edits happened; deep restore stays explicit. |
| Cross-project asset library (shared images/audio across projects) | 🟡 | Asset records are per-project with reference-aware cleanup; a library needs ref-counting design. |
| Undo beyond session (persist history across reload) | ⚪ → 🟡 | History is session-scoped by design; revision copies cover recovery. |

## 7. AI agents & automation (new this branch)

| Gap | Status | Notes |
| --- | --- | --- |
| No way for AI agents (Claude, Codex, Cursor…) to drive VidLyrics | ✅ | `plugins/agent`: MCP server (15 tools) + `vidlyrics-agent` CLI, reusing the studio core; `.mcp.json` for project-scoped Claude Code; `AGENTS.md`/`CLAUDE.md` for repo agents. |
| Agents can't render video (browser-only encoder) | ✅ | `vidlyrics_render` wraps the native FFmpeg runner (`tools/native-render`) — same composition, audio tracks and export presets as in-app export; CLI `render` subcommand included. Mutation tools (`vidlyrics_apply_spec`, `vidlyrics_set_scene_timing`) complete the loop from description to finished MP4. |
| Spec authoring guidance for models | ✅ | `vidlyrics_spec_prompt` returns the canonical prompt; templates are fetchable. |

## 8. Interface modes, accessibility, responsiveness

| Gap | Status | Notes |
| --- | --- | --- |
| Beginner/Pro/Advanced switching without losing work | ✅ | Moved to Project menu + palette; data untouched by design. |
| Keyboard parity for core flows | ✅ existing + palette | Shortcuts dialog updated with `Ctrl/⌘ K`. |
| Accessible names on all header controls; tested context bar | ✅ | New controls carry explicit roles/labels; unit tests cover status copy. |
| Screen-reader/keyboard pass over the new menus, palette and cards | 🟡 partial | Automated axe WCAG A/AA gate now runs in CI over the Create screen, editor and command palette (`e2e/accessibility.spec.ts`, critical/serious = build-breaking); keyboard paths are covered by existing e2e. Manual AT pass (NVDA/VoiceOver) still needs a human. |
| Responsive: 320–1440px visual regression, touch-target audit of new controls | 🟡 partial | Device matrix now runs in CI (`e2e/responsive.spec.ts`): 320/375/540/768/1024/1440px overflow checks, starter 2×2-vs-stacked grid assertions and the 44px touch-target floor. Pixel snapshots remain owed (need committed baselines; audit finding #22). |
| Timeline density by mode (simplified strips for Beginner) | ✅ | Phase 2 shipped: Beginner renders 26px strips, hides the BPM readout; all blocks, keyboard help and controls remain. |

## 9. Internationalisation & content

| Gap | Status | Notes |
| --- | --- | --- |
| UI translation (the audience is global; Lagos/Nigeria context included) | 🟡 | **Foundation + batch 2 shipped**: dependency-free locale runtime (`core/i18n` — keyed catalogues, localStorage persistence, `useT` hook, language picker + palette switcher) covering the Create screen, guided tour, re-match dialog, **production workflow bar (steps, guide messages, actions, counter chip) and save-status pill** — 95 keys EN/FR, parity-pinned. Remaining batches: studio panels, dialogs, notices, export surfaces; more locales follow the same catalogue pattern. |
| Right-to-left layout | 🟡 | Depends on i18n; tokens are physical (left/right) and would need logical properties. |
| Caption/subtitle translation | ⚪ → 🟡 | Core stores `translation` per line already; a translation entry flow could build on it. |

## 10. Support, trust & operations

| Gap | Status | Notes |
| --- | --- | --- |
| In-app diagnostics export (browser capability report, storage usage, failed ops) for bug reports | ✅ | Project menu → *Copy diagnostics*: JSON with app/format versions, viewport, capabilities, storage estimate and save/render/transcription status; unit-tested to never contain project content; clipboard with download fallback. |
| Crash/error telemetry | ⚪ | Deliberately absent (errors are never sent remote — `App.tsx` boundary). Voluntary diagnostics would need explicit consent UI. |
| Release process: tagged builds, changelog, signed bundles | ✅ | `release.yml` (F-9) runs verify + builds artifacts on tags; `CHANGELOG.md` + ADR 0001–0004 landed. Signed bundles remain a possible hardening, not a gap. |
| E2E for the redesigned header/palette (runtime) | ✅ authored | Specs updated plus `studio-discovery.spec.ts` (project menu, Add menu, palette, assets panel, context bar, diagnostics); `verify.yml` already installs Chromium and runs the suite on every push/PR. |
| PWA install + offline shell parity | 🟡 | Offline tests exist for the editor; install/manifest polish unverified. |

## 11. Engineering health

| Gap | Status | Notes |
| --- | --- | --- |
| Regression coverage for pure UI logic | ✅ growing | 472 unit tests incl. palette ranking, inspector context, script pace, export preflight, diagnostics, agent tools/MCP protocol; `docs/production-readiness-report.md` holds the full gates audit. |
| Visual regression (screenshot tests) | 🟡 partial | Structural device matrix ships in CI (`e2e/responsive.spec.ts`, F-1): overflow + grid + touch-target assertions at 6 viewports. Pixel screenshots still owed — need committed linux-chromium baselines. |
| Bundle size guardrails | ✅ | `tools/budget/check-bundle.mjs` runs as the last `npm run verify` step (gzip total ≤ 3300 kB, largest chunk ≤ 550 kB) — local and CI fail identically (F-6). |
| Dependency/security scanning in CI | ✅ | `npm audit --audit-level=high` runs in `verify.yml` after `npm ci`; remediated 2026-12-24 (19 → 0 vulnerabilities). |

---

## Sequencing (recommended)

1. ~~**Phase 2 editing experience**~~ — ✅ shipped (assets & layers panel, mode-aware timeline density).
2. ~~**Phase 3 creation tools**~~ — ✅ shipped (starter guidance notices, live script pace preview; code editor validation shipped in Phase 1).
3. ~~**Phase 4 export delivery centre**~~ — ✅ shipped (grouped panel + preflight checklist); render queue remains open.
4. ~~**Diagnostics export**~~ — ✅ shipped (Project menu → Copy diagnostics).
5. **First-run guided tour + templates gallery** — closes the onboarding gap (starter notices are the first slice).
6. **Visual regression + device matrix** (320–1440px screenshots in `verify.yml`).
7. **i18n extraction** — unlocks the global audience; start with the five highest-visibility surfaces.
8. **Release engineering** (release.yml with changelog + artifacts, size budget, audit gate).
9. **Render queue** (multi-aspect single pass).

Items marked ⚪ stay out of scope unless the product positioning changes; each would require an explicit decision about the local-first, no-account promise.
