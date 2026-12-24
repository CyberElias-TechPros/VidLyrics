# ADR-0002: Take the dependency major upgrades together

- **Status:** Accepted
- **Date:** 2026-12-24

## Context

`npm audit` reported 19 vulnerabilities (4 critical, 9 high, 4 moderate), most
fixable only via major upgrades: `zod` 3→4, `react-router-dom` 6→7,
`vite` 5→7, `vitest` 2→5, `wrangler` 3→4, `@vitejs/plugin-react` 4→5.
Taking them one at a time would mean repeated breakage cycles across a small
codebase whose tests, build and CI were already green.

## Decision

Upgrade all six majors in **one remediation pass**, with the code changes each
requires (zod v4 error shapes and `z.record` signatures, react-router v7
typing, vite/vitest config updates, wrangler v4 command/config changes), then
lock the result behind a CI gate: `npm audit --audit-level=high` runs after
`npm ci` in `verify.yml`, so the state cannot regress silently.

## Consequences

- ✅ Audit went 19 → 0 in a single verified pass; CI now fails on high/critical
  advisories reaching the lockfile.
- ✅ One migration instead of six; typecheck + full test suite (484 tests) and
  both builds prove parity.
- ❌ A future advisory in a major that is not yet released may require another
  grouped pass; the gate will surface it.
- The decision record exists because the upgrade touched public error shapes
  (zod) and routing behaviour (react-router) beyond simple version bumps.
