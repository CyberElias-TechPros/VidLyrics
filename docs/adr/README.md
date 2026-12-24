# Architecture Decision Records

Short, durable records of the decisions that shape VidLyrics. Format follows
[Michael Nygard's ADR](https://adr.github.net/): Status, Context, Decision,
Consequences. When a decision is reversed or superseded, the old ADR stays and
a new one links back.

| ADR | Decision | Status |
| --- | --- | --- |
| [0001](0001-local-first-architecture.md) | Local-first architecture: no application backend | Accepted |
| [0002](0002-dependency-major-upgrades.md) | Take the dependency major upgrades together (zod 4, react-router 7, vite 7, vitest 5, wrangler 4) | Accepted |
| [0003](0003-native-ffmpeg-render.md) | Native FFmpeg render pipeline alongside the in-browser exporter | Accepted |
| [0004](0004-agent-shared-tool-surface.md) | One shared tool surface for MCP and the agent CLI | Accepted |
| [0005](0005-csp-header.md) | Content-Security-Policy on every response | Accepted |
