# ADR-0005: Content-Security-Policy on every response

- **Status:** Accepted
- **Date:** 2026-12-24

## Context

The readiness audit (follow-up F-4) required a CSP. VidLyrics renders
user-supplied content (lyrics, titles, file names, spec JSON) and loads WASM
codecs, workers and blob URLs, so a naive policy would break the product —
and a policy shipped blind would break production. The directive set had to be
derived from evidence in the codebase, not from a template.

## Decision

Ship one canonical policy on all responses (`vercel.json`, mirrored in
`public/_headers`, applied to dev/preview in `vite.config.ts`):

| Directive | Value | Evidence |
| --- | --- | --- |
| `default-src` | `'self'` | No third-party resources of any kind. |
| `script-src` | `'self' 'wasm-unsafe-eval' blob:` + 2 sha256 | Built `index.html` has **zero inline executable scripts** (one external module + one JSON-LD data block). Audio decoders, Whisper, Piper and ONNX run as WASM → `'wasm-unsafe-eval'` is mandatory. `blob:` is required because ONNX Runtime's pthread bootstrap calls `importScripts('blob:…')` inside a worker — `importScripts` is governed by `script-src`, not `worker-src`, and without `blob:` local speech generation fails with `NetworkError: … script at 'blob:…' failed to load` (observed in the speech release check after the initial CSP rollout; `worker-src 'self' blob:` alone does not cover it). The hashes are the dev-only react-refresh preamble and the JSON-LD block (byte-identical in dev and prod builds — verified). |
| `style-src` | `'self' 'unsafe-inline'` | React inline `style=` attributes are used throughout the editor. |
| `img-src` | `'self' data: blob:` | File previews are blob object URLs; `data:` covers generated SVG/data URIs. |
| `media-src` | `'self' blob: data:` | Audio playback/export uses blob URLs. |
| `font-src` | `'self' data:' | No external fonts exist (system font stack). |
| `connect-src` | `'self'` | Grep shows **zero runtime fetches to external origins** — the Hugging Face URLs in `modelBundle.ts` are cache keys and in `voiceover.worker.ts` are fetch-rewrite keys only; `/api/*` is same-origin (Vercel rewrite to the edge worker). |
| `worker-src` | `'self' blob:` | All workers are built module workers (`new URL('./x.worker.ts', import.meta.url)`); `blob:` is kept as cheap insurance for lazily-constructed workers. |
| `object-src` / `base-uri` / `form-action` | `'none'` / `'self'` / `'self'` | Standard hardening; the app has no plugins or forms. |
| `frame-ancestors` | `'none'` | The studio must not be framed (clickjacking), complementing COOP. |

Dev adds only `ws://127.0.0.1:5173 ws://localhost:5173` to `connect-src`
(HMR websocket is a ws-scheme origin, which `'self'` does not cover).

`apps/web/tests/securityHeaders.test.ts` fails CI when the three copies drift
or when `script-src` ever regains `'unsafe-inline'`.

## Consequences

- ✅ Injected markup cannot execute scripts or exfiltrate over the network
  (`connect-src 'self'` blocks beaconing even if a script bug appears).
- ✅ CI e2e runs the app **under the real policy** (vite dev serves it), so a
  directive that breaks a flow fails the build, not production.
- ❌ Any new legitimate external resource (font, API, image host) requires a
  deliberate policy edit + test update — that friction is the point.
- ❌ Inline script added without a hash will fail in every environment; the
  failure message will point here.
