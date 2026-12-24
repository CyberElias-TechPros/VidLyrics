# VidLyrics threat model

**Scope:** the static web app (`apps/web`), the edge API worker (`worker/`),
the agent plugin (`plugins/agent`) and the native render runner
(`tools/native-render`). Written for readiness follow-up F-4
(`docs/production-readiness-report.md`).

## Assets

| Asset | Where it lives | Why it matters |
| --- | --- | --- |
| User media (songs, narration, artwork) | Browser: IndexedDB, OPFS, blob URLs — **never uploaded** | Unreleased creative work; the core privacy promise. |
| Project files (`.vidlyricsproject`, `.vidlyricsbundle`) | User's disk / browser storage | The user's editable cut; must not be corrupted by malformed input. |
| Speech models (Whisper, Piper) | `/models` static assets + browser caches | Integrity affects transcription/narration output. |
| The user's browser session | Same-origin DOM | An attacker with script execution here could read open project data. |
| Build/release pipeline | GitHub Actions, npm lockfile | Supply-chain compromise ships code to every visitor. |

## Trust boundaries

1. **Browser origin ↔ network** — only same-origin traffic: static assets,
   `/api/*` (proxied to the edge worker). No third-party scripts, fonts,
   analytics or images (enforced by `connect-src 'self'`, ADR-0005).
2. **Edge worker ↔ upstream APIs** — the worker calls third-party services
   with server-side keys; project content never reaches it (proxied calls are
   lookup-shaped, `no-store`).
3. **Input files ↔ app** — projects, specs and lyrics are untrusted input
   parsed by the shared core (`validateProject`, migration pipeline, spec
   schema) before anything renders or persists.
4. **Dependencies ↔ build** — `npm ci` from a committed lockfile; CI fails on
   high/critical advisories (`npm audit --audit-level=high`).

## Adversaries and controls

| Threat | Attack path | Control |
| --- | --- | --- |
| Malicious project/spec/lyric file | User opens a crafted `.json`/`.vidlyricsbundle`/`.lrc` | Zod schema validation + format-version migration before use (`validateProject`, `loadProjectJson`); render runner refuses oversized (>20 MiB) projects; CLI tools validate before writing. |
| Stored/reflected XSS via user text | Lyrics, titles, file names rendered in the DOM | React text escaping (no `dangerouslySetInnerHTML` for user content) + CSP `script-src 'self' … blob:` without `unsafe-inline`/`unsafe-eval` as the backstop (`blob:` exists only for ONNX Runtime's worker `importScripts` bootstrap and gives an injected string no way to reach it without a prior script primitive); injected markup cannot execute or beacon (`connect-src 'self'`). |
| Clickjacking / framing | Studio embedded in a hostile page | `frame-ancestors 'none'` + COOP. |
| Cross-origin isolation abuse | COOP/COEP removal weakening SAB paths | COOP/COEP/CORP headers verified in `vercel.json`, `_headers` and vite dev/preview; asserted by `securityHeaders.test.ts`. |
| Supply chain (npm) | Malicious/broken dependency | Lockfile, `npm audit` gate in CI, grouped majors recorded in ADR-0002, no runtime CDN scripts (CSP makes a CDN script impossible). |
| Malicious model file | Tampered Whisper/Piper weights | Models served same-origin over HTTPS with `immutable` caching; manifest carries `sha256` where bundled; downloads are user-initiated and consent-gated in-app. |
| Network attacker | MITM on the wire | HTTPS-only deployment; `Referrer-Policy: strict-origin-when-cross-origin`; no mixed content (CSP `default-src 'self'`). |
| Over-privileged browser features | Camera/geo abuse | `Permissions-Policy` denies camera, microphone, geolocation (mic capture happens only through explicit file/permission flows already in the product). |
| Agent/CLI misuse | AI tool writes bad projects | Every mutating tool validates through the studio schema before writing; builder ≠ verifier (tests + `validate_project` act as independent QA); native render bounded by timeout and refuses overwrite. |

## Deliberately out of scope

- Physical access to the user's device, OS-level malware, browser 0-days.
- Cloud sync/accounts and publish destinations — not part of the product
  (local-first promise, `docs/product-gaps.md` §"Deliberately out of scope").
- Denial of service against the static host (Vercel/Cloudflare absorb L7;
  there is no application server to exhaust — see ADR-0001).
- Observability/alerting — deferred until a server component exists (F-7).

## Residual risks (accepted, tracked)

1. **Blob URLs are same-origin readable** — any script running in the origin
   can read blob contents it can guess/reference; mitigated by CSP script
   locking (no inline/eval) and the absence of third-party script.
2. **WASM side channels** — codecs run in the page; a co-resident malicious
   site cannot read this origin's memory (SAB requires COEP here), but
   timing side channels across sites are a browser-level concern.
3. **Legacy Hugging Face URLs** — currently cache/rewrite keys only; if a
   direct-download path is ever re-enabled, `connect-src` must be extended
   deliberately (ADR-0005 notes the friction by design).
4. **JSON-LD data block** — inert (`application/ld+json`), hash-pinned anyway.

## Reporting

Report suspected vulnerabilities via GitHub security advisories on
`CyberElias-TechPros/VidLyrics` (private disclosure). Do not open public
issues for exploitable bugs.
