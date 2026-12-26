# VidLyrics Agent Plugin

One tool surface that lets **any AI agent** create, validate and transform VidLyrics projects:

- **MCP server** (`plugins/agent/dist/mcp.mjs`) — for Claude (Code/Desktop), OpenAI Codex, Cursor, Windsurf, Cline, Zed, and every other Model Context Protocol client.
- **CLI** (`vidlyrics-agent`) — for shell-driven agents, CI scripts and anything that can run a command.

Both are thin wrappers over the **same core the studio uses** (`apps/web/src/core`): the Video-as-Code compiler, the project migration pipeline, the lyric importer and the subtitle writer. An agent therefore produces exactly what the app would produce — same project format, same validation, same compatibility guarantees.

**Local-first:** no network access, no telemetry. Tools only read and write the files you point them at.

## Install / build

```bash
npm install          # workspaces link the plugin; prepare builds dist/
npm run build:agent # or rebuild manually at any time
```

The bundle (`plugins/agent/dist/*.mjs`) is self-contained: the VidLyrics core and zod are inlined, so `dist/` runs anywhere Node 20+ exists.

## Connect an MCP client

### Claude Code (project scope)

This repository ships a `.mcp.json`, so Claude Code picks the server up automatically after `npm run build:agent`. To add it manually:

```bash
claude mcp add vidlyrics -- node /absolute/path/to/VidLyrics/plugins/agent/dist/mcp.mjs
```

### Claude Desktop

Add to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "vidlyrics": {
      "command": "node",
      "args": ["/absolute/path/to/VidLyrics/plugins/agent/dist/mcp.mjs"]
    }
  }
}
```

### OpenAI Codex CLI

Add to `~/.codex/config.toml`:

```toml
[mcp_servers.vidlyrics]
command = "node"
args = ["/absolute/path/to/VidLyrics/plugins/agent/dist/mcp.mjs"]
```

### Cursor / Windsurf / Cline

Add an MCP server with command `node` and the argument `plugins/agent/dist/mcp.mjs` (absolute path) in the editor's MCP settings.

### Any other MCP client

Stdio transport, newline-delimited JSON-RPC 2.0, protocol `2024-11-05`. Run `node plugins/agent/dist/mcp.mjs`.

## CLI usage

```bash
npm run agent -- help                 # all commands
npm run agent -- info                 # versions, formats, workflow stages
npm run agent -- templates            # Video-as-Code templates
npm run agent -- prompt               # canonical AI spec-authoring prompt
npm run agent -- validate spec.json   # validate a video spec
npm run agent -- compile spec.json -o project.json
npm run agent -- script script.txt -o project.json --title "My video"
npm run agent -- lyrics song.srt      # parse lyrics/subtitles
npm run agent -- summarize project.json
npm run agent -- subtitles project.json --format srt --out captions.srt
```

Use `-` to read a document from stdin. Output is JSON on stdout; errors are JSON on stderr with exit code 1.

After `npm install`, the `vidlyrics-agent` bin is also linked into `node_modules/.bin/`.

## Tools (MCP)

| Tool | Purpose |
| --- | --- |
| `vidlyrics_info` | App/format versions, workflow stages, subtitle formats |
| `vidlyrics_list_templates` | Built-in Video-as-Code templates |
| `vidlyrics_get_template` | Full spec JSON for a template |
| `vidlyrics_parse_spec` | Validate a `vidlyrics.spec` with readable issues |
| `vidlyrics_compile_spec` | Compile a spec → project (optionally write to disk) |
| `vidlyrics_compile_video_spec` | Compile a spec onto an existing project (identity/audio/voiceover preserved, non-destructive) |
| `vidlyrics_build_script_project` | Script → timed scenes → project file |
| `vidlyrics_parse_lyrics` | Parse LRC/SRT/VTT/ASS/TXT like the studio importer |
| `vidlyrics_summarize_project` | Compact project summary + migration notes |
| `vidlyrics_validate_project` | Project file validation only |
| `vidlyrics_export_subtitles` | Project → SRT/VTT/LRC/ASS/TXT/timed JSON |
| `vidlyrics_spec_prompt` | Canonical spec-authoring instructions |
| `vidlyrics_apply_spec` | Apply a spec onto an existing project file (id/audio/voiceover preserved) |
| `vidlyrics_set_scene_timing` | Re-time one scene with word-cue re-interpolation and overlap warnings |
| `vidlyrics_add_model` | Add a 3D model (GLB/GLTF) placement to a scene — the bridge that consumes `.glb` assets from 3D pipelines (Forma/Sculta, Hullyeah, BoneDry, Jolteon) |
| `vidlyrics_render` | Render an MP4 with the native FFmpeg pipeline (same presets as in-app export) |

Typical agent flow:

1. `vidlyrics_info` → understand formats.
2. `vidlyrics_spec_prompt` (or `vidlyrics_get_template`) → learn the spec format.
3. Author a spec from the user's script → `vidlyrics_parse_spec` until clean.
4. `vidlyrics_compile_spec` with `outPath` → a project file the studio can open (Open project).
5. Refine with `vidlyrics_apply_spec` / `vidlyrics_set_scene_timing` / `vidlyrics_add_model` (for 3D: point `assetId` at a GLB produced by a 3D pipeline), then either the user exports in the app or the agent runs `vidlyrics_render` for the final MP4.

Or skip specs entirely: `vidlyrics_build_script_project` turns plain text into a ready project.

## Development

```bash
npm run typecheck --workspace @vidlyrics/agent   # tsc over src + tests
npx vitest run plugins/agent                     # 44 unit tests
npm run build:agent                              # esbuild bundle
```

- `src/tools.ts` — tool definitions/handlers (shared with the CLI).
- `src/mcpServer.ts` — pure MCP session (message in → responses out), unit-tested without spawning processes.
- `src/stdio.ts` / `src/mcp.ts` — stdio transport entry.
- `src/cli.ts` — CLI entry; every subcommand maps 1:1 to a tool.

Project JSON written by tools is the standard `{ "kind": "vidlyrics.project", "project": … }` envelope the studio's Open project and migration pipeline already accepts. Nothing in the app changes because this plugin exists.
