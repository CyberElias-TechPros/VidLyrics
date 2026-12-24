import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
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
