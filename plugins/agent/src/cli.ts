import { AGENT_TOOLS, runTool } from './tools';
import { AgentToolError, readTextFile } from './projectIo';
import { runStdioServer } from './stdio';

/**
 * `vidlyrics-agent` command line.
 *
 * Every subcommand maps 1:1 onto an MCP tool so agents that cannot speak MCP
 * (plain shell agents, CI scripts, curl-style automations) get the exact same
 * behaviour and the exact same validation as MCP clients. Output is JSON on
 * stdout; errors are JSON on stderr with exit code 1.
 */

const HELP = `vidlyrics-agent — drive VidLyrics projects from the command line

Usage:
  vidlyrics-agent <command> [options]

Commands:
  info                                   App, format and workflow metadata (MCP: vidlyrics_info)
  templates                              List Video-as-Code templates (vidlyrics_list_templates)
  template <id>                          Print one template spec as JSON (vidlyrics_get_template)
  validate <spec.json | ->               Validate a video spec (vidlyrics_parse_spec)
  compile <spec.json | -> [-o out.json]  Compile a spec into a project (vidlyrics_compile_spec)
  compile-video <spec.json | -> [--base project.json] [-o out.json] [--title t]
                                         Compile onto an existing project (vidlyrics_compile_video_spec)
  script <script.txt | -> [-o out.json]  Build a project from a script (vidlyrics_build_script_project)
  lyrics <file | ->                      Parse lyrics/subtitles (vidlyrics_parse_lyrics)
  summarize <project.json>               Summarise a project file (vidlyrics_summarize_project)
  validate-project <project.json>        Validate a project file (vidlyrics_validate_project)
  subtitles <project.json> --format srt [--out file]
                                         Export subtitles (vidlyrics_export_subtitles)
  render <project.json> <out.mp4> [assets…]
                                         Render with native FFmpeg (vidlyrics_render)
  apply-spec <project.json> <spec.json | -> [--title t]
                                         Apply a spec to an existing project (vidlyrics_apply_spec)
  set-timing <project.json> <sceneId> --start <ms> --end <ms>
                                         Re-time one scene (vidlyrics_set_scene_timing)
  prompt                                 Print the AI spec-authoring prompt (vidlyrics_spec_prompt)
  tools                                  List all tools (name + description)
  mcp                                    Run the MCP server on stdio
  help                                   Show this help

Use "-" as a file path to read the document from stdin.
Exit codes: 0 success, 1 error. Output is JSON (except help and prompt).
`;

interface ParsedArgs {
  positional: string[];
  flags: Record<string, string | boolean>;
}

function parseArgs(argv: string[]): ParsedArgs {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]!;
    // Long flags (--out) and single-letter short flags (-o). A bare "-" is
    // the stdin marker and stays positional.
    const isLong = token.startsWith('--');
    const isShort = !isLong && token.startsWith('-') && token.length > 1;
    if (isLong || isShort) {
      const [key, inline] = (isLong ? token.slice(2) : token.slice(1)).split('=');
      const next = inline !== undefined ? inline : argv[index + 1];
      if (inline === undefined && next !== undefined && !next.startsWith('-')) {
        flags[key!] = next;
        index += 1;
      } else {
        flags[key!] = inline ?? true;
      }
    } else {
      positional.push(token);
    }
  }
  return { positional, flags };
}

function readStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => { data += chunk; });
    process.stdin.on('end', () => resolve(data));
    process.stdin.on('error', reject);
  });
}

function printJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function fail(message: string): never {
  process.stderr.write(`${JSON.stringify({ ok: false, error: message }, null, 2)}\n`);
  process.exit(1);
}

async function toolByCliName(name: string, args: Record<string, unknown>): Promise<void> {
  printJson(JSON.parse(await runTool(name, args)));
}

export async function main(argv: string[]): Promise<void> {
  const { positional, flags } = parseArgs(argv);
  const command = positional[0] ?? 'help';

  try {
    switch (command) {
      case 'help':
      case '--help':
      case '-h':
        process.stdout.write(HELP);
        return;
      case 'info':
        await toolByCliName('vidlyrics_info', {});
        return;
      case 'templates':
        await toolByCliName('vidlyrics_list_templates', {});
        return;
      case 'template':
        await toolByCliName('vidlyrics_get_template', { id: positional[1] });
        return;
      case 'validate': {
        const path = positional[1];
        if (!path) fail('validate requires a spec file path (or "-" for stdin).');
        const spec = path === '-' ? await readStdin() : readTextFile(path);
        await toolByCliName('vidlyrics_parse_spec', { spec });
        return;
      }
      case 'compile': {
        const path = positional[1];
        if (!path) fail('compile requires a spec file path (or "-" for stdin).');
        const spec = path === '-' ? await readStdin() : readTextFile(path);
        const args: Record<string, unknown> = { spec };
        if (typeof flags.o === 'string') args.outPath = flags.o;
        if (typeof flags.out === 'string') args.outPath = flags.out;
        if (typeof flags.title === 'string') args.title = flags.title;
        await toolByCliName('vidlyrics_compile_spec', args);
        return;
      }
      case 'compile-video': {
        const path = positional[1];
        if (!path) fail('compile-video requires a spec file path (or "-" for stdin).');
        const spec = path === '-' ? await readStdin() : readTextFile(path);
        const args: Record<string, unknown> = { spec };
        if (typeof flags.base === 'string') args.baseProject = flags.base;
        if (typeof flags.o === 'string') args.outPath = flags.o;
        if (typeof flags.out === 'string') args.outPath = flags.out;
        if (typeof flags.title === 'string') args.title = flags.title;
        await toolByCliName('vidlyrics_compile_video_spec', args);
        return;
      }
      case 'script': {
        const path = positional[1];
        if (!path) fail('script requires a script file path (or "-" for stdin).');
        const script = path === '-' ? await readStdin() : readTextFile(path);
        const args: Record<string, unknown> = { script };
        if (typeof flags.o === 'string') args.outPath = flags.o;
        if (typeof flags.out === 'string') args.outPath = flags.out;
        if (typeof flags.title === 'string') args.title = flags.title;
        await toolByCliName('vidlyrics_build_script_project', args);
        return;
      }
      case 'lyrics': {
        const path = positional[1];
        if (!path) fail('lyrics requires a file path (or "-" for stdin).');
        const text = path === '-' ? await readStdin() : readTextFile(path);
        const args: Record<string, unknown> = { text };
        if (path !== '-') args.fileName = path;
        if (typeof flags.file === 'string') args.fileName = flags.file;
        await toolByCliName('vidlyrics_parse_lyrics', args);
        return;
      }
      case 'summarize':
      case 'summarise': {
        const path = positional[1];
        if (!path) fail('summarize requires a project file path.');
        await toolByCliName('vidlyrics_summarize_project', { path });
        return;
      }
      case 'validate-project': {
        const path = positional[1];
        if (!path) fail('validate-project requires a project file path.');
        await toolByCliName('vidlyrics_validate_project', { path });
        return;
      }
      case 'subtitles': {
        const path = positional[1];
        if (!path) fail('subtitles requires a project file path.');
        const format = typeof flags.format === 'string' ? flags.format : undefined;
        if (!format) fail('subtitles requires --format (srt, vtt, lrc, enhanced-lrc, ass, txt, json).');
        const args: Record<string, unknown> = { path, format };
        if (typeof flags.out === 'string') args.outPath = flags.out;
        await toolByCliName('vidlyrics_export_subtitles', args);
        return;
      }
      case 'prompt':
        await toolByCliName('vidlyrics_spec_prompt', {});
        return;
      case 'render': {
        const projectPath = positional[1];
        const output = positional[2];
        if (!projectPath || !output) fail('render requires <project.json> <output.mp4> [assets…].');
        const args: Record<string, unknown> = { project: projectPath, output };
        if (positional.length > 3) args.assets = positional.slice(3);
        if (typeof flags.timeout === 'string') args.timeoutSeconds = Number(flags.timeout);
        await toolByCliName('vidlyrics_render', args);
        return;
      }
      case 'apply-spec': {
        const projectPath = positional[1];
        const specPath = positional[2];
        if (!projectPath || !specPath) fail('apply-spec requires <project.json> <spec.json | ->.');
        const spec = specPath === '-' ? await readStdin() : readTextFile(specPath);
        const args: Record<string, unknown> = { path: projectPath, spec };
        if (typeof flags.title === 'string') args.title = flags.title;
        await toolByCliName('vidlyrics_apply_spec', args);
        return;
      }
      case 'set-timing': {
        const projectPath = positional[1];
        const sceneId = positional[2];
        if (!projectPath || !sceneId) fail('set-timing requires <project.json> <sceneId> --start <ms> --end <ms>.');
        if (typeof flags.start !== 'string' || typeof flags.end !== 'string') {
          fail('set-timing requires --start <ms> and --end <ms>.');
        }
        const start = Number(flags.start);
        const end = Number(flags.end);
        if (!Number.isFinite(start) || !Number.isFinite(end)) {
          fail('set-timing --start and --end must be numbers (milliseconds).');
        }
        await toolByCliName('vidlyrics_set_scene_timing', { path: projectPath, sceneId, startMs: start, endMs: end });
        return;
      }
      case 'tools':
        printJson(AGENT_TOOLS.map((tool) => ({ name: tool.name, description: tool.description })));
        return;
      case 'mcp':
        await runStdioServer();
        return;
      default:
        fail(`Unknown command "${command}". Run "vidlyrics-agent help".`);
    }
  } catch (error) {
    fail(error instanceof AgentToolError || error instanceof Error ? error.message : String(error));
  }
}

void main(process.argv.slice(2));
