import { build } from 'esbuild';

/**
 * Bundle the agent plugin into self-contained Node ESM files.
 *
 * The bundle inlines the VidLyrics core (spec compiler, project migration,
 * lyric parser, subtitle writer) and zod, so `dist/` runs anywhere Node 20+
 * exists — no workspace resolution, no TypeScript loader, no network.
 */
await build({
  entryPoints: {
    cli: 'src/cli.ts',
    mcp: 'src/mcp.ts'
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  outdir: 'dist',
  outExtension: { '.js': '.mjs' },
  sourcemap: true,
  logLevel: 'info',
  banner: {
    // Some transitive CJS deps still reach for require() inside ESM output.
    js: "import { createRequire as __vidlyricsCreateRequire } from 'module';\nconst require = __vidlyricsCreateRequire(import.meta.url);"
  }
});
