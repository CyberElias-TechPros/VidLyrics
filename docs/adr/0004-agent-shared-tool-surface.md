# ADR-0004: One shared tool surface for MCP and the agent CLI

- **Status:** Accepted
- **Date:** 2026-12-24

## Context

AI agents need to drive VidLyrics (create, validate, transform, render
projects). Agents arrive over different transports — MCP clients (Claude,
Cursor, …) and plain shell (CI scripts, headless agents). Duplicating tool
logic per transport would let behaviour drift.

## Decision

Define every capability **once** as an entry in `AGENT_TOOLS`
(`plugins/agent/src/tools.ts`) — name, description, JSON schema, handler —
and serve that single array from:

- `mcpServer.ts` (stdio JSON-RPC: `initialize`, `tools/list`, `tools/call`),
- the `vidlyrics-agent` CLI (each subcommand maps 1:1 onto one tool),
- tests (`tests/tools.test.ts` exercises the same handlers the transports run).

Handlers reuse the studio's own core modules (spec compiler, project
migration, schema validation, lyric parser, subtitle writer, word
interpolation) so an agent produces exactly what the app would produce. The
plugin never invents a second project reader or writer.

## Consequences

- ✅ Adding a tool once makes it available to every transport and the CLI help.
- ✅ Parity is testable: MCP session tests and tool tests share one surface.
- ❌ Handlers must stay transport-agnostic (no request objects, no session
  state) — payloads are plain JSON-serialisable data.
- ❌ CLI argument mapping (flags → tool args) is hand-written per subcommand
  and must be updated when a tool's schema changes.
