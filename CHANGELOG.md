# Changelog

All notable changes to VidLyrics (Lyrics Video Studio) are documented in this file.

Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Versioning: [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- Canonical domain corrected to the live deployment (`https://vidlyric.freegameplay.site`) across `index.html` (canonical, Open Graph, JSON-LD), `robots.txt`, `sitemap.xml` and README links — `vidlyrics.app` has no DNS record and is not attached to the Vercel project (readiness follow-up F-8).

### Added

- **i18n foundation** (product gap: UI translation): dependency-free locale runtime (`core/i18n` — typed key catalogues in `messages/en.ts` + `messages/fr.ts`, localStorage persistence, navigator detection, `useT`/`useLocale` React bindings) covering the Create screen, guided tour and re-match dialog (44 keys, English/French with key-parity tests and byte-for-byte pins on e2e-critical literals). Language picker on the Create screen; command palette "Switch language" cycles locales in the studio. Unconverted surfaces stay literal English until their batch lands — coverage is reported honestly, never implied complete.
- **i18n batch 2 — workflow surfaces**: the production workflow bar (step names + `Step N:` accessible names, every guide message, all action buttons, the confidence counter chip, region/nav labels) and the save-status pill are now keyed EN/FR (95 keys total); `memo`ized workflow re-renders on locale change via `useLocale`. Remaining batches: studio panels, dialogs, notices, export.
- **i18n batch 3 — all notices**: every `notify()` title and static detail across the app (session, store, editor, panels, code panel, style library, scene director — 143 new keys, **238 total EN/FR**) is catalogue-keyed, including composed plural/param messages (`{n} scenes`, `{name} not applied`, BPM/confidence, repair summaries); dynamic runtime errors (`error.message`, file names) intentionally stay English. Comparison literals (`kind === 'proof'`, `deletedKind === 'scene'`) remain untranslated so program constants never break under a locale switch.
- **i18n batch 4 — dialog bodies**: the Projects dialog (including the E6 revision-history entries and delete confirmations), the keyboard-shortcuts dialog with its full table, the build-draft builder and the export frame-review dialog are catalogue-keyed — 148 new keys, **386 total EN/FR** with exact-parity tests and byte-pins for the e2e-asserted literals (`Build draft`, `Keyboard shortcuts`, `Export frame review`, composed `· N scenes` rows); job telemetry, inspection output and `error.message` details intentionally stay English.
- **Replace-track re-match wizard** (product gap: multi-song / re-edits): replacing the audio while cues exist opens a "Re-match cues" dialog — **Keep current timing** (today's behaviour), **Redistribute cues** (re-estimates unlocked lines across the new track's duration; confirmed timings kept; one undoable commit), or **Re-transcribe new track** (local Whisper tools). Triggered only when the content hash actually changes and cues exist — first imports and same-file re-imports stay prompt-free (core: `RematchPrompt.tsx`; static-markup tests + e2e in `replace-track.spec.ts`).
- **Bulk timing tools** (product gap: bulk timing): the Word timing review step gains a "Bulk timing" block — From/To line range, signed shift in ms, stretch percentage around the range anchor, and a beat-grid snap toggle with BPM (origin 0, order-preserving, collisions refused) — each operation is one undoable commit with a live `role="status"` result; locked lines/words are never touched and neighbour collisions are reported instead of silently overlapping (core: `core/timing/bulk.ts` with 10 unit tests; e2e in `bulk-timing.spec.ts`).
- **Revision history in the Projects dialog** (product gap: version history UI): every autosave appends a best-effort timeline entry (timestamp + scene count, newest first, capped at 20 per project) to localStorage (`vidlyrics.revision-log.v1`), shown as an expandable "History" section per project — deep restore stays the existing single-slot "Open previous revision as a copy"; the log never enters the project file or interchange format (core: `revisionLog.ts` with unit tests; e2e in `revision-history.spec.ts`).
- **Guided first-project tour** (product gap: onboarding): beginner mode shows a floating 4-step tour (add content → lyrics → timing → export) with Skip/Finish; completion stores in `project.ui.tourCompleted` (optional field, older files unaffected) and persists with the project. Non-modal — no focus trap, sits below dialogs.
- **Style preset sharing** (product gap: preset export/import): **Share file** exports the selected style as a `.json` share file; **Import preset file** accepts the envelope or a bare preset array, validates with zod, and merges with automatic conflict renaming — imports never overwrite an existing style (core: `savedPresets.ts` with 7 unit tests; e2e round-trip in `song-production.spec.ts`).
- **Persistent low-confidence counter** (product gap: counter outside Timing): the workflow guide counts estimated/low-confidence words on every step and shows an amber "N words to review" chip that jumps to the word timing review — the Timing step keeps its full guide message.
- **"Try an example" gallery in the Project menu** (product gap: sample-content discoverability): song demo + the Script explainer and Vertical Social Reel templates, applying only into an empty project (notice, never overwrite) — e2e-covered in `studio-discovery.spec.ts`.
- **Starter prompts on the Create screen** (product gap: "I don't know what to type"): every starter card now shows an example-input hint — lyric tags for music, a two-sentence opener for scripts, a scene line for storyboards, a JSON snippet for Video as Code — unit-pinned in `studioUi.test.tsx`. Ledger rows for release.yml (F-9), the bundle budget (F-6) and the structural device matrix flipped to shipped/partial accordingly.
- **Responsive device matrix in CI** (readiness follow-up F-1): `e2e/responsive.spec.ts` asserts no horizontal overflow and the designed starter grid (2×2 above 540px, stacked below) plus the 44px touch-target floor at 320/375/540/768/1024/1440px; editor checked at 320px. Pixel-snapshot regression remains a follow-up (needs committed baselines).
- **Automated accessibility gate** (readiness follow-up F-5): `e2e/accessibility.spec.ts` runs axe-core (WCAG 2.0/2.1 A+AA) against the Create screen, editor workspace and command palette — critical/serious violations fail CI; moderate/minor are printed for triage. Manual assistive-technology pass remains a human task.
- **Bundle-size budget gate** (readiness follow-up F-6): `tools/budget/check-bundle.mjs` runs as the final `npm run verify` step — total JS+CSS gzip ≤ 3300 kB and largest chunk ≤ 550 kB (WASM/models excluded by design).
- **Content-Security-Policy on every response** (readiness follow-up F-4): evidence-derived directive set (`script-src 'self' 'wasm-unsafe-eval' blob:` + hashes for the only two inline script shapes — `blob:` exists solely for ONNX Runtime's worker `importScripts` bootstrap; transcription assets alone additionally get `'unsafe-eval'` for Whisper's Embind async invoker, scoped by response in a worker with no DOM — see ADR-0005 Exemptions — `connect-src 'self'`, `frame-ancestors 'none'`, …) applied in `vercel.json`, `public/_headers` and the vite dev/preview servers, so CI e2e runs under the real policy; `apps/web/tests/securityHeaders.test.ts` fails on drift or dangerous relaxation. See `docs/adr/0005-csp-header.md`.
- **Threat model** (`docs/threat-model.md`): assets, trust boundaries, adversary/control table, residual risks and reporting path (readiness follow-up F-4).
- `vidlyrics_compile_video_spec` (MCP + CLI `compile-video`): compiles a spec **onto an existing project** — identity, creation date, audio and voiceover preserved, lyrics/design/export replaced — writing a new file non-destructively (tool #15; the in-place counterpart remains `vidlyrics_apply_spec`).
- `CHANGELOG.md` (this file) and an Architecture Decision Record set under `docs/adr/` (readiness follow-up F-3).
- `.github/workflows/release.yml`: pushing a `v*` tag now publishes a GitHub Release with generated notes (readiness follow-up F-9).

### Fixed

- `MASTER_PROMPT.md` removed from version control and added to `.gitignore`; it had been swept in by an earlier `git add -A` and must remain workspace-only.

## [1.0.0] - 2026-12-24

First consolidated release: the studio redesign, the AI-agent plugin, the security remediation and the production-readiness audit.

### Added

- **Studio UI/UX redesign (five phases)**: Create landing screen with four starters, command palette over `commandRegistry`, inspector context system, Assets & layers panel, mode-aware timeline density, grouped Export centre with delivery preflight, diagnostics export, live script-pace preview, per-starter coaching toasts, touch-target polish — all preserving the project schema, undo/redo, autosave, `.vidlyricsbundle` and every export format.
- **AI-agent plugin (`plugins/agent`)**: one shared tool surface (`AGENT_TOOLS`) served over MCP (`mcpServer.ts`, stdio) and the `vidlyrics-agent` CLI — 14 tools covering spec authoring, compilation, script-to-project, lyrics parsing, project validation/summaries and subtitle export; `.mcp.json` for project-scoped Claude Code, plus `AGENTS.md`/`CLAUDE.md`.
- **Agent Phase ① — autonomous production**: `vidlyrics_render` (native FFmpeg pipeline with preflight, bounded timeout and structured errors), `vidlyrics_apply_spec` (file-level twin of Apply video spec, identity/audio/voiceover preserved), `vidlyrics_set_scene_timing` (µs re-time with word re-interpolation, overlap warnings, lock refusal), with matching CLI subcommands.
- **Production-readiness audit**: `docs/production-readiness-report.md` (§30 gates, §26 evidence scores, defect ledger, follow-ups F-1…F-9), `docs/product-gaps.md` gap register, `docs/redesign-spec.md`.
- Native headless render runner (`tools/native-render`) shared by CI parity checks and the agent's `vidlyrics_render`.

### Changed

- Dependency majors: `zod` 3→4, `react-router-dom` 6→7, `vite` 5→7, `vitest` 2→5, `wrangler` 3→4, `@vitejs/plugin-react` 4→5 (see [ADR-0002](docs/adr/0002-dependency-major-upgrades.md)).
- Start-screen starters laid out 2×2 on desktop, stacked on phones (≤540px).

### Fixed

- All npm vulnerabilities remediated (19 → 0: 4 critical, 9 high, 4 moderate) and enforced in CI via `npm audit --audit-level=high`.
- Single-letter CLI flags: `-o out.json` was documented in help but silently ignored; `parseArgs` now accepts `-x` short flags (`-h` and the `-` stdin marker unchanged).

### Security

- `npm audit` gate in `.github/workflows/verify.yml` after `npm ci`.
- No hardcoded secrets or `.env` files; COOP/COEP isolation headers verified in `vercel.json` and vite dev/preview config; service worker and model assets cached with explicit `Cache-Control` policy.

<!-- Links are added when a version tag exists. -->
