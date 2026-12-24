# ADR-0003: Native FFmpeg render pipeline alongside the in-browser exporter

- **Status:** Accepted
- **Date:** 2026-12-24

## Context

In-app export uses WebCodecs inside the browser: great for privacy and
zero-cost rendering, but it cannot run headless — CI cannot assert "the video
really renders", and AI agents cannot produce an MP4 without a visible browser
session.

## Decision

Keep the browser exporter as the product's default, and add a **native
headless runner** at `tools/native-render/render.mjs` that drives the same
composition (same themes, audio tracks, export presets) through Playwright +
FFmpeg. The runner is the single implementation behind:

- the `render:native` npm script and the CI parity check (native render vs
  in-app export),
- the agent tool `vidlyrics_render` (`plugins/agent`), which shells out to it
  with preflight checks (FFmpeg present, runner present, `.mp4` output,
  bounded timeout).

## Consequences

- ✅ CI and agents can produce and verify real MP4s headlessly.
- ✅ One render implementation — no second exporter to keep in sync.
- ❌ Native renders require FFmpeg + Playwright Chromium on the machine; unit
  tests inject a stub runner (`VIDLYRICS_RENDER_RUNNER`) so CI's test job
  needs neither.
- ❌ Two render environments exist (browser vs headless); the CI parity check
  is what keeps them honest.
