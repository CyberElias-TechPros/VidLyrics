import { execFile, spawnSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compileVideoSpec } from '../../../apps/web/src/core/spec/compiler';
import { parseVideoSpecJson, VIDEO_SPEC_VERSION, type VideoSpec } from '../../../apps/web/src/core/spec/schema';
import { VIDEO_TEMPLATES, buildAiSpecPrompt } from '../../../apps/web/src/core/spec/templates';
import { parseLyrics, timingCoverage } from '../../../apps/web/src/core/lyrics/parse';
import { composeDraftCut } from '../../../apps/web/src/core/project/draft';
import { APP_NAME, APP_VERSION, PROJECT_FORMAT_VERSION, createProject } from '../../../apps/web/src/core/project/factory';
import { validateProject } from '../../../apps/web/src/core/project/schema';
import { interpolateWords } from '../../../apps/web/src/core/timing/distribute';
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

function requireNumber(args: Record<string, unknown>, key: string): number {
  const value = args[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new AgentToolError(`"${key}" must be a finite number.`);
  }
  return value;
}

function requireStringList(args: Record<string, unknown>, key: string): string[] | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string' || entry.length === 0)) {
    throw new AgentToolError(`"${key}" must be an array of non-empty strings.`);
  }
  return value as string[];
}

/** Envelope every project file uses: `{ kind: 'vidlyrics.project', project }`. */
function projectFileJson(project: Project): string {
  return `${JSON.stringify({ kind: 'vidlyrics.project', project }, null, 2)}\n`;
}

/**
 * Run a project through the studio's own schema validation before writing it
 * back to disk, so an agent can never persist a file the app would refuse.
 */
function assertValidProject(project: Project, context: string): Project {
  const result = validateProject(project);
  if (!result.ok || !result.data) {
    const detail = result.issues
      .slice(0, 8)
      .map((issue) => `${issue.path || '/'}: ${issue.message}`)
      .join('\n');
    throw new AgentToolError(`${context} failed project validation:\n${detail || 'unknown issues'}`);
  }
  return result.data;
}

interface RenderProcessError extends Error {
  code?: number | string;
  killed?: boolean;
  stderr?: string;
}

function runRenderProcess(runner: string, projectPath: string, output: string, assets: string[], timeoutSeconds: number): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(
      'node',
      [runner, projectPath, output, ...assets],
      { timeout: Math.round(timeoutSeconds * 1000), maxBuffer: 8 * 1024 * 1024, env: process.env },
      (error, _stdout, stderr) => {
        if (!error) {
          resolve();
          return;
        }
        (error as RenderProcessError).stderr = typeof stderr === 'string' ? stderr : String(stderr ?? '');
        reject(error);
      }
    );
  });
}

function renderToolError(error: unknown, timeoutSeconds: number): AgentToolError {
  const failure = error as RenderProcessError;
  const stderr = (failure.stderr ?? '').trim();
  const tail = stderr.slice(-1500);
  if (failure.killed) {
    return new AgentToolError(
      `Render timed out after ${timeoutSeconds}s — raise "timeoutSeconds" (max 1800) for longer videos.${tail ? `\n${tail}` : ''}`
    );
  }
  const hints: string[] = [];
  if (/chromium|playwright/i.test(stderr)) {
    hints.push('Playwright Chromium is missing — run `npx playwright install chromium` or set CHROMIUM_PATH to a Chrome binary.');
  }
  if (/ffmpeg/i.test(stderr)) {
    hints.push('FFmpeg failed — check the installation or set FFMPEG_PATH.');
  }
  hints.push('Setup details: tools/native-render/README.md.');
  const exit = typeof failure.code === 'number' ? `exit code ${failure.code}` : String(failure.message);
  return new AgentToolError(`Native render failed (${exit}).\n${tail || failure.message}\n${hints.join('\n')}`);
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
    name: 'vidlyrics_compile_video_spec',
    description:
      'Compile a video specification into a project like vidlyrics_compile_spec, but optionally ONTO an existing project file (baseProject): project id, creation date, audio track and voiceover are preserved while lyrics, design and export come from the spec. Non-destructive — writes a new file (outPath) and never modifies the base; use vidlyrics_apply_spec to update a project file in place.',
    inputSchema: {
      type: 'object',
      properties: {
        spec: { type: 'string', description: 'Raw spec JSON text' },
        baseProject: { type: 'string', description: 'Path to an existing project file to compile onto (identity/audio/voiceover preserved)' },
        title: { type: 'string', description: 'Optional project title override' },
        outPath: { type: 'string', description: 'Optional file path to write the compiled project JSON' }
      },
      required: ['spec'],
      additionalProperties: false
    },
    handler: (args) => {
      const spec = parseSpecArgument(args);
      const basePath = optionalString(args, 'baseProject');
      const base = basePath ? loadProjectFromFile(basePath).project : undefined;
      const compiled = compileVideoSpec(spec, base ? { baseProject: base } : {});
      const title = optionalString(args, 'title');
      const project = title ? { ...compiled, meta: { ...compiled.meta, title } } : compiled;
      assertValidProject(project, 'Compiled project');
      const outPath = optionalString(args, 'outPath');
      const written = outPath ? writeTextFile(outPath, projectFileJson(project)) : null;
      return {
        payload: {
          ok: true,
          project: summariseProject(project),
          writtenTo: written,
          preserved: base
            ? {
                id: base.id === project.id,
                createdAt: base.createdAt === project.createdAt,
                audio: base.audio != null && project.audio != null && project.audio.assetId === base.audio.assetId,
                voiceover: Boolean(base.voiceover) && Boolean(project.voiceover)
              }
            : null
        }
      };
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
  },
  {
    name: 'vidlyrics_apply_spec',
    description:
      'Apply a video specification onto an existing project file — the file-level equivalent of the studio\'s "Apply video spec" command. Scenes, design and export settings come from the spec while project id, creation date, audio track and voiceover are preserved (the app flags stale narration afterwards). Validates the result through the studio schema and rewrites the file in place.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Path to the project JSON file to update' },
        spec: { type: 'string', description: 'Raw spec JSON text (a spec object is also accepted)' },
        title: { type: 'string', description: 'Optional title override (wins over spec.title)' }
      },
      required: ['path', 'spec'],
      additionalProperties: false
    },
    handler: (args) => {
      const path = requireString(args, 'path');
      const title = optionalString(args, 'title');
      let spec = parseSpecArgument(args);
      if (title) spec = { ...spec, title };
      const { project: existing } = loadProjectFromFile(path);
      const compiled = assertValidProject(compileVideoSpec(spec, { baseProject: existing }), 'Applied spec');
      const written = writeTextFile(path, projectFileJson(compiled));
      return {
        payload: {
          ok: true,
          writtenTo: written,
          project: summariseProject(compiled),
          preserved: {
            id: existing.id === compiled.id,
            createdAt: existing.createdAt === compiled.createdAt,
            audio: existing.audio != null && compiled.audio != null && compiled.audio.assetId === existing.audio.assetId,
            voiceover: Boolean(existing.voiceover) && Boolean(compiled.voiceover)
          }
        }
      };
    }
  },
  {
    name: 'vidlyrics_set_scene_timing',
    description:
      'Re-time one scene in a project file — the file-level equivalent of dragging a scene\'s edges in the studio timeline. Word cues are re-interpolated across the new range and marked as human timing, the export range extends when needed, and overlaps with neighbouring scenes are reported as warnings. Locked scenes are refused. Validates and rewrites the file in place.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Path to the project JSON file' },
        sceneId: { type: 'string', description: 'Id of the scene (line) to re-time' },
        startMs: { type: 'number', description: 'New start time in milliseconds (>= 0)' },
        endMs: { type: 'number', description: 'New end time in milliseconds (> startMs)' }
      },
      required: ['path', 'sceneId', 'startMs', 'endMs'],
      additionalProperties: false
    },
    handler: (args) => {
      const path = requireString(args, 'path');
      const sceneId = requireString(args, 'sceneId');
      const startMs = requireNumber(args, 'startMs');
      const endMs = requireNumber(args, 'endMs');
      if (startMs < 0) throw new AgentToolError('"startMs" must be >= 0.');
      if (endMs <= startMs) {
        throw new AgentToolError(`"endMs" (${endMs}) must be greater than "startMs" (${startMs}).`);
      }
      const { project } = loadProjectFromFile(path);
      const index = project.lyrics.lines.findIndex((line) => line.id === sceneId);
      if (index < 0) {
        const ids = project.lyrics.lines.slice(0, 12).map((line) => line.id).join(', ');
        throw new AgentToolError(
          `No scene "${sceneId}" in ${path}. Available ids: ${ids}${project.lyrics.lines.length > 12 ? ', …' : ''}`
        );
      }
      const line = project.lyrics.lines[index]!;
      if (line.locked) {
        throw new AgentToolError(`Scene "${sceneId}" is locked — unlock it in the studio before re-timing it.`);
      }
      const start = Math.max(0, Math.round(startMs * 1000));
      const end = Math.max(start, Math.round(endMs * 1000));
      const updated = {
        ...line,
        start,
        end,
        source: 'human' as const,
        confidence: 1,
        words: interpolateWords({ ...line, start, end }, start, end)
      };
      const lines = project.lyrics.lines.map((item, position) => (position === index ? updated : item));
      const nextRangeEndUs = Math.max(project.export.rangeEndUs, ...lines.map((item) => item.end));
      const exportSettings = nextRangeEndUs > project.export.rangeEndUs
        ? { ...project.export, rangeEndUs: nextRangeEndUs }
        : project.export;
      const nextProject: Project = {
        ...project,
        lyrics: { ...project.lyrics, lines },
        export: exportSettings,
        updatedAt: Date.now()
      };
      assertValidProject(nextProject, 'Timing edit');
      const written = writeTextFile(path, projectFileJson(nextProject));
      const toMs = (value: number) => Math.round(value / 1000);
      const warnings: string[] = [];
      const previous = lines[index - 1];
      if (previous && previous.end > start) {
        warnings.push(`Overlaps previous scene ${previous.id} by ${toMs(previous.end - start)}ms.`);
      }
      const following = lines[index + 1];
      if (following && following.start < end) {
        warnings.push(`Overlaps next scene ${following.id} by ${toMs(end - following.start)}ms.`);
      }
      if (nextRangeEndUs > project.export.rangeEndUs) {
        warnings.push(`Extended export rangeEndUs to ${toMs(nextRangeEndUs)}ms.`);
      }
      return {
        payload: {
          ok: true,
          writtenTo: written,
          scene: { id: sceneId, startMs: toMs(start), endMs: toMs(end), durationMs: toMs(end - start) },
          words: { reinterpolated: updated.words.length },
          warnings
        }
      };
    }
  },
  {
    name: 'vidlyrics_add_model',
    description:
      'Add a 3D model placement to one scene in a project file. The model asset (GLB/GLTF bytes) is referenced by a local asset id; the GLB file itself is a separate asset the studio loads from its library. Models render through the WebGL layer (three.js + GLTFLoader) with a Canvas2D placeholder fallback. This is the bridge that consumes .glb assets produced by 3D pipelines such as Forma/Sculta, Hullyeah, BoneDry and Jolteon. Validates and rewrites the file in place.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Path to the project JSON file to update' },
        sceneId: { type: 'string', description: 'Id of the scene (line) to add the model to' },
        assetId: { type: 'string', description: 'Id of the GLB/GLTF model asset in the studio library' },
        assetName: { type: 'string', description: 'Optional display label for the model' },
        x: { type: 'number', description: 'Normalized center X position (0..1)' },
        y: { type: 'number', description: 'Normalized center Y position (0..1)' },
        width: { type: 'number', description: 'Model width as a fraction of composition width (0.01..1.5)' },
        rotation: { type: 'number', description: 'Yaw rotation in degrees (-360..360, default 0)' },
        opacity: { type: 'number', description: 'Model opacity (0..1, default 1)' },
        zIndex: { type: 'number', description: 'Layer order (-1000..1000, default 0)' },
        motion: { type: 'string', description: 'Model motion: "none" or "orbit" (default "none")' }
      },
      required: ['path', 'sceneId', 'assetId', 'x', 'y', 'width'],
      additionalProperties: false
    },
    handler: (args) => {
      const path = requireString(args, 'path');
      const sceneId = requireString(args, 'sceneId');
      const assetId = requireString(args, 'assetId');
      const x = requireNumber(args, 'x');
      const y = requireNumber(args, 'y');
      const width = requireNumber(args, 'width');
      if (x < 0 || x > 1) throw new AgentToolError('"x" must be between 0 and 1.');
      if (y < 0 || y > 1) throw new AgentToolError('"y" must be between 0 and 1.');
      if (width < 0.01 || width > 1.5) throw new AgentToolError('"width" must be between 0.01 and 1.5.');
      const rotation = args.rotation != null ? requireNumber(args, 'rotation') : 0;
      const opacity = args.opacity != null ? requireNumber(args, 'opacity') : 1;
      const zIndex = args.zIndex != null ? requireNumber(args, 'zIndex') : 0;
      const motion = args.motion != null ? requireString(args, 'motion') : 'none';
      if (motion !== 'none' && motion !== 'orbit') throw new AgentToolError('"motion" must be "none" or "orbit".');
      if (rotation < -360 || rotation > 360) throw new AgentToolError('"rotation" must be between -360 and 360.');
      if (opacity < 0 || opacity > 1) throw new AgentToolError('"opacity" must be between 0 and 1.');
      if (zIndex < -1000 || zIndex > 1000) throw new AgentToolError('"zIndex" must be between -1000 and 1000.');
      const assetName = optionalString(args, 'assetName');
      const { project } = loadProjectFromFile(path);
      const index = project.lyrics.lines.findIndex((line) => line.id === sceneId);
      if (index < 0) {
        const ids = project.lyrics.lines.slice(0, 12).map((line) => line.id).join(', ');
        throw new AgentToolError(
          `No scene "${sceneId}" in ${path}. Available ids: ${ids}${project.lyrics.lines.length > 12 ? ', …' : ''}`
        );
      }
      const line = project.lyrics.lines[index]!;
      const modelId = `model-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const placement = {
        id: modelId,
        assetId,
        ...(assetName ? { assetName } : {}),
        x,
        y,
        width,
        rotation,
        opacity,
        zIndex,
        motion: motion as 'none' | 'orbit'
      };
      const scene = line.scene ? { ...line.scene } : {};
      const models = [...(scene.models ?? []), placement];
      if (models.length > 32) throw new AgentToolError('A scene can contain at most 32 model layers.');
      const updatedLine = { ...line, scene: { ...scene, models } };
      const lines = project.lyrics.lines.map((item, position) => (position === index ? updatedLine : item));
      const nextProject: Project = {
        ...project,
        lyrics: { ...project.lyrics, lines },
        updatedAt: Date.now()
      };
      const valid = assertValidProject(nextProject, 'Model add');
      const written = writeTextFile(path, projectFileJson(valid));
      return {
        payload: {
          ok: true,
          writtenTo: written,
          model: { id: modelId, assetId, x, y, width, rotation, opacity, zIndex, motion },
          sceneModels: models.length
        }
      };
    }
  },
  {
    name: 'vidlyrics_render',
    description:
      'Render a project file to an MP4 with the repository\'s native FFmpeg pipeline (tools/native-render): the same composition, audio tracks, themes and export presets as in-app export. Runs locally and can take minutes; refuses to overwrite an existing output. Requires FFmpeg and Playwright Chromium on this machine.',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string', description: 'Path to the project JSON file' },
        output: { type: 'string', description: 'Destination file path — must end in .mp4' },
        assets: { type: 'array', items: { type: 'string' }, description: 'Extra asset directories exposed to the render (optional)' },
        timeoutSeconds: { type: 'number', description: 'Abort after this many seconds (10–1800, default 900)' }
      },
      required: ['project', 'output'],
      additionalProperties: false
    },
    handler: async (args) => {
      const projectPath = requireString(args, 'project');
      const output = requireString(args, 'output');
      if (!output.toLowerCase().endsWith('.mp4')) {
        throw new AgentToolError(`"output" must end in .mp4 (got "${output}").`);
      }
      const assets = requireStringList(args, 'assets');
      const timeoutSeconds = args.timeoutSeconds === undefined ? 900 : requireNumber(args, 'timeoutSeconds');
      if (timeoutSeconds < 10 || timeoutSeconds > 1800) {
        throw new AgentToolError('"timeoutSeconds" must be between 10 and 1800.');
      }
      // Test hook: point at a stub runner to avoid FFmpeg/Chromium in unit tests.
      const runner = process.env.VIDLYRICS_RENDER_RUNNER
        ?? fileURLToPath(new URL('../../../tools/native-render/render.mjs', import.meta.url));
      try {
        statSync(runner);
      } catch {
        throw new AgentToolError(
          `Native render runner not found at ${runner} — vidlyrics_render must run inside a VidLyrics checkout (or set VIDLYRICS_RENDER_RUNNER).`
        );
      }
      const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
      const probe = spawnSync(ffmpeg, ['-version'], { stdio: 'ignore' });
      if (probe.error || probe.status !== 0) {
        throw new AgentToolError(
          `FFmpeg not available (tried "${ffmpeg}"). Install FFmpeg or set FFMPEG_PATH to its binary, then retry.`
        );
      }
      const startedAt = Date.now();
      try {
        await runRenderProcess(runner, projectPath, output, assets ?? [], timeoutSeconds);
      } catch (error) {
        throw renderToolError(error, timeoutSeconds);
      }
      let bytes = 0;
      try {
        bytes = statSync(output).size;
      } catch {
        throw new AgentToolError('Render process exited successfully but produced no output file.');
      }
      return {
        payload: {
          ok: true,
          output,
          project: projectPath,
          bytes,
          elapsedSeconds: Math.round((Date.now() - startedAt) / 100) / 10
        }
      };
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
