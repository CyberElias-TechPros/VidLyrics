# ADR-0001: Local-first architecture (no application backend)

- **Status:** Accepted
- **Date:** 2026-12-24

## Context

VidLyrics handles users' unreleased music, lyrics and voice recordings. An
upload-based architecture would create privacy exposure, per-user storage cost,
account infrastructure and an always-on server to operate. The product promise
("your audio never leaves your device") and the offline test suite both depend
on that property.

## Decision

The application is a static single-page app with **no application backend**:

- Audio decoding, transcription, narration, timing, preview and MP4 export all
  run on-device (WebCodecs, WebAudio, WASM, Workers).
- Projects persist in IndexedDB and export as `.vidlyricsproject` JSON /
  `.vidlyricsbundle` archives — portable backup is the sync mechanism.
- The only server-side component is an edge worker that proxies third-party
  API features (subtitle lookup etc.) under `/api/*`; it never sees project
  content.
- Speech models are static assets under `/models`, fetched lazily and cached
  by the service worker.

## Consequences

- ✅ Privacy story, offline operation and zero marginal cost per video.
- ❌ No cloud sync, no multi-device accounts, no server-side render queue —
  deliberately logged as out-of-scope gaps in `docs/product-gaps.md`.
- ❌ User data lives only where the user puts it; losing the device means
  re-importing from backups.
- Any future server component requires a new ADR and re-runs of the
  observability follow-up (F-7) in `docs/production-readiness-report.md`.
