# AGENTS.md — working on VidLyrics

Instructions for AI agents (Codex, Claude Code, Cursor, Copilot, …) contributing to this repository.

## What this is

VidLyrics is a **local-first lyric/video studio**: audio + lyrics/scripts → timed scenes → designed video → MP4/subtitles/project files, entirely in the browser. One shared project model, five production stages (Create → Timing → Design → Preview → Export), three interface modes (Beginner / Pro / Advanced).

## Commands

```bash
npm install              # workspaces: apps/web, worker, plugins/agent
npm run verify           # lint + typecheck (web, worker, agent) + unit tests + agent build + app build
npm run lint             # eslint over the whole repo
npm run typecheck        # tsc for apps/web, worker and plugins/agent
npm test                 # vitest unit tests (node env, no browser)
npm run dev              # web dev server on 0.0.0.0:5173
npm run build:app-only   # vite production build (skips model bundling)
npm run build:agent      # bundle the MCP server + CLI
npm run test:e2e         # Playwright (needs Chromium installed)
```

Run `npm run verify` before claiming a change is done.

## Architecture map

| Path | Contents |
| --- | --- |
| `apps/web/src/core/` | Pure domain logic: project schema/migration, spec compiler, timing, lyrics parsing, export/subtitles, render. **No browser APIs here** (with narrow guarded exceptions) — it is shared by the app, tests and the agent plugin. |
| `apps/web/src/media/` | Browser I/O: audio decode, persistence (IndexedDB), session orchestration, export encoders. |
| `apps/web/src/state/store.ts` | Zustand editor store — every UI command converges here so undo/redo and autosave stay consistent. |
| `apps/web/src/ui/editor/` | Studio shell: `Editor.tsx` (layout + wiring), `Panels.tsx` (inspector), `ProductionWorkflow.tsx`, `StartScreen.tsx`, `CommandPalette.tsx` + `commandRegistry.ts`, `inspectorContext.ts`. |
| `apps/web/tests/` | Vitest unit tests for core and UI-adjacent pure modules. |
| `e2e/` | Playwright specs. Starter cards are addressed via `studioButton(page, label)`; the header Project menu via `openProjectMenu(page)` (`e2e/helpers/starters.ts`). |
| `plugins/agent/` | MCP server + `vidlyrics-agent` CLI for AI agents — see `plugins/agent/README.md`. |
| `docs/` | Production workflows, audits, redesign implementation record, product gap analysis. |

## Hard rules

1. **Preserve the project format.** Bumping `PROJECT_FORMAT_VERSION` (`core/project/factory.ts`) requires a migration entry in `core/project/migrate.ts` and tests. Old `.vidlyricsproject`/`.vidlyricsbundle` files must keep opening.
2. **Never fork domain logic.** UI and plugins call the core; they do not re-implement parsing, compiling, timing or export behaviour.
3. **Undo/autosave stay intact.** Project mutations go through `store.commit(label, mutate)`; label every command.
4. **Local-first by default.** No new network calls without an explicit, documented, user-triggered opt-in. Do not send project content or user text to remote services (including error reporting).
5. **Contextual UI, not feature removal.** Advanced capabilities may move (menus, command palette, inspector context) but must remain reachable in every mode, directly or via "More tools".
6. **Keyboard and screen-reader parity.** New controls need accessible names; new shortcuts go into `SHORTCUTS` in `Editor.tsx`.
7. **Tests follow the change.** Pure logic → vitest unit test. Workflow/E2E behaviour → Playwright spec updated in the same change.

## The agent plugin

`plugins/agent` exposes the core to AI agents over MCP and CLI. If you add a capability to `core/` that agents should reach (new spec feature, new subtitle format, new project operation), add or extend a tool in `plugins/agent/src/tools.ts`, cover it in `plugins/agent/tests/`, and document it in `plugins/agent/README.md`.

## UI conventions

- Dark studio theme, amber (`--amber`) for primary/active states, tokens in `styles/tokens.css`.
- Header holds: brand, title, status pill, **Project menu**, undo/redo, **Add menu**, command palette, **Export**. Workflow stages live in `ProductionWorkflow`. Do not reintroduce one-button-per-tool headers.
- The Create screen (`StartScreen.tsx`) is the empty-state router: four starters into the same engine.
- Commands users search for belong in `commandRegistry.ts` (palette) as well as their visible control.
