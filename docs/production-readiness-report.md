# VidLyrics — production-readiness report

**Scope:** branch `arena/25f65d48-vidlyrics` (PR #17), commits `c3fc4a3` → `77159a6`.
**Method:** independent verification pass (Mode 3 of `MASTER_PROMPT.md`): forensic baseline, §30 fourteen-gate audit, §26 maturity scoring with evidence. The auditor did not trust the implementer's claims; every line below is backed by an executed command, a CI run, or a file inspection.
**Date:** 2026-12-24.

---

## A. Executive summary

| | |
| --- | --- |
| Release blockers open | **0** |
| Defects found by this audit | **7** (6 test regressions + 19 vulnerabilities in one class) |
| Defects fixed and re-verified | **7/7** |
| `npm audit` | **19 vulnerabilities (4 critical, 9 high) → 0** |
| CI on final audited commit | `verify` ✅ 3m45s · `release-check` ✅ 2m13s · Vercel ✅ · CodeRabbit ✅ |
| Unit tests | 472 passed / 1 skipped (39 files), lint + typecheck (web/worker/agent) green |
| Verdict | **PRODUCTION-READY for merge**, with tracked non-blocking follow-ups (section F) |

---

## B. Defects discovered and fixed during this audit

The first CI run of the branch was red. All failures were traced to root cause statically (trace artifacts were unreachable from the sandbox) and fixed in `539b6d3`; dependency vulnerabilities were remediated in `77159a6`.

| # | Defect | Root cause | Fix |
| --- | --- | --- | --- |
| 1 | `studio-discovery` palette test failed | Test expected the `export` tab; "Change aspect ratio" opens the **design** inspector | Assertion corrected to `design` |
| 2 | `studio-discovery` Add-menu test failed | Menu item is `Background image…`, not `Image` | Locator corrected |
| 3 | `spec-paste` "imported audio cues…" timed out | `Audio layer` moved from a direct button into the universal Add menu | Test opens the Add menu first |
| 4 | `spec-paste` "paste a chat spec…" timed out | `Projects` moved into the Project menu; test clicked it while closed | `openProjectMenu()` before click |
| 5 | `song-production` 60s timeout | Same `Projects`-inside-menu regression | `openProjectMenu()` before click |
| 6 | `build-draft` phone test failed | Status pill intentionally hides ≤760px; locator resolved but hidden | Assert save state via `.ed-save` title attribute |
| 7 | `release-check` + offline suite would fail | Starter cards (`Script to video`, `Import a song`) are composite-name buttons; `Projects` in menu | `studioButton()` / `openProjectMenu()` in `release-tests/narration.spec.ts` and `offline-tests/shell.spec.ts` |

**Dependency vulnerabilities (19: 4 critical, 9 high)** — `npm audit` evidence:

| Chain | Severity | Exposure | Remediation |
| --- | --- | --- | --- |
| `cross-spawn` | critical | tooling (Windows command injection) | `npm audit fix` |
| `vite`/`vitest`/`tinypool`/`@vitest/mocker` | critical/moderate | dev & test tooling only | vite 5→7, vitest 2→5, plugin-react 4→5 |
| `react-router` 6.x | high | **runtime, shipped in bundle** (open redirect, ReDoS) | react-router-dom 6.30→7.18 |
| `zod` 3.x | high | **runtime** (memory exhaustion on large constrained collections) | zod 3→4 (+ record arity, `PropertyKey` issue paths, zod-4 error copy in tests) |
| `wrangler` 3 chain (`@fastify/busboy`, `undici`, `miniflare`, `ws`, `sharp`) | high | deploy tooling (`npx wrangler deploy`) | wrangler 3→4 |
| `esbuild` (dev-server request injection) | moderate | dev server | vite 7 + agent esbuild bump |

Post-remediation: `npm audit` → **0 vulnerabilities**, `npm run verify` → **exit 0**, CI → green. A `npm audit --audit-level=high` gate was added to `verify.yml` so regressions fail CI instead of waiting for an audit.

---

## C. §30 production-readiness gates

| Gate | Status | Evidence |
| --- | --- | --- |
| 1. Product completeness | **PASS** | Mandatory requirements documented in `docs/redesign-spec.md`, `docs/product-gaps.md`, README; open 🟡 items explicitly tracked (section F), none blocking |
| 2. User journey completeness | **PASS** | Full Playwright suite green in CI (`verify` run 51587050658): create → build → design → export → reload/recover, plus discovery flows (palette, Add menu, assets, diagnostics) |
| 3. Architecture completeness | **PASS + follow-up** | Architecture described across `docs/*`; component/module boundaries enforced by lint + typecheck. Formal ADRs not yet written (F-3) |
| 4. Data integrity | **PASS** | Project schema migrations (`migrate.ts`), portable-bundle round-trips (`projectBundle` tests), recovery e2e (`project-recovery.spec.ts` green), IndexedDB asset-store assertions |
| 5. Security | **PASS + follow-up** | 0 npm vulnerabilities; no hardcoded secrets or `.env` files in repo; COOP/COEP load-bearing headers present in `apps/web/vercel.json` and vite dev/preview config; MIT license. Follow-ups: CSP header, written threat model (F-4) |
| 6. Integration | **PASS** | Agent MCP plugin 29 unit tests; native FFmpeg render parity + SSIM checks green in CI; Vercel preview deploy green |
| 7. Testing | **PASS** | 472 unit tests + e2e + offline + release-voice suites all executed in CI on the audited commit (not claimed — run IDs above) |
| 8. Accessibility | **PASS + limitations** | Semantic roles/tabs/dialogs, keyboard paths, 44px touch targets, a11y-tree e2e assertions. No axe/AT/WCAG conformance pass yet (F-5) |
| 9. Performance | **PASS + limitations** | `docs/export-benchmark.md` exists; production build succeeds with noted >500 kB chunks (three.js, decode codecs — lazy-loaded). No CI perf budget yet (F-6) |
| 10. Reliability | **PASS** | Offline shell tests, cache-eviction honesty test, tab-lock, capability detection/degradation, project recovery — all green |
| 11. Operations | **PASS + limitations** | Deliberate no-telemetry posture (privacy page); Copy-diagnostics support bundle (content-free by unit test); CI failure annotations + trace artifacts. Uptime/alerting N/A for a static local-first app; revisit if a server appears (F-7) |
| 12. Deployment | **PASS** | Reproducible static build; required headers verified in repo config; Vercel preview green. Canonical-domain note: `og:url` says `vidlyrics.app` while the live site is `vidlyric.freegameplay.site` (F-8) |
| 13. Documentation | **PASS + follow-up** | README, 14 docs, support + legal pages, plugin README, AGENTS/CLAUDE. No CHANGELOG or ADR set yet (F-3) |
| 14. Independent audit | **PASS** | This pass — an auditor separate from the implementation work — found and fixed 7 defects, then re-verified via CI |

**No gate is failed. No critical defect is open.** Per §26, no average can override this: the audit closes only because every blocker found was actually fixed and re-proven.

---

## D. §26 engineering maturity scores (applicable categories only)

Scale: 0 not investigated · 1 identified · 2 designed · 3 implemented, under-tested · 4 tested & substantially verified · 5 verified against acceptance criteria.

| Category | Score | Evidence / gap |
| --- | --- | --- |
| Product completeness | 4 | Requirements + gap docs with statuses; guided tour & templates gallery still open |
| Requirements completeness | 4 | Acceptance criteria in redesign-spec; no separate PRD/user-story catalogue |
| User journey completeness | 5 | e2e suites encode the acceptance criteria and pass in CI |
| UI/UX completeness | 4 | Redesign shipped and e2e-covered; device-matrix/visual pass owed (F-5) |
| Frontend completeness | 5 | typecheck + lint + 472 tests + production build + e2e, all green |
| Data integrity (project storage) | 4 | Migrations, bundle round-trips, recovery tested; no fault-injection tests |
| API / integration completeness | 3 | Internal store APIs + MCP (29 tests); no versioned public API by design |
| Business logic completeness | 5 | Timing/render/export/subtitle cores unit-tested; native parity in CI |
| Security maturity | 3 | 0 vulnerabilities, headers, no secrets; CSP + threat model owed (F-4) |
| Privacy maturity | 5 | Local-first by design, no telemetry, privacy page, content-free diagnostics (unit-tested) |
| Accessibility maturity | 3 | Roles/keyboard/touch + tree assertions; no axe/AT conformance evidence |
| Performance maturity | 3 | Benchmarks exist; no CI budget, chunk warnings tracked |
| Reliability maturity | 4 | Offline, recovery, degradation, tab-lock all tested |
| Testing maturity | 4 | Five suites in CI; visual regression missing |
| Infrastructure maturity | 4 | CI (verify + audit gate), Vercel, required headers in repo |
| Deployment maturity | 4 | Reproducible, preview-verified; canonical domain to confirm (F-8) |
| Monitoring maturity | 2 | Deliberate no-telemetry; diagnostics-only; documented trade-off |
| Documentation maturity | 4 | Extensive docs; CHANGELOG/ADRs owed (F-3) |
| Maintainability | 4 | Modular core, enforced lint/type discipline; size budgets owed |
| Domain-specific (video production) | 5 | Render/export/timing verified end-to-end incl. SSIM parity |

**Not applicable (by documented design, not by omission):** backend, database (SQL), authentication, authorization, administration — VidLyrics is a single-user, local-first, no-account, no-server application; the "backend" is the browser. Each N/A has a rationale in `docs/product-gaps.md` (local-first promise).

---

## E. Zero-cost model (§3 / §31)

| Item | Provider | Cost |
| --- | --- | --- |
| Hosting + HTTPS + previews | Vercel Hobby (static) | $0 |
| CI (verify, e2e, offline, release, audit gate) | GitHub Actions | $0 |
| Repository / project management | GitHub | $0 |
| AI inference in product | none — Piper TTS + ONNX run locally, bundled/CC-licensed models | $0 |
| Media/encode | browser WebCodecs + local FFmpeg runner | $0 |
| Analytics/monitoring | none (privacy posture) | $0 |
| Optional custom domain | registrar | ~$10–15/yr (only if the canonical domain is kept) |

**Software total: $0.** No paid dependency was introduced at any point; `npm audit` shows no install requiring payment. Scaling path (if the product ever grows a server): stays on free tiers until usage forces a decision, which would be raised explicitly, never silently.

---

## F. Tracked non-blocking follow-ups

| ID | Item | Source |
| --- | --- | --- |
| F-1 | Visual regression snapshots + device matrix 320–1440px | product-gaps §11 |
| F-2 | First-run guided tour + templates gallery (starter notices shipped) | product-gaps §1 |
| F-3 | CHANGELOG + ADR set (incl. zod4/react-router7/vite7 decision record) | this audit |
| F-4 | CSP header + written threat model | this audit |
| F-5 | axe/AT accessibility conformance pass | product-gaps §8 |
| F-6 | Bundle-size/perf budget in CI | product-gaps §11 |
| F-7 | Revisit observability if a server component is ever added | product-gaps §10 |
| F-8 | Confirm canonical domain (`og:url` vs live URL) | this audit |
| F-9 | Render queue (multi-aspect), i18n, PWA polish, release.yml | product-gaps sequencing |

**Follow-up status (2026-12-24):** F-3 ✅ `CHANGELOG.md` + `docs/adr/0001–0005` · F-4 ✅ CSP on every response + `docs/threat-model.md` · F-6 ✅ bundle budget gate in `npm run verify` (`tools/budget/check-bundle.mjs`) · F-8 ✅ canonical domain = live deployment (`vidlyric.freegameplay.site`; `vidlyrics.app` has no DNS record) · F-9 🟡 `release.yml` shipped, render queue/i18n/PWA polish pending · F-1 🟡 device matrix + touch targets in CI, pixel snapshots pending · F-5 🟡 axe A/AA gate in CI, manual AT pass pending · F-2 pending · F-7 standing (no server component exists).

---

## G. Reproduce the evidence

```sh
npm audit                 # 0 vulnerabilities
npm run verify            # lint + typecheck + the full test suite + agent + app builds
gh pr checks 17           # verify / release-check / Vercel green
```
