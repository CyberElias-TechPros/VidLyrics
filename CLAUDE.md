# CLAUDE.md

See [AGENTS.md](./AGENTS.md) for full repository instructions — commands, architecture map, hard rules and UI conventions.

Quick version:

- `npm run verify` before claiming work is done (lint + typecheck + unit tests + agent build + app build).
- Domain logic lives in `apps/web/src/core/` and must stay browser-free and shared — never fork it into UI or plugins.
- Project format changes need migrations + tests; old project files must keep opening.
- For AI-agent integration work, see `plugins/agent/README.md` (MCP server + `vidlyrics-agent` CLI).
