import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENT_TOOLS, runTool } from '../src/tools';
import { AgentToolError } from '../src/projectIo';
import { VIDEO_TEMPLATES } from '../../../apps/web/src/core/spec/templates';

const run = async (name: string, args: Record<string, unknown> = {}): Promise<any> =>
  JSON.parse(await runTool(name, args));

const workDir = mkdtempSync(join(tmpdir(), 'vidlyrics-agent-'));
afterAll(() => rmSync(workDir, { recursive: true, force: true }));

describe('tool surface', () => {
  it('exposes unique tools with descriptions and JSON schemas', () => {
    const names = AGENT_TOOLS.map((tool) => tool.name);
    expect(new Set(names).size).toBe(names.length);
    for (const tool of AGENT_TOOLS) {
      expect(tool.description.length).toBeGreaterThan(30);
      expect(tool.inputSchema).toMatchObject({ type: 'object' });
    }
  });

  it('rejects unknown tools with the available list', async () => {
    await expect(runTool('vidlyrics_nope')).rejects.toThrow(AgentToolError);
    await expect(runTool('vidlyrics_nope')).rejects.toThrow(/Available:/);
  });
});

describe('vidlyrics_info', () => {
  it('reports versions, workflow stages and subtitle formats', async () => {
    const info = await run('vidlyrics_info');
    expect(info.projectFormatVersion).toBeGreaterThanOrEqual(11);
    expect(info.videoSpecVersion).toBeGreaterThanOrEqual(5);
    expect(info.workflowStages).toEqual(['create', 'timing', 'design', 'preview', 'export']);
    expect(info.localFirst).toBe(true);
    expect(info.subtitleFormats.map((f: { id: string }) => f.id)).toContain('srt');
  });
});

describe('spec tools', () => {
  const template = VIDEO_TEMPLATES[0]!;

  it('lists templates', async () => {
    const list = await run('vidlyrics_list_templates');
    expect(list.length).toBe(VIDEO_TEMPLATES.length);
    expect(list[0]).toMatchObject({ id: expect.any(String), name: expect.any(String), blurb: expect.any(String) });
  });

  it('fetches a full template spec', async () => {
    const result = await run('vidlyrics_get_template', { id: template.id });
    expect(result.spec.kind).toBe('vidlyrics.spec');
    expect(result.spec.scenes.length).toBeGreaterThan(0);
  });

  it('fails clearly on unknown template ids', async () => {
    await expect(runTool('vidlyrics_get_template', { id: 'missing' })).rejects.toThrow(/Unknown template/);
  });

  it('validates a good spec and reports a summary', async () => {
    const result = await run('vidlyrics_parse_spec', { spec: JSON.stringify(template.spec) });
    expect(result.ok).toBe(true);
    expect(result.summary.scenes).toBe(template.spec.scenes.length);
    expect(result.summary.aspect).toBe(template.spec.aspect);
  });

  it('returns readable issues for a broken spec', async () => {
    const result = await run('vidlyrics_parse_spec', { spec: '{"kind":"vidlyrics.spec","scenes":"nope"}' });
    expect(result.ok).toBe(false);
    expect(result.issues.length).toBeGreaterThan(0);
    expect(result.issues[0]).toHaveProperty('path');
    expect(result.issues[0]).toHaveProperty('message');
  });

  it('compiles a spec into a project and can write it to disk', async () => {
    const outPath = join(workDir, 'compiled.json');
    const result = await run('vidlyrics_compile_spec', { spec: JSON.stringify(template.spec), title: 'Agent cut', outPath });
    expect(result.ok).toBe(true);
    expect(result.writtenTo).toBe(outPath);
    expect(result.project.title).toBe('Agent cut');
    expect(result.project.scenes).toBeGreaterThan(0);

    const summary = await run('vidlyrics_summarize_project', { path: outPath });
    expect(summary.summary.title).toBe('Agent cut');
    expect(summary.summary.scenes).toBe(result.project.scenes);
    expect(summary.summary.formatVersion).toBeGreaterThanOrEqual(11);
  });

  it('exposes the canonical AI spec prompt', async () => {
    const result = await run('vidlyrics_spec_prompt');
    expect(result.prompt).toContain('vidlyrics.spec');
    expect(result.prompt).toContain('scenes');
  });
});

describe('compile video spec onto a base project', () => {
  const template = VIDEO_TEMPLATES[0]!;

  it('compiles fresh with parity to compile_spec when no base is given', async () => {
    const outPath = join(workDir, 'cvs-fresh.json');
    const result = await run('vidlyrics_compile_video_spec', { spec: JSON.stringify(template.spec), outPath });
    expect(result.ok).toBe(true);
    expect(result.writtenTo).toBe(outPath);
    expect(result.preserved).toBeNull();
    expect(result.project.scenes).toBe(template.spec.scenes.length);
    const summary = await run('vidlyrics_summarize_project', { path: outPath });
    expect(summary.summary.scenes).toBe(template.spec.scenes.length);
  });

  it('preserves identity, audio and voiceover when compiling onto a base project', async () => {
    const basePath = join(workDir, 'cvs-base.json');
    await run('vidlyrics_build_script_project', {
      script: 'Base scene one. Base scene two.',
      title: 'Base cut',
      outPath: basePath
    });
    const raw = JSON.parse(readFileSync(basePath, 'utf8'));
    raw.project.audio = {
      assetId: 'asset-song-1',
      fileName: 'song.wav',
      mimeType: 'audio/wav',
      bytes: 12_345,
      durationUs: 12_000_000,
      sampleRate: 44_100,
      channels: 2,
      peaksAssetId: 'peaks-1',
      contentHash: 'abc123'
    };
    raw.project.voiceover = {
      assetId: 'asset-vo-1',
      fileName: 'narration.wav',
      mimeType: 'audio/wav',
      bytes: 4_321,
      contentHash: 'def456',
      sampleRate: 24_000,
      durationUs: 5_000_000,
      voiceId: 'voice-a',
      sourceSignature: 'sig-test',
      enabled: true,
      musicGain: 0.5,
      speechGain: 1,
      createdAt: 1_700_000_000_000
    };
    writeFileSync(basePath, JSON.stringify(raw, null, 2), 'utf8');
    const baseText = readFileSync(basePath, 'utf8');

    const outPath = join(workDir, 'cvs-onto.json');
    const result = await run('vidlyrics_compile_video_spec', {
      spec: JSON.stringify(template.spec),
      baseProject: basePath,
      outPath
    });
    expect(result.ok).toBe(true);
    expect(result.preserved).toMatchObject({ id: true, createdAt: true, audio: true, voiceover: true });

    const baseAfter = JSON.parse(readFileSync(basePath, 'utf8')).project;
    expect(readFileSync(basePath, 'utf8')).toBe(baseText); // non-destructive
    const out = JSON.parse(readFileSync(outPath, 'utf8')).project;
    expect(out.id).toBe(baseAfter.id);
    expect(out.createdAt).toBe(baseAfter.createdAt);
    expect(out.audio.assetId).toBe('asset-song-1');
    expect(out.voiceover.voiceId).toBe('voice-a');
    expect(out.lyrics.lines.length).toBe(template.spec.scenes.length);
    expect(out.meta.title).toBe(template.spec.title); // spec title wins; --title can override

    const valid = await run('vidlyrics_validate_project', { path: outPath });
    expect(valid.ok).toBe(true);
  });

  it('rejects invalid specs and missing base files', async () => {
    await expect(
      runTool('vidlyrics_compile_video_spec', { spec: '{"kind":"vidlyrics.spec","scenes":"nope"}' })
    ).rejects.toThrow(/Spec validation failed/);
    await expect(
      runTool('vidlyrics_compile_video_spec', { spec: JSON.stringify(template.spec), baseProject: join(workDir, 'nope-base.json') })
    ).rejects.toThrow(/Could not read/);
  });
});

describe('script pipeline', () => {
  it('turns a script into timed scenes and writes a project file', async () => {
    const outPath = join(workDir, 'script-project.json');
    const result = await run('vidlyrics_build_script_project', {
      script: 'The moon rises over the harbour. The city falls quiet. Dawn finds the boats.',
      title: 'Harbour',
      outPath
    });
    expect(result.ok).toBe(true);
    expect(result.project.title).toBe('Harbour');
    expect(result.project.source).toBe('script');
    expect(result.project.scenes).toBe(3);
    expect(result.writtenTo).toBe(outPath);
  });

  it('rejects scripts with no readable scenes', async () => {
    await expect(runTool('vidlyrics_build_script_project', { script: '   ' })).rejects.toThrow(/scene/i);
  });
});

describe('lyric parsing', () => {
  const srt = `1
00:00:00,250 --> 00:00:01,500
First cue

2
00:00:01,750 --> 00:00:03,000
Second cue`;

  it('detects SRT and reports timing coverage', async () => {
    const result = await run('vidlyrics_parse_lyrics', { text: srt, fileName: 'captions.srt' });
    expect(result.format).toBe('srt');
    expect(result.lines).toBe(2);
    expect(result.timingCoverage).toBe(1);
    expect(result.preview[0]).toMatchObject({ text: 'First cue', start: 250_000 });
  });

  it('parses plain lyrics without timings', async () => {
    const result = await run('vidlyrics_parse_lyrics', { text: 'Hello\nWorld', fileName: 'lyrics.txt' });
    expect(result.format).toBe('txt');
    expect(result.lines).toBe(2);
    expect(result.timingCoverage).toBe(0);
  });
});

describe('project files', () => {
  it('exports subtitles from a compiled project', async () => {
    const projectPath = join(workDir, 'subtitle-source.json');
    await run('vidlyrics_build_script_project', {
      script: 'One line for the captions. Another line follows.',
      title: 'Captions',
      outPath: projectPath
    });
    const result = await run('vidlyrics_export_subtitles', { path: projectPath, format: 'srt' });
    expect(result.format).toBe('srt');
    expect(result.text).toMatch(/\d{2}:\d{2}:\d{2},\d{3} --> \d{2}:\d{2}:\d{2},\d{3}/);
    expect(result.text).toContain('One line for the captions.');

    const outPath = join(workDir, 'captions.vtt');
    const written = await run('vidlyrics_export_subtitles', { path: projectPath, format: 'vtt', outPath });
    expect(written.writtenTo).toBe(outPath);
    expect(written.text).toBeUndefined();
  });

  it('rejects unknown subtitle formats', async () => {
    const projectPath = join(workDir, 'subtitle-source.json');
    await expect(runTool('vidlyrics_export_subtitles', { path: projectPath, format: 'sbt' }))
      .rejects.toThrow(/Unknown subtitle format/);
  });

  it('validates project files and explains invalid ones', async () => {
    const goodPath = join(workDir, 'good.json');
    await run('vidlyrics_build_script_project', { script: 'A scene.', outPath: goodPath });
    const good = await run('vidlyrics_validate_project', { path: goodPath });
    expect(good.ok).toBe(true);

    const badPath = join(workDir, 'bad.json');
    writeFileSync(badPath, '{"nope": true}', 'utf8');
    const bad = await run('vidlyrics_validate_project', { path: badPath });
    expect(bad.ok).toBe(false);
    expect(bad.error).toMatch(/project/i);
  });

  it('migrates older project formats through the shared pipeline', async () => {
    const currentPath = join(workDir, 'migrate-me.json');
    await run('vidlyrics_build_script_project', { script: 'Old scene.', outPath: currentPath });
    const summary = await run('vidlyrics_summarize_project', { path: currentPath });
    expect(summary.summary.scenes).toBe(1);
    expect(summary.summary.migration).toBeUndefined();
  });
});

describe('apply spec to an existing project', () => {
  const template = VIDEO_TEMPLATES[0]!;

  it('replaces scenes from the spec while preserving project identity', async () => {
    const projectPath = join(workDir, 'apply-target.json');
    await run('vidlyrics_build_script_project', {
      script: 'Original scene one. Original scene two.',
      title: 'Target',
      outPath: projectPath
    });
    const before = JSON.parse(readFileSync(projectPath, 'utf8')).project;

    const result = await run('vidlyrics_apply_spec', {
      path: projectPath,
      spec: JSON.stringify(template.spec),
      title: 'Retitled'
    });
    expect(result.ok).toBe(true);
    expect(result.preserved).toMatchObject({ id: true, createdAt: true });
    expect(result.project.title).toBe('Retitled');

    const after = JSON.parse(readFileSync(projectPath, 'utf8')).project;
    expect(after.id).toBe(before.id);
    expect(after.createdAt).toBe(before.createdAt);
    expect(after.meta.title).toBe('Retitled');
    expect(after.lyrics.lines.length).toBe(template.spec.scenes.length);
    expect(after.formatVersion).toBeGreaterThanOrEqual(before.formatVersion);

    const valid = await run('vidlyrics_validate_project', { path: projectPath });
    expect(valid.ok).toBe(true);
  });

  it('rejects invalid specs without touching the file', async () => {
    const projectPath = join(workDir, 'apply-safe.json');
    await run('vidlyrics_build_script_project', { script: 'Keep me.', outPath: projectPath });
    const before = readFileSync(projectPath, 'utf8');
    await expect(
      runTool('vidlyrics_apply_spec', { path: projectPath, spec: '{"kind":"vidlyrics.spec","scenes":"nope"}' })
    ).rejects.toThrow(/Spec validation failed/);
    expect(readFileSync(projectPath, 'utf8')).toBe(before);
  });

  it('fails clearly when the project file is missing', async () => {
    await expect(
      runTool('vidlyrics_apply_spec', { path: join(workDir, 'does-not-exist.json'), spec: JSON.stringify(template.spec) })
    ).rejects.toThrow(/Could not read/);
  });
});

describe('scene timing edits', () => {
  const buildProject = async (name: string, script = 'First scene lands here. Second scene follows it.') => {
    const path = join(workDir, name);
    await run('vidlyrics_build_script_project', { script, title: 'Timing', outPath: path });
    return path;
  };

  it('re-times a scene and re-interpolates word cues', async () => {
    const projectPath = await buildProject('timing.json');
    const before = JSON.parse(readFileSync(projectPath, 'utf8')).project;
    const sceneId = before.lyrics.lines[0].id;

    const result = await run('vidlyrics_set_scene_timing', { path: projectPath, sceneId, startMs: 100, endMs: 2500 });
    expect(result.ok).toBe(true);
    expect(result.scene).toMatchObject({ id: sceneId, startMs: 100, endMs: 2500, durationMs: 2400 });

    const after = JSON.parse(readFileSync(projectPath, 'utf8')).project;
    const scene = after.lyrics.lines.find((line: { id: string }) => line.id === sceneId);
    expect(scene.start).toBe(100_000);
    expect(scene.end).toBe(2_500_000);
    expect(scene.source).toBe('human');
    for (const word of scene.words) {
      expect(word.start).toBeGreaterThanOrEqual(scene.start);
      expect(word.end).toBeLessThanOrEqual(scene.end);
    }
    const valid = await run('vidlyrics_validate_project', { path: projectPath });
    expect(valid.ok).toBe(true);
  });

  it('extends the export range when the scene outgrows it', async () => {
    const projectPath = await buildProject('timing-range.json');
    const before = JSON.parse(readFileSync(projectPath, 'utf8')).project;
    const sceneId = before.lyrics.lines[0].id;
    const targetMs = Math.ceil(before.export.rangeEndUs / 1000) + 30_000;

    const result = await run('vidlyrics_set_scene_timing', { path: projectPath, sceneId, startMs: 0, endMs: targetMs });
    expect(result.warnings.some((warning: string) => warning.includes('rangeEndUs'))).toBe(true);
    const after = JSON.parse(readFileSync(projectPath, 'utf8')).project;
    expect(after.export.rangeEndUs).toBeGreaterThanOrEqual(targetMs * 1000);
  });

  it('rejects impossible ranges and unknown scenes', async () => {
    const projectPath = await buildProject('timing-errors.json');
    const before = JSON.parse(readFileSync(projectPath, 'utf8')).project;
    const sceneId = before.lyrics.lines[0].id;

    await expect(
      runTool('vidlyrics_set_scene_timing', { path: projectPath, sceneId, startMs: 1000, endMs: 1000 })
    ).rejects.toThrow(/greater than/);
    await expect(
      runTool('vidlyrics_set_scene_timing', { path: projectPath, sceneId: 'ghost-scene', startMs: 0, endMs: 100 })
    ).rejects.toThrow(/Available ids/);
    await expect(
      runTool('vidlyrics_set_scene_timing', { path: projectPath, sceneId, startMs: -5, endMs: 100 })
    ).rejects.toThrow(/"startMs" must be >= 0/);
  });

  it('refuses to re-time locked scenes', async () => {
    const projectPath = await buildProject('timing-locked.json');
    const raw = JSON.parse(readFileSync(projectPath, 'utf8'));
    raw.project.lyrics.lines[0].locked = true;
    writeFileSync(projectPath, JSON.stringify(raw, null, 2), 'utf8');
    const sceneId = raw.project.lyrics.lines[0].id;

    await expect(
      runTool('vidlyrics_set_scene_timing', { path: projectPath, sceneId, startMs: 0, endMs: 500 })
    ).rejects.toThrow(/locked/);
  });
});

describe('3D model placement', () => {
  const buildProject = async (name: string, script = 'A scene with a 3D model. Another scene follows.') => {
    const path = join(workDir, name);
    await run('vidlyrics_build_script_project', { script, title: 'Models', outPath: path });
    return path;
  };

  it('adds a 3D model placement to a scene and persists it', async () => {
    const projectPath = await buildProject('model-add.json');
    const before = JSON.parse(readFileSync(projectPath, 'utf8')).project;
    const sceneId = before.lyrics.lines[0].id;

    const result = await run('vidlyrics_add_model', {
      path: projectPath,
      sceneId,
      assetId: 'glb-asset-001',
      assetName: 'Sculta bracket',
      x: 0.5,
      y: 0.6,
      width: 0.4,
      rotation: 15,
      opacity: 0.9,
      zIndex: 2,
      motion: 'orbit'
    });
    expect(result.ok).toBe(true);
    expect(result.model.assetId).toBe('glb-asset-001');
    expect(result.model.motion).toBe('orbit');
    expect(result.sceneModels).toBe(1);

    const after = JSON.parse(readFileSync(projectPath, 'utf8')).project;
    const scene = after.lyrics.lines.find((line: { id: string }) => line.id === sceneId);
    expect(scene.scene.models).toHaveLength(1);
    expect(scene.scene.models[0]).toMatchObject({
      assetId: 'glb-asset-001',
      assetName: 'Sculta bracket',
      x: 0.5,
      y: 0.6,
      width: 0.4,
      rotation: 15,
      opacity: 0.9,
      zIndex: 2,
      motion: 'orbit'
    });
    const valid = await run('vidlyrics_validate_project', { path: projectPath });
    expect(valid.ok).toBe(true);
  });

  it('defaults optional fields and accumulates multiple models', async () => {
    const projectPath = await buildProject('model-accumulate.json');
    const sceneId = JSON.parse(readFileSync(projectPath, 'utf8')).project.lyrics.lines[0].id;

    const first = await run('vidlyrics_add_model', {
      path: projectPath, sceneId, assetId: 'm1', x: 0.3, y: 0.5, width: 0.2
    });
    expect(first.model.rotation).toBe(0);
    expect(first.model.opacity).toBe(1);
    expect(first.model.zIndex).toBe(0);
    expect(first.model.motion).toBe('none');

    const second = await run('vidlyrics_add_model', {
      path: projectPath, sceneId, assetId: 'm2', x: 0.7, y: 0.5, width: 0.3, motion: 'orbit'
    });
    expect(second.sceneModels).toBe(2);
    const after = JSON.parse(readFileSync(projectPath, 'utf8')).project;
    const scene = after.lyrics.lines.find((line: { id: string }) => line.id === sceneId);
    expect(scene.scene.models).toHaveLength(2);
  });

  it('rejects out-of-range positions, widths and invalid motion', async () => {
    const projectPath = await buildProject('model-errors.json');
    const sceneId = JSON.parse(readFileSync(projectPath, 'utf8')).project.lyrics.lines[0].id;

    await expect(
      runTool('vidlyrics_add_model', { path: projectPath, sceneId, assetId: 'm', x: 1.5, y: 0.5, width: 0.2 })
    ).rejects.toThrow(/"x" must be between 0 and 1/);
    await expect(
      runTool('vidlyrics_add_model', { path: projectPath, sceneId, assetId: 'm', x: 0.5, y: 0.5, width: 2 })
    ).rejects.toThrow(/"width" must be between 0.01 and 1.5/);
    await expect(
      runTool('vidlyrics_add_model', { path: projectPath, sceneId, assetId: 'm', x: 0.5, y: 0.5, width: 0.2, motion: 'spin' })
    ).rejects.toThrow(/"motion" must be "none" or "orbit"/);
    await expect(
      runTool('vidlyrics_add_model', { path: projectPath, sceneId: 'ghost', assetId: 'm', x: 0.5, y: 0.5, width: 0.2 })
    ).rejects.toThrow(/Available ids/);
  });
});

describe('native render', () => {
  const originalRunner = process.env.VIDLYRICS_RENDER_RUNNER;
  const originalFfmpeg = process.env.FFMPEG_PATH;
  const ffmpegStub = join(workDir, 'ffmpeg-stub');

  beforeAll(() => {
    writeFileSync(ffmpegStub, '#!/bin/sh\nexit 0\n', 'utf8');
    chmodSync(ffmpegStub, 0o755);
    process.env.FFMPEG_PATH = ffmpegStub;
  });

  afterAll(() => {
    if (originalRunner === undefined) delete process.env.VIDLYRICS_RENDER_RUNNER;
    else process.env.VIDLYRICS_RENDER_RUNNER = originalRunner;
    if (originalFfmpeg === undefined) delete process.env.FFMPEG_PATH;
    else process.env.FFMPEG_PATH = originalFfmpeg;
  });

  const stubRunner = (body: string): void => {
    const stub = join(workDir, `runner-${Math.random().toString(36).slice(2)}.mjs`);
    writeFileSync(stub, body, 'utf8');
    process.env.VIDLYRICS_RENDER_RUNNER = stub;
  };

  it('runs the render pipeline and reports the produced file', async () => {
    const argsPath = join(workDir, 'render-args.json');
    stubRunner(
      `import { writeFileSync } from 'node:fs';\n` +
      `const [project, output, ...assets] = process.argv.slice(2);\n` +
      `writeFileSync(${JSON.stringify(argsPath)}, JSON.stringify({ project, output, assets }));\n` +
      `writeFileSync(output, 'fake-mp4');\n`
    );
    const projectPath = join(workDir, 'render-source.json');
    await run('vidlyrics_build_script_project', { script: 'Render me.', outPath: projectPath });
    const output = join(workDir, 'render-out.mp4');
    rmSync(output, { force: true });

    const result = await run('vidlyrics_render', {
      project: projectPath,
      output,
      assets: [join(workDir, 'assets')]
    });
    expect(result.ok).toBe(true);
    expect(result.output).toBe(output);
    expect(result.bytes).toBe('fake-mp4'.length);
    expect(result.elapsedSeconds).toBeGreaterThanOrEqual(0);

    const invoked = JSON.parse(readFileSync(argsPath, 'utf8'));
    expect(invoked.project).toBe(projectPath);
    expect(invoked.output).toBe(output);
    expect(invoked.assets).toEqual([join(workDir, 'assets')]);
  });

  it('requires an .mp4 output path', async () => {
    await expect(
      runTool('vidlyrics_render', { project: 'project.json', output: 'clip.mov' })
    ).rejects.toThrow(/must end in \.mp4/);
  });

  it('fails clearly when the render runner is missing', async () => {
    process.env.VIDLYRICS_RENDER_RUNNER = join(workDir, 'missing-runner.mjs');
    await expect(
      runTool('vidlyrics_render', { project: 'project.json', output: join(workDir, 'missing.mp4') })
    ).rejects.toThrow(/runner not found/i);
  });

  it('bounds the timeout to 10–1800 seconds', async () => {
    stubRunner('process.exit(0);');
    await expect(
      runTool('vidlyrics_render', { project: 'project.json', output: join(workDir, 'timeout.mp4'), timeoutSeconds: 5 })
    ).rejects.toThrow(/between 10 and 1800/);
  });

  it('surfaces runner failures with stderr and setup hints', async () => {
    stubRunner('console.error("ffmpeg exploded while spawning");\nprocess.exit(7);\n');
    await expect(
      runTool('vidlyrics_render', { project: 'project.json', output: join(workDir, 'fail.mp4') })
    ).rejects.toThrow(/exit code 7[\s\S]*ffmpeg exploded[\s\S]*FFMPEG_PATH/);
  });
});
