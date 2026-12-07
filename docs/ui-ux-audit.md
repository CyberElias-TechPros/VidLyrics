# VidLyrics UX / UI Audit

**Scope:** Static source review of the public landing page, editor shell, storyboard/list controls, timeline, guide, support and legal pages, plus shared design tokens. This is a code-informed audit, not a claim of completed visual, screen-reader, device or user testing: Playwright's Chromium executable is not available in this sandbox. Findings marked **fixed in this branch** are implemented but still need browser verification.

**Review basis:** React/TypeScript application; UI Pro Max skill recommendations for short-video editors, accessible focus, touch targets, contrast, motion, responsive navigation and React patterns. Skill checkout reviewed at commit `d13dcbe5d2ebc8c31b9bc140614fe3ca55e2634f` ([source repository](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill)). Its product search recommends a dark, motion-driven timeline editor; that broad direction is already a good fit here. The React search had no matching editor-specific result, so stack notes below use its general semantic/accessibility guidance and direct code inspection.

## Executive assessment

VidLyrics has a rare, credible product identity: a private, local-first lyric/video editor with a distinctive waveform motif, strong explanatory privacy content, meaningful browser-capability reporting, and real keyboard/tap-sync alternatives. The dark studio aesthetic suits long editing sessions. It is not a generic dashboard, and the responsive editor and deterministic rendering architecture are strong foundations.

The biggest gaps are not “make it prettier.” They are: **make the broader storyboard/cartoon direction legible on the public site; make the dense editor discoverable and usable without pointer-only gestures; make privacy wording precisely match the actual optional network behavior; and validate keyboard, contrast and touch behavior in real browsers.** This audit deliberately does not propose replacing the existing visual system or changing the product roadmap.

## Findings by priority

### P0 — accessibility and interaction barriers

1. **Keyboard focus was explicitly suppressed on core controls — fixed in this branch.** `editor.css` had `outline: none` overrides on project title/artist fields, generic inputs/selects, lyric text and the code editor. These overrode the global `:focus-visible` treatment, leaving border color as the only keyboard cue. The overrides now preserve the shared visible focus ring. **Verify:** tab through every editor panel in dark and light themes, and confirm focus is not clipped by scroll containers or overlays.

2. **Several icon-rail actions relied on glyphs and `title` for their name — fixed in this branch.** The navigation buttons showed Unicode marks (`≡`, `{}`, `◐`, `↧`, etc.) and relied on `title`; that is an unstable/ambiguous screen-reader label. Explicit `aria-label`s now describe the destinations and toggles. **Still improve:** replace text glyphs with one consistent inline-SVG icon set; retain these names and pressed states.

3. **Modal dialogs had no focus lifecycle — fixed in this branch.** Shortcuts and Projects dialogs declared `aria-modal`, but lacked initial focus, Escape handling, a Tab loop and focus restoration. A reusable focus hook now supplies those behaviors; a Playwright scenario is authored. **Verify:** keyboard and screen-reader operation, especially when opening the Projects dialog with no saved projects and when closing by backdrop click.

4. **Timeline trim handles were pointer-only — keyboard trim path fixed in this branch.** Focus a scene block and use `Alt+←/→` to adjust its start or `Alt+Shift+←/→` to adjust its end by one export frame; visible help text describes the shortcuts, existing 50ms duration guards remain active, and the changes are undoable. Playwright coverage is authored but not runtime-verified because Chromium is unavailable. **Verify:** keyboard and screen-reader use, browser zoom, small viewports, and long scenes.

5. **Mobile target sizes were inconsistent — storyboard/list action hit areas fixed in this branch.** `.ed-icon-btn` remains compact on desktop, but the mobile storyboard footer and list-row controls now use 44×44px targets and wrap instead of compressing the lyric text. A Playwright size assertion is authored; verify at 320px and 390px widths when Chromium is available, and continue auditing icon actions outside these two control groups.

6. **Tab semantics needed a complete keyboard pattern — implemented, browser verification pending.** Inspector tabs now have roving `tabIndex`, associated tabpanel IDs, arrow-key movement, and Home/End navigation; the close-panel action is outside the tablist. Authored E2E checks keyboard selection and panel overflow, but Chromium is unavailable here.

### P1 — product clarity, workflow and trust

7. **The public promise still needs a rendered storyboard preview.** The landing workflows name storyboard cartoons, clearly separate current features from unavailable rigging/lip-sync/AI, and directly link the original CC0 art/project with import-order guidance. An embedded Moonbot frame now loads the actual sample data and image, then uses the shared `buildScene`/`renderFrame` pipeline rather than a hand-drawn mock. E2E asserts the renderer-backed canvas and downloads; runtime verification is still blocked, so validate the frame and responsive composition when Chromium is available.

8. **Mobile marketing navigation disappeared rather than adapting — disclosure menu implemented.** On small screens, a labelled 44px menu button exposes the existing navigation links; Escape returns focus to the toggle, outside pointer interaction and link activation close it, and `aria-expanded`/`aria-controls` expose its state. E2E coverage is authored but needs a real browser run.

9. **Privacy wording was stronger than the detailed disclosures — FAQ wording corrected.** The short answer now says media, lyrics and project content are not uploaded, while disclosing optional anonymous usage counts and same-origin model downloads as possible network requests. The full privacy page and real network behavior still need a consistency review.

10. **First-run choices were expert-shaped — artwork-first path and guidance added.** The empty editor now explains that users with artwork but no song can start an editable storyboard without audio, and offers a direct “Start a storyboard” action that creates a title scene. An E2E scenario checks the project preview/timeline and export-project path. Still improve model-download/expected-time guidance for TTS and test whether newcomers can find and import the licensed sample.

11. **The editor’s most important actions are spread across rail, header, inspector and mobile Actions.** There are many capable workflows (code, timing, confidence, safe areas, export, assets, templates), but discovery relies on symbols, tooltips, shortcuts and a crowded top bar. Organize actions into stable groups, keep one primary export action, and label the current task/selected scene. On mobile, surface the most common scene and timing operations without requiring repeated menu hunting.

12. **Destructive scene deletion was immediate — contextual undo toast added.** Deleting a scene or line now shows an explicit Undo action tied to the exact deletion command; it disables itself if a newer edit would otherwise be undone. Unit coverage verifies both restoration and stale-action safety, and mobile E2E coverage is authored. Stored-project deletion now requires explicit confirmation, explains that the active session becomes a blank project and project-only images may be removed, and preserves shared assets through the existing reference-aware cleanup. An E2E journey covers cancel and confirmed deletion, including active-session replacement; runtime behavior remains unverified without Chromium.

13. **Local-only storage raised a visible backup problem — reminder added.** The editor save status now explicitly says the project is only saved in this browser and not backed up. A compact Backup disclosure explains browser-storage risk and links directly to Export project options; authored E2E verifies the path. Verify layout/readability on mobile and storage wording against actual persistence behavior.

14. **Browser capability limits were documented away from export — live export preflight added.** The editor probes WebCodecs and codecs on-device; the Export panel gives the reason MP4 cannot run and points to subtitle/project files, a supported-browser option and the live support report. The primary MP4 action is disabled only after an unsupported result is known. Authored an environment-aware E2E assertion; runtime check still awaits Chromium.

15. **The cartoon feature set needed an explicit maturity boundary — landing copy added.** The workflow description and maturity note now identify timed scenes, backgrounds, whole-image sprites and simple deterministic motion as current; reusable rigging, phoneme lip-sync, independent dialogue tracks and AI-generated artwork are explicitly identified as unavailable. The Guide now has a dedicated storyboard workflow and an explicit whole-image-sprite limitation section; it also documents frame-trim shortcuts and the CC0 sample import order. Verify copy and controls together in a real browser.

### P2 — visual system, motion and engineering polish

16. **The initial muted text tokens missed normal-text contrast — fixed in this branch.** WCAG contrast was calculated from the old values: `#6d7488` on `#05060a` was 4.34:1; `#767d90` on white was 4.11:1. The former fails 4.5:1 for normal text. Tokens are now `#8a91a4` (6.24:1 on `#090b11`) and `#667085` (4.61:1 on the light theme’s darkest surface `#f6f6f8`). This check covers those representative pairs, not every translucent overlay, disabled state or composition; audit the full state matrix before claiming WCAG conformance.

17. **Marketing motion lacked pause and off-screen suspension — both implemented.** The hero demo has a user-controlled pause/play toggle; the waveform and timed lyric stop while off-screen or the document is backgrounded, and reduced-motion remains static with the contradictory play control disabled. E2E coverage is authored for off-screen freeze and reduced-motion state; verify behavior and focus/announcement details in a real browser.

18. **The home route statically imported the editor.** `App.tsx` imported Editor and all support/legal pages eagerly. The previous production build had a 442KB (133KB gzip) entry chunk, despite landing visitors not needing the editor. Route-level lazy loading and an accessible loading state are now implemented. The latest build separates the editor into a 368KB chunk; the HTML entry plus preloaded React total about 205KB raw / 69KB gzip before CSS, rather than roughly 604KB raw / 186KB gzip for the old entry plus React. This is a build-graph estimate, not a measured browser waterfall; the known large audio decoder chunks still exist and the production build still warns about oversized chunks.

19. **Text glyphs as icons remain platform-dependent — primary tool rail converted to SVG.** The script/code/design/export/safe-area/confidence/tap-sync/help rail now uses consistent inline SVG strokes while preserving explicit accessible names. Timeline, transport, close/delete, copy and other glyph controls remain; continue replacing them incrementally and visually verify cross-platform appearance.

20. **No route-level error boundary was present — one is implemented.** Route rendering now falls back to a plain recovery screen, moves focus to the error region, reloads to retry rejected lazy imports, and offers home/studio navigation. It states that saved data remains in-browser and warns that edits since the last save may not recover. Errors/project content are not sent remotely. An injected-failure E2E checks focus/navigation; browser execution remains blocked. The boundary cannot catch every asynchronous event-handler error.

21. **Long editing tasks need explicit working-state feedback at each expensive boundary.** The editor has notices and progress states in several flows; audit every operation (audio decode, transcription/model loading, TTS, render/export, relinking, project import) for progress, cancellation, recoverable error and retained input. The Support page’s comprehensive list is not a substitute for feedback inside the task.

22. **Responsive and contrast evidence is not yet adequate.** Source CSS includes responsive breakpoints, safe-area padding, touch rules for key buttons and reduced-motion styles. That is a promising foundation, not proof. Run visual/keyboard checks at 320/375/390/768/1024/1440px, landscape, browser zoom, light/dark theme, reduced motion, high contrast, keyboard-only and at least one screen reader. Pay special attention to modal focus visibility, action overflow, storyboard cards, timeline handles and long translated labels.

## Work performed from this audit

- Restored the shared `:focus-visible` ring for editor form, title, lyrics and code controls.
- Raised faint-text tokens to representative AA-compliant contrast values in dark and light themes.
- Added explicit accessible names to icon-rail controls.
- Added initial focus, Tab containment, Escape close and focus restoration for the two editor dialogs; E2E coverage is authored but awaits Chromium.
- Split editor/help/support/legal routes with `React.lazy` and an accessible loading state, so the marketing route does not eagerly load the full studio.
- Added a non-destructive safe-area comparison that renders the current frame in 16:9, 9:16, 1:1 and 4:5 through the shared renderer; responsive browser verification is still outstanding.
- Completed the inspector tablist keyboard model (roving focus, arrow/Home/End selection and panel linkage), added mobile marketing navigation with Escape/outside close, a route recovery boundary, pause/offscreen marketing-motion controls, precise privacy/cartoon capability copy, an in-editor local-backup reminder, and command-specific deletion Undo toasts. E2E coverage is authored; browser verification is still outstanding.
- Added a storyboard boundary review for script/spec scenes: long pauses are informational, overlaps distinguish an incoming explicit transition from an untransitioned overlap, and invalid scene/word cue bounds are called out without silent correction. Reordering is disabled while scene bounds are malformed, with an explanatory status. An explicit undoable cue clamp now repairs only invalid unlocked word cues within valid scene ranges, preserves valid cues, and marks repaired cues as low-confidence estimates; browser layout, focus and undo verification is still outstanding.
- Added an original CC0 Moonbot sample project and transparent character asset with import instructions, making the cartoon workflow easier to explore without implying rigging/lip-sync; its import/reopen experience still needs browser verification.
- Added a small project-local character/prop preset workflow: save current whole-image sprite defaults, reuse in another scene, and remove the registry item. Names initially come from filenames (users can rename them), and saving the same asset updates its defaults. Presets can also be created directly from the local image library, carry an optional plain-text provenance/license reminder, and confirm removal while disclosing that scene placements remain. Cross-project library management does not exist; verify the confirmation, retained placements, and undo discoverability in a browser.
- Added an optional staging overlay for thirds, center and ground baseline, separate from safe-area guides. It is preview-only. Validate line contrast on varied backgrounds, that touch controls remain discoverable, and that toggling the guides never affects exported frames; these checks await a real browser/device.
- Expanded character presets with create-from-library, editable provenance/license note, and a deletion confirmation that explains scene placements are retained. Added whole-image idle/walk/jump actions, explicitly described as not rigging. Validate the expanded panel density, confirmation focus and undo behavior at phone widths in a real browser.

These are cross-cutting quality improvements, not a change to the Cartoon Studio implementation sequence. Continue the approved plan with keyboard-complete scene editing, true device checks, and the planned scene/background authoring work; do not jump to rigging, AI or 3D.

## Audit limits

- No interactive browser session or trustworthy screenshots were available; findings about layout are source-based and must be confirmed visually.
- Playwright test discovery is available, but Chromium execution is blocked by the missing browser binary.
- Contrast calculations use exact token hex values and representative solid surfaces; opacity, gradients and disabled-state compositing need separate measurement.
- No user research, analytics, assistive-technology session, or production deployment was inspected. Do not interpret this as a certification or a claim about the deployed site.
