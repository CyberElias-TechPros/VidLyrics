import { compileVideoSpec } from '../../../apps/web/src/core/spec/compiler';
import { parseVideoSpecJson, VIDEO_SPEC_VERSION, type VideoSpec } from '../../../apps/web/src/core/spec/schema';
import { VIDEO_TEMPLATES, buildAiSpecPrompt } from '../../../apps/web/src/core/spec/templates';
import { parseLyrics, timingCoverage } from '../../../apps/web/src/core/lyrics/parse';
import { composeDraftCut } from '../../../apps/web/src/core/project/draft';
import { APP_NAME, APP_VERSION, PROJECT_FORMAT_VERSION, createProject } from '../../../apps/web/src/core/project/factory';
import { serialiseSubtitle, SUBTITLE_FORMATS, type SubtitleFormat } from '../../../apps/web/src/core/export/subtitles';
import { AgentToolError, loadProjectFromFile, parseJson, readText, writeTextFile } from './projectIo';
import { summariseProject } from './summary';
import type { Project } from '../../../apps/web/src/core/types';

/**
 * VidLyrics agent tools.
 *
 * One shared tool surface for every AI agent that can speak MCP (Claude,
 * Codex, Cursor, Windsurf, …) or run shell commands. Every handler reuses the
 * studio's own core modules — spec compiler, project migration, lyric parser,
 * subtitle writer — so an agent produces exactly what the app would produce.
 * No network access, no telemetry: tools only read and write local files the
 * user points them at.
 */

export interface AgentToolResult {
  /** JSON-serialisable payload returned to the agent. */
  payload: unknown;
}

export interface AgentTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  handler: (args: Record<string, unknown>) => AgentToolResult | Promise<AgentToolResult>;
}

/* ------------------------------------------------------------------ *
 * Helpers
 * ------------------------------------------------------------------ */

function requireString(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  if (typeof value !== 'string' || value.length === 0) {
    throw new AgentToolError(`"${key}" must be a non-empty string.`);
  }
  return value;
}

function optionalString(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new AgentToolError(`"${key}" must be a string.`);
  return value;
}

function specSummary(spec: VideoSpec): Record<string, unknown> {
  const declaredDuration = spec.scenes.reduce((total, scene) => total + (typeof scene.duration === 'number' ? scene.duration : 0), 0);
  const autoScenes = spec.scenes.filter((scene) => scene.duration === 'auto' || scene.duration === undefined).length;
  return {
    title: spec.title,
    theme: spec.theme ?? null,
    aspect: spec.aspect ?? null,
    fps: spec.fps ?? null,
    scenes: spec.scenes.length,
    scenesWithAutoDuration: autoScenes,
    declaredDurationSeconds: Math.round(declaredDuration * 1000) / 1000,
    hasVoice: Boolean(spec.voice),
    specVersion: spec.version
  };
}

function parseSpecArgument(args: Record<string, unknown>): VideoSpec {
  const raw = typeof args.spec === 'string' ? args.spec : JSON.stringify(args.spec ?? '');
  const parsed = parseVideoSpecJson(raw);
  if (!parsed.ok || !parsed.spec) {
    const issues = parsed.issues.map((issue) => `${issue.path}: ${issue.message}`).join('\n');
    throw new AgentToolError(`Spec validation failed:\n${issues}`);
  }
  return parsed.spec;
}

/* ------------------------------------------------------------------ *
 * Tools
 * ------------------------------------------------------------------ */

export const AGENT_TOOLS: AgentTool[] = [
  {
    name: 'vidlyrics_info',
    description:
      'Describe the VidLyrics studio: app version, project format version, supported spec version, subtitle formats, creation entry points and workflow stages. Call this first when orienting in an unfamiliar VidLyrics repository or project.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: () => ({
      payload: {
        app: APP_NAME,
        appVersion: APP_VERSION,
        projectFormatVersion: PROJECT_FORMAT_VERSION,
        videoSpecVersion: VIDEO_SPEC_VERSION,
        localFirst: true,
        networkRequired: false,
        creationPaths: ['music video (song + lyrics)', 'script video', 'storyboard', 'video as code'],
        workflowStages: ['create', 'timing', 'design', 'preview', 'export'],
        interfaceModes: ['beginner', 'pro', 'advanced'],
        subtitleFormats: SUBTITLE_FORMATS.map((format) => ({ id: format.id, extension: format.extension, label: format.label })),
        projectExtensions: ['.vidlyricsproject', '.json (vidlyrics.project)', '.vidlyricsbundle (archive)']
      }
    })
  },
  {
    name: 'vidlyrics_list_templates',
    description: 'List the built-in Video-as-Code templates with their ids, names and blurbs. Use vidlyrics_get_template to fetch a full spec.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: () => ({
      payload: VIDEO_TEMPLATES.map((template) => ({
        id: template.id,
        name: template.name,
        badge: template.badge,
        blurb: template.blurb
      }))
    })
  },
  {
    name: 'vidlyrics_get_template',
    description: 'Fetch the complete JSON specification of a built-in Video-as-Code template by id.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Template id from vidlyrics_list_templates' } },
      required: ['id'],
      additionalProperties: false
    },
    handler: (args) => {
      const id = requireString(args, 'id');
      const template = VIDEO_TEMPLATES.find((item) => item.id === id);
      if (!template) {
        throw new AgentToolError(`Unknown template "${id}". Available: ${VIDEO_TEMPLATES.map((item) => item.id).join(', ')}`);
      }
      return { payload: { id: template.id, name: template.name, spec: template.spec } };
    }
  },
  {
    name: 'vidlyrics_parse_spec',
    description:
      'Validate a VidLyrics video specification (JSON, "vidlyrics.spec"). Returns readable issues when invalid, or a scene/duration summary when valid. Does not modify anything.',
    inputSchema: {
      type: 'object',
      properties: {
        spec: { type: 'string', description: 'Raw spec JSON text (markdown fences are tolerated)' }
      },
      required: ['spec'],
      additionalProperties: false
    },
    handler: (args) => {
      const raw = requireString(args, 'spec');
      const parsed = parseVideoSpecJson(raw);
      if (!parsed.ok || !parsed.spec) {
        return {
          payload: {
            ok: false,
            issues: parsed.issues,
            hint: 'Fetch vidlyrics_spec_prompt for the full spec format, or vidlyrics_get_template for a working example.'
          }
        };
      }
      return { payload: { ok: true, issues: [], summary: specSummary(parsed.spec) } };
    }
  },
  {
    name: 'vidlyrics_compile_spec',
    description:
      'Compile a VidLyrics video specification into a full project (same compiler the studio uses). Optionally write the project JSON to disk so it can be opened in VidLyrics or passed to vidlyrics_export_subtitles.',
    inputSchema: {
      type: 'object',
      properties: {
        spec: { type: 'string', description: 'Raw spec JSON text' },
        title: { type: 'string', description: 'Optional project title override' },
        outPath: { type: 'string', description: 'Optional file path to write the compiled project JSON' }
      },
      required: ['spec'],
      additionalProperties: false
    },
    handler: (args) => {
      const spec = parseSpecArgument(args);
      const project = compileVideoSpec(spec);
      const title = optionalString(args, 'title');
      const finalProject = title ? { ...project, meta: { ...project.meta, title } } : project;
      const outPath = optionalString(args, 'outPath');
      const written = outPath ? writeTextFile(outPath, `${JSON.stringify({ kind: 'vidlyrics.project', project: finalProject }, null, 2)}\n`) : null;
      return { payload: { ok: true, project: summariseProject(finalProject), writtenTo: written } };
    }
  },
  {
    name: 'vidlyrics_build_script_project',
    description:
      'Turn a written script into a timed VidLyrics project using the studio\'s script-to-scenes splitter (sentences become scenes). Optionally write the project JSON to disk. Narration and audio are added later in the app.',
    inputSchema: {
      type: 'object',
      properties: {
        script: { type: 'string', description: 'Plain script text; each sentence becomes a scene' },
        title: { type: 'string', description: 'Project title' },
        outPath: { type: 'string', description: 'Optional file path to write the project JSON' }
      },
      required: ['script'],
      additionalProperties: false
    },
    handler: (args) => {
      const script = requireString(args, 'script');
      const title = optionalString(args, 'title');
      const base = createProject(title ? { title } : {});
      let project: Project;
      try {
        project = composeDraftCut(base, { kind: 'script', text: script, narrate: false });
      } catch (error) {
        throw new AgentToolError(error instanceof Error ? error.message : String(error));
      }
      const outPath = optionalString(args, 'outPath');
      const written = outPath ? writeTextFile(outPath, `${JSON.stringify({ kind: 'vidlyrics.project', project }, null, 2)}\n`) : null;
      return { payload: { ok: true, project: summariseProject(project), writtenTo: written } };
    }
  },
  {
    name: 'vidlyrics_parse_lyrics',
    description:
      'Parse lyrics or subtitle text (LRC, SRT, VTT, ASS, timed JSON or plain text) exactly like the studio importer: reports detected format, line count, timing coverage and warnings.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Raw lyrics or subtitle file contents' },
        fileName: { type: 'string', description: 'File name used for format detection (e.g. song.lrc, captions.srt)' }
      },
      required: ['text'],
      additionalProperties: false
    },
    handler: (args) => {
      const text = requireString(args, 'text');
      const fileName = optionalString(args, 'fileName') ?? 'lyrics.txt';
      const parsed = parseLyrics(text, fileName);
      return {
        payload: {
          format: parsed.format,
          lines: parsed.lines.length,
          timedLines: parsed.lines.filter((line) => line.start !== null).length,
          timingCoverage: Math.round(timingCoverage(parsed) * 100) / 100,
          warnings: parsed.warnings,
          preview: parsed.lines.slice(0, 5).map((line) => ({
            text: line.text,
            start: line.start,
            end: line.end
          }))
        }
      };
    }
  },
  {
    name: 'vidlyrics_summarize_project',
    description:
      'Read a VidLyrics project JSON file and return a compact summary (scenes, duration, audio, voiceover, design, export settings) plus any migration notes. Older project formats are migrated through the same pipeline the app uses.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: 'Path to a project JSON file' } },
      required: ['path'],
      additionalProperties: false
    },
    handler: (args) => {
      const path = requireString(args, 'path');
      const { project, report } = loadProjectFromFile(path);
      return {
        payload: {
          path,
          summary: summariseProject(project, {
            fromVersion: report.fromVersion,
            steps: report.steps,
            defaultsFilledFields: report.defaultsFilled
          })
        }
      };
    }
  },
  {
    name: 'vidlyrics_export_subtitles',
    description:
      'Export a VidLyrics project file as subtitles or lyrics: srt, vtt, lrc, enhanced-lrc, ass, txt or timed json. Returns the text, or writes it to disk when outPath is given.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Path to a project JSON file' },
        format: { type: 'string', enum: SUBTITLE_FORMATS.map((format) => format.id), description: 'Output format' },
        outPath: { type: 'string', description: 'Optional file path to write the result' }
      },
      required: ['path', 'format'],
      additionalProperties: false
    },
    handler: (args) => {
      const path = requireString(args, 'path');
      const format = requireString(args, 'format') as SubtitleFormat;
      if (!SUBTITLE_FORMATS.some((item) => item.id === format)) {
        throw new AgentToolError(`Unknown subtitle format "${format}". Use one of: ${SUBTITLE_FORMATS.map((item) => item.id).join(', ')}`);
      }
      const { project } = loadProjectFromFile(path);
      const text = serialiseSubtitle(project, format, {
        title: project.meta.title || undefined,
        artist: project.meta.artist || undefined
      });
      const outPath = optionalString(args, 'outPath');
      const written = outPath ? writeTextFile(outPath, text) : null;
      return {
        payload: {
          format,
          characters: text.length,
          writtenTo: written,
          text: written ? undefined : text
        }
      };
    }
  },
  {
    name: 'vidlyrics_spec_prompt',
    description:
      'Return the canonical instructions for authoring a valid VidLyrics video specification as an AI assistant. Use this before writing a spec from a script or topic.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: () => ({ payload: { prompt: buildAiSpecPrompt() } })
  },
  {
    name: 'vidlyrics_validate_project',
    description:
      'Validate a project JSON file without summarising it: reports whether it loads, its format version and any migration steps. Returns ok: false with the reason when the file is not a loadable VidLyrics project.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: 'Path to a project JSON file' } },
      required: ['path'],
      additionalProperties: false
    },
    handler: (args) => {
      const path = requireString(args, 'path');
      try {
        const { project, report } = loadProjectFromFile(path);
        return {
          payload: {
            ok: true,
            formatVersion: project.formatVersion,
            migratedFrom: report.fromVersion,
            migrationSteps: report.steps,
            scenes: project.lyrics.lines.length
          }
        };
      } catch (error) {
        return { payload: { ok: false, error: error instanceof Error ? error.message : String(error) } };
      }
    }
  }
];

/** Look up a tool by name (used by the MCP layer and the CLI). */
export function findTool(name: string): AgentTool | undefined {
  return AGENT_TOOLS.find((tool) => tool.name === name);
}

/** Execute a tool against a specific tool list and serialise its payload. */
export async function executeTool(tools: AgentTool[], name: string, args: Record<string, unknown> = {}): Promise<string> {
  const tool = tools.find((item) => item.name === name);
  if (!tool) {
    throw new AgentToolError(`Unknown tool "${name}". Available: ${tools.map((item) => item.name).join(', ')}`);
  }
  const result = await tool.handler(args ?? {});
  return JSON.stringify(result.payload, null, 2);
}

/** Run a built-in tool and JSON-stringify its payload for transport. */
export function runTool(name: string, args: Record<string, unknown> = {}): Promise<string> {
  return executeTool(AGENT_TOOLS, name, args);
}

export { parseJson };
