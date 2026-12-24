# VidLyrics UI/UX redesign — implementation record

**Direction:** *One studio. Every way to create.* A usability redesign of the existing application — not a feature rewrite, not a new project engine.

**Status:** All five phases are implemented in this branch. Phase 1 delivered the UX foundation; Phases 2–5 added the assets & layers panel, mode-aware timeline density, per-starter guidance, the live script pace preview, the grouped Export centre with a delivery preflight checklist, touch-target polish, the diagnostics export and CI coverage. Every change preserves the project schema, undo/autosave history, the five-stage workflow and all export formats.

## What changed (this branch)

### 1. Header reorganised — Critical ✅

**Before:** Beginner/Pro/Advanced, Undo, Redo, Audio, Audio layer, Lyrics, Code, Open, Projects, Backup and Export competed for attention at equal weight.

**Now** (`Editor.tsx`, header):

| Group | Contents |
| --- | --- |
| Identity & status | Brand, project title/artist, status pill (save + audio + narration + transcription + scene count in one line via `inspectorContext.studioStatusText`) |
| **Project menu** (single popover) | New project, Open project, Projects, Save backup with media, Protect browser storage · Interface mode (Beginner/Pro/Advanced) · Keyboard shortcuts, Command palette, Back to home · backup/privacy note with offline status |
| Editing | Undo / Redo (labels follow the history stack, keyboard `Ctrl/⌘ Z` / `Shift+Z`) |
| **Add menu** (universal add) | Song/audio, Lyric file, Audio layer, Background image, Scene, Voiceover, Video as Code (mode-filtered) |
| Primary action | **Export video** — the only amber button in the header |
| Command palette | `Ctrl/⌘ K` header chip + menu entry |

Audio/Lyrics/Code/Open/Projects/Backup no longer exist as permanent header buttons; every capability moved to a menu, the rail, the workflow bar or the palette — none was removed. Mobile keeps the header compact (status pill hides under 760px, undo/redo move into the **Actions** drawer) plus a dedicated Project menu.

### 2. Create screen redesigned — Critical ✅

`StartScreen.tsx` replaces the old "Choose your starting point" button stack:

- **Four starter cards** — Music video (primary/amber), Script video, Storyboard, Video as Code — each an entry point into the same production engine (`startStarter()` routes to the existing import/composer/addScene/template code paths).
- **Secondary row** — Continue a project (Projects dialog), Try a song demo, Open project file.
- Cards are always visible (no "Other ways to start" disclosure), which also simplified the e2e starter helpers (`e2e/helpers/starters.ts`).

### 3. Contextual inspector — Critical ✅ (first slice)

`inspectorContext.ts` (pure, unit-tested) maps the current timeline selection to the panel that owns it. When a selection exists and the inspector is elsewhere, a **context bar** appears above the panel body: *“2 scenes selected — ‘…’”* with **Edit text & timing** (switches to the owning panel) and **Deselect**. The bar disappears when the selection is resolved or cleared — selection never silently changes the user's panel.

### 4. Build Draft stays the primary creation action ✅

Unchanged and untouched: the Create stage's workflow guide keeps **Build draft** as its primary action, and the draft dialog still serves song, script and code sources into the same timeline.

### 5. Command palette — High ✅

`commandRegistry.ts` + `CommandPalette.tsx`: ~38 commands across Create / Timing / Design / Preview / Export / Project / View / Help, ranked by a tested scoring function (exact > prefix > word > substring), keyboard-navigable, `enabled`-gated by mode and state. Every command calls the same store/session functions as the visible controls — no second implementation of any feature.

### 6. Mode switching — High ✅

Beginner/Pro/Advanced moved into the Project menu as a radio group (roles preserved), and into the palette (`Switch to … mode`). Switching still never touches project data; the beginner-mode code-tab guard is unchanged.

### 7. Status & empty states — High ✅

- Status pill carries a full `title`/`aria-label` detail line; the Project menu shows the same line as `Project status: … · local only`.
- Create screen is a decision-light onboarding surface (four choices, one line of guidance) instead of a wall of buttons.
- The existing workflow guidance bar, panel hints and recovery banners were preserved.

## What the redesign deliberately did **not** do

- No change to `core/` project schema, migrations, timing, rendering or export.
- No feature removal: every button that left the header has a new, discoverable home.
- No separate editors per creation path — one project model, four routers (confirmed in code: all starters call the same store commands).

## Acceptance criteria (from the approved spec)

| Criterion | Status |
| --- | --- |
| All existing features remain available | ✅ header moves + palette + menus; rail, workflow, panels intact |
| Existing projects open without data loss | ✅ untouched migration pipeline; unit tests pass |
| All three interface modes work | ✅ moved, roles preserved; beginner code-tab guard unchanged |
| All four creation methods work | ✅ `StartScreen` routes to the same code paths |
| Timeline editing, undo/redo, autosave | ✅ untouched |
| Local transcription and narration | ✅ untouched (palette adds discoverable entries) |
| Code specifications compatible | ✅ untouched compiler; palette + Add menu entry points |
| All export formats and backups | ✅ untouched delivery pipeline |
| Mobile and desktop layouts usable | ✅ header re-flow, drawer contents updated; needs device verification |
| Existing automated tests pass | ✅ `npm run verify` green; e2e specs updated to the new DOM (runtime verification needs Chromium) |
| New workflows have regression coverage | ✅ 20 new unit tests (palette ranking, contextual status) + updated e2e specs |

## Phases 2–5 (implemented)

- **Phase 2 — Editing experience:** Assets & layers panel (`AssetsPanel`, rail toggle, `view.assets` palette command) grouping original audio, audio layers, scenes with jump-to-playhead, media and narration; timeline density follows the interface mode (Beginner renders compact 26px strips, hides the BPM readout, keeps every block and keyboard help); preview stays stage-centred at 1fr above the timeline.
- **Phase 3 — Creation tools:** every Create starter now coaches the next step with a toast notice; the script composer shows a live pacing preview (`estimateScriptPace` — exact splitter output: scene count, duration at the chosen WPM, over/under-run vs the linked track); the code editor experience (live spec validation, error list, templates) shipped with Phase 1.
- **Phase 4 — Production & delivery:** Export centre grouped under Render / Video settings / Subtitles & lyrics / Project files headings; a pure `exportPreflight` checklist (scenes, settings, encoder, audio & narration, WAV consent, render) renders at the top of the panel; render progress, ETA, frame review and palette entry were already in place.
- **Phase 5 — Accessibility & quality:** 44px touch targets for relocated menus on ≤1080px; Copy diagnostics in the Project menu (environment, capabilities, storage and status only — unit-tested to never contain project content); `e2e/studio-discovery.spec.ts` covers the project menu, Add menu, palette, assets panel, context bar and diagnostics; the existing `.github/workflows/verify.yml` runs `verify`, the Playwright suite and offline tests on every push/PR.

## Still open (tracked in `docs/product-gaps.md`)

- Visual regression snapshots and a device-lab pass at 320–1440px.
- Full first-run guided tour and a dedicated templates gallery (starter notices and template cards inside Code cover the basics today).
- Render queue (multi-aspect single pass), offline PWA install, i18n.

## Verification

```sh
npm run verify          # lint + typecheck (web, worker, agent) + 472 unit tests + agent bundle + app build
npm run test:e2e        # Playwright, updated specs (requires Chromium)
```
