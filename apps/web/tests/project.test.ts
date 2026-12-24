import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createProject, createLine, splitLine, mergeLines, linesFromText, PROJECT_FORMAT_VERSION } from '../src/core/project/factory';
import { validateProject, validateProjectFile, projectSchema } from '../src/core/project/schema';
import { loadProjectJson, ProjectFormatError } from '../src/core/project/migrate';
import { collectProjectAssetIds, collectProjectImageAssetIds } from '../src/core/project/assets';
import {
  createHistory, applyCommand, applyBatch, undo, redo, canUndo, canRedo, undoLabel, nudgeCommand
} from '../src/core/project/history';
import { buildProjectFile, serialiseProjectFile, suggestedFileName, serialiseSubtitle, toLrc, toSrt, toVtt, toAss, toPlainText } from '../src/core/export/subtitles';
import { reorderTimedLines } from '../src/core/lyrics/reorder';
import { parseLyrics } from '../src/core/lyrics/parse';
import { usFromMs, usFromSeconds } from '../src/core/time';
import { createSerialExecutor } from '../src/storage/projectRepo';

function projectWithLines() {
  const project = createProject({ title: 'Test Song', artist: 'Tester' });
  project.audio = {
    assetId: 'a', fileName: 's.mp3', mimeType: 'audio/mpeg', bytes: 1,
    durationUs: usFromSeconds(30), sampleRate: 44100, channels: 2, peaksAssetId: 'p', contentHash: 'h'
  };
  project.lyrics.lines = [
    createLine('First line here', { start: usFromSeconds(1), end: usFromSeconds(3) }),
    createLine('Second line here', { start: usFromSeconds(4), end: usFromSeconds(6) })
  ];
  return project;
}

describe('serialized project persistence', () => {
  it('preserves enqueue order and continues after a failed write', async () => {
    const enqueue = createSerialExecutor();
    const events: string[] = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>(resolve => { releaseFirst = resolve; });
    const first = enqueue(async () => {
      events.push('first:start');
      await firstGate;
      events.push('first:end');
    });
    const second = enqueue(async () => { events.push('second'); });
    await Promise.resolve();
    await Promise.resolve();
    expect(events).toEqual(['first:start']);
    releaseFirst();
    await Promise.all([first, second]);
    expect(events).toEqual(['first:start', 'first:end', 'second']);

    await expect(enqueue(async () => { throw new Error('write failed'); })).rejects.toThrow('write failed');
    await expect(enqueue(async () => 'saved')).resolves.toBe('saved');
  });
});

describe('project schema', () => {
  it('accepts a freshly created project', () => {
    const result = validateProject(createProject());
    expect(result.ok).toBe(true);
    expect(result.issues).toHaveLength(0);
  });

  it('rejects tampered data with a readable path', () => {
    const project = createProject() as unknown as Record<string, unknown>;
    (project.design as Record<string, unknown>).typography = null;
    const result = validateProject(project);
    expect(result.ok).toBe(false);
    expect(result.issues[0]?.path).toContain('typography');
  });

  it('strips unknown keys so an imported file cannot smuggle fields', () => {
    const raw = JSON.parse(JSON.stringify(createProject())) as Record<string, unknown>;
    raw.injectedPayload = '<script>alert(1)</script>';
    const parsed = projectSchema.parse(raw) as Record<string, unknown>;
    expect(parsed.injectedPayload).toBeUndefined();
  });

  it('round-trips ui.tourCompleted and accepts older files without it', () => {
    const raw = JSON.parse(JSON.stringify(createProject())) as Record<string, unknown>;
    const ui = raw.ui as Record<string, unknown>;
    // Older files (no flag) must stay valid — the field is optional.
    expect(() => projectSchema.parse(raw)).not.toThrow();
    ui.tourCompleted = true;
    const parsed = projectSchema.parse(raw) as { ui: { tourCompleted?: boolean } };
    expect(parsed.ui.tourCompleted).toBe(true);
  });

  it('refuses a project from a newer format version', () => {
    const raw = JSON.parse(JSON.stringify(createProject())) as Record<string, unknown>;
    raw.formatVersion = PROJECT_FORMAT_VERSION + 5;
    expect(() => loadProjectJson(raw)).toThrowError(ProjectFormatError);
    try {
      loadProjectJson(raw);
    } catch (error) {
      expect((error as ProjectFormatError).code).toBe('FUTURE_VERSION');
    }
  });

  it('migrates v1 projects with no generated voiceover metadata', () => {
    const raw = JSON.parse(JSON.stringify(createProject())) as Record<string, unknown>;
    raw.formatVersion = 1;
    delete raw.voiceover;
    const { project, report } = loadProjectJson(raw);
    expect(project.voiceover).toBeNull();
    expect(report.steps).toContain('v1 -> v2: add generated voiceover metadata');
  });

  it('loads an older file and fills missing defaults without corrupting data', () => {
    const raw = JSON.parse(JSON.stringify(projectWithLines())) as Record<string, unknown>;
    raw.formatVersion = PROJECT_FORMAT_VERSION;
    delete raw.ui;
    delete raw.sections;
    const { project, report } = loadProjectJson(raw);
    expect(report.defaultsFilled).toContain('ui');
    expect(project.lyrics.lines).toHaveLength(2);
    expect(project.meta.title).toBe('Test Song');
  });

  it('rejects a file that is not a project at all', () => {
    expect(() => loadProjectJson({ hello: 'world' })).toThrowError(ProjectFormatError);
    expect(() => loadProjectJson(null)).toThrowError(ProjectFormatError);
  });

  it('migrates v4 projects and preserves reusable character presets and their image assets', () => {
    const raw = JSON.parse(JSON.stringify(createProject({ title: 'Reusable cast' })) as string) as Record<string, unknown>;
    raw.formatVersion = 4;
    delete raw.characters;
    const migrated = loadProjectJson(raw);
    expect(migrated.project.formatVersion).toBe(PROJECT_FORMAT_VERSION);
    expect(migrated.project.characters).toEqual([]);
    expect(migrated.report.steps).toContain('v4 -> v5: add reusable project-local character presets');
    expect(migrated.report.steps).toContain('v5 -> v6: add deterministic whole-image character actions');

    migrated.project.characters.push({
      id: 'character-moonbot', name: 'Moonbot', assetId: 'img_moonbot', assetName: 'moonbot.png',
      defaultX: 0.5, defaultY: 0.7, defaultWidth: 0.3, defaultMotion: 'float', provenance: 'CC0 sample art'
    });
    expect(collectProjectImageAssetIds(migrated.project)).toContain('img_moonbot');
    expect(collectProjectAssetIds(migrated.project)).toContain('img_moonbot');
    const file = buildProjectFile(migrated.project, [{
      id: 'img_moonbot', kind: 'image', fileName: 'moonbot.png', mimeType: 'image/png',
      bytes: 256, contentHash: 'moonbot-hash', createdAt: Date.now()
    }]);
    const restored = validateProjectFile(JSON.parse(JSON.stringify(file)));
    expect(restored.ok).toBe(true);
    expect(restored.data?.project.characters[0]).toMatchObject({ id: 'character-moonbot', name: 'Moonbot' });
    expect(restored.data?.assets.map(asset => asset.id)).toContain('img_moonbot');
  });

  it('migrates v6 projects and carries bounded audio cues through project manifests', () => {
    const raw = JSON.parse(JSON.stringify(createProject({ title: 'Cue migration' })) as string) as Record<string, unknown>;
    raw.formatVersion = 6;
    delete raw.audioCues;
    delete raw.audioBuses;
    const migrated = loadProjectJson(raw);
    expect(migrated.project.formatVersion).toBe(PROJECT_FORMAT_VERSION);
    expect(migrated.project.audioCues).toEqual([]);
    expect(migrated.report.steps).toContain('v6 -> v7: add independent composition audio cues');
    expect(migrated.report.steps).toContain('v7 -> v8: add role-routed audio buses');
    expect(migrated.report.steps).toContain('v8 -> v9: add dialogue-triggered music ducking controls');
    expect(migrated.project.audioBuses).toMatchObject({
      music: { gain: 1, muted: false, solo: false, ducking: { enabled: true, amount: 0.35, attackUs: 120_000, releaseUs: 300_000 } },
      sfx: { gain: 1, muted: false, solo: false }
    });

    migrated.project.audioBuses.sfx = { gain: 0.6, muted: true, solo: false };
    migrated.project.audioCues.push({
      id: 'cue-whoosh', assetId: 'aud_whoosh', fileName: 'whoosh.wav', role: 'sfx',
      startUs: usFromSeconds(3), durationUs: usFromSeconds(1), sourceInUs: 0, sourceOutUs: usFromSeconds(1),
      gain: 0.7, fadeInUs: usFromMs(100), fadeOutUs: usFromMs(200), loop: false, enabled: true,
      waveform: [0, 0.2, 1], waveformDurationUs: usFromSeconds(1)
    });
    expect(collectProjectAssetIds(migrated.project)).toContain('aud_whoosh');
    const file = buildProjectFile(migrated.project, [{
      id: 'aud_whoosh', kind: 'audio', fileName: 'whoosh.wav', mimeType: 'audio/wav',
      bytes: 256, contentHash: 'whoosh-hash', createdAt: Date.now()
    }]);
    const restored = validateProjectFile(JSON.parse(JSON.stringify(file)));
    expect(restored.ok).toBe(true);
    expect(restored.data?.project.audioCues[0]).toMatchObject({ id: 'cue-whoosh', startUs: usFromSeconds(3), role: 'sfx', waveform: [0, 0.2, 1], waveformDurationUs: usFromSeconds(1) });
    expect(restored.data?.assets.map(asset => asset.id)).toContain('aud_whoosh');
    expect(restored.data?.project.audioBuses.sfx).toEqual({ gain: 0.6, muted: true, solo: false });
  });

  it('collects sprite images for hydration, export manifests and garbage collection', () => {
    const project = projectWithLines();
    project.lyrics.lines[0]!.scene = { sprites: [{
      id: 'hero-instance', assetId: 'img_hero', x: 0.5, y: 0.7, width: 0.25,
      rotation: 0, opacity: 1, zIndex: 0, motion: 'float'
    }] };
    expect(collectProjectImageAssetIds(project)).toContain('img_hero');
    expect(collectProjectAssetIds(project)).toEqual(new Set(['a', 'p', 'img_hero']));
  });

  it('preserves sprite placements and image manifests in project export files', () => {
    const project = projectWithLines();
    project.lyrics.lines[0]!.scene = { sprites: [{
      id: 'hero-instance', assetId: 'img_hero', assetName: 'hero.webp', x: 0.5, y: 0.7,
      width: 0.25, rotation: 0, opacity: 1, zIndex: 0, motion: 'float', action: 'jump'
    }] };
    const image = { id: 'img_hero', kind: 'image' as const, fileName: 'hero.webp', mimeType: 'image/webp', bytes: 1024, contentHash: 'sha256', createdAt: Date.now() };
    const file = buildProjectFile(project, [image]);
    const restored = validateProjectFile(JSON.parse(JSON.stringify(file)));
    expect(restored.ok).toBe(true);
    expect(restored.data?.project.lyrics.lines[0]?.scene?.sprites?.[0]).toMatchObject({ assetId: 'img_hero', action: 'jump' });
    expect(restored.data?.assets.map(asset => asset.id)).toContain('img_hero');
  });

  it('preserves reordered storyboard IDs, timeline sequence, gaps, and scene visuals in project JSON', () => {
    const project = createProject({ title: 'Ordered storyboard' });
    const first = createLine('Opening', { start: 0, end: usFromSeconds(2), source: 'human' });
    const second = createLine('Middle', {
      start: usFromMs(2_500), end: usFromSeconds(4), source: 'human',
      scene: { transition: 'fade', background: { kind: 'solid', colors: ['#123456'], motion: 0, scrim: 0 } }
    });
    const third = createLine('Closing', {
      start: usFromSeconds(5), end: usFromSeconds(6), source: 'human',
      scene: { transition: 'wipe', background: { kind: 'horizon', colors: ['#654321'], motion: 0.2, scrim: 0.1 } }
    });
    const originalStorageOrder = [first, second, third];
    project.lyrics.lines = reorderTimedLines(originalStorageOrder, third.id, -1);

    const file = buildProjectFile(project, []);
    const { project: restored } = loadProjectJson(JSON.parse(serialiseProjectFile(file)));
    expect(restored.lyrics.lines.map(line => line.id)).toEqual(originalStorageOrder.map(line => line.id));
    const restoredTimeline = [...restored.lyrics.lines].sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
    expect(restoredTimeline.map(line => line.id)).toEqual([first.id, third.id, second.id]);
    expect(restoredTimeline.map(line => [line.start, line.end])).toEqual([
      [0, usFromSeconds(2)],
      [usFromMs(2_500), usFromMs(3_500)],
      [usFromMs(4_500), usFromSeconds(6)]
    ]);
    expect(restored.lyrics.lines.find(line => line.id === second.id)?.scene).toEqual(second.scene);
    expect(restored.lyrics.lines.find(line => line.id === third.id)?.scene).toEqual(third.scene);
  });

  it('validates the original Moonbot sample and its licensed content-addressed artwork', () => {
    const sampleFile = JSON.parse(readFileSync(new URL('../../../examples/moonbot-explainer.vidlyricsproject', import.meta.url), 'utf8')) as unknown;
    // The sample on disk is a legacy-format file; the app always migrates
    // before schema validation, so validate the migrated envelope.
    const loaded = loadProjectJson(sampleFile).project;
    const validation = validateProjectFile({ ...(sampleFile as Record<string, unknown>), project: loaded });
    expect(validation.ok).toBe(true);
    const timeline = [...loaded.lyrics.lines].sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
    expect(timeline.map(line => line.id)).toEqual(['moonbot_intro', 'moonbot_discovery', 'moonbot_outro']);
    expect(timeline).toHaveLength(3);
    const artwork = readFileSync(new URL('../../../examples/assets/moonbot.png', import.meta.url));
    const contentHash = createHash('sha256').update(artwork).digest('hex');
    expect(validation.data?.assets).toHaveLength(1);
    expect(validation.data?.assets[0]).toMatchObject({
      id: `img_${contentHash.slice(0, 24)}`,
      fileName: 'moonbot.png',
      mimeType: 'image/png',
      bytes: artwork.byteLength,
      contentHash
    });
    expect(loaded.lyrics.lines.flatMap(line => line.scene?.sprites ?? []).map(sprite => sprite.assetId))
      .toEqual(Array(3).fill(`img_${contentHash.slice(0, 24)}`));
  });

  it('validates a project-file envelope with a generated voiceover asset manifest', () => {
    const project = projectWithLines();
    project.voiceover = {
      assetId: 'vo_asset', fileName: 'voiceover.wav', mimeType: 'audio/wav', bytes: 128,
      contentHash: 'voice-hash', sampleRate: 22_050, durationUs: usFromSeconds(6),
      voiceId: 'en_US-lessac-medium', sourceSignature: 'abcd1234', enabled: true,
      musicGain: 0.25, speechGain: 1, createdAt: Date.now()
    };
    const file = buildProjectFile(project, [{
      id: 'vo_asset', kind: 'audio', fileName: 'voiceover.wav', mimeType: 'audio/wav',
      bytes: 128, contentHash: 'voice-hash', createdAt: project.voiceover.createdAt
    }]);
    const restored = validateProjectFile(JSON.parse(JSON.stringify(file)));
    expect(restored.ok).toBe(true);
    expect(file.assets.map((asset) => asset.id)).toContain('vo_asset');
    expect(file.project.voiceover?.assetId).toBe('vo_asset');
  });
});

describe('line editing', () => {
  it('splits a line at a word boundary and preserves the total span', () => {
    const line = createLine('one two three four', { start: usFromSeconds(1), end: usFromSeconds(5) });
    const parts = splitLine(line, 2);
    expect(parts).not.toBeNull();
    const [left, right] = parts!;
    expect(left.text).toBe('one two');
    expect(right.text).toBe('three four');
    expect(left.start).toBe(usFromSeconds(1));
    expect(right.end).toBe(usFromSeconds(5));
    expect(right.start).toBe(left.end);
  });

  it('refuses a split at the first or last word', () => {
    const line = createLine('one two three');
    expect(splitLine(line, 0)).toBeNull();
    expect(splitLine(line, 3)).toBeNull();
  });

  it('merges two lines and keeps the wider time range', () => {
    const a = createLine('alpha', { start: usFromSeconds(1), end: usFromSeconds(2) });
    const b = createLine('beta', { start: usFromSeconds(3), end: usFromSeconds(4) });
    const merged = mergeLines(a, b);
    expect(merged.text).toBe('alpha beta');
    expect(merged.start).toBe(usFromSeconds(1));
    expect(merged.end).toBe(usFromSeconds(4));
  });

  it('builds lines from pasted text, dropping blanks', () => {
    expect(linesFromText('one\n\n\n  two  \n')).toHaveLength(2);
  });
});

describe('undo / redo', () => {
  it('undoes and redoes a structural edit', () => {
    let project = projectWithLines();
    let history = createHistory<typeof project>();
    const before = project.lyrics.lines;
    const after = before.slice(0, 1);
    ({ state: project, history } = applyCommand(project, history, {
      label: 'Delete line',
      apply: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: after } }),
      revert: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: before } })
    }));
    expect(project.lyrics.lines).toHaveLength(1);
    expect(canUndo(history)).toBe(true);
    expect(undoLabel(history)).toBe('Delete line');

    ({ state: project, history } = undo(project, history)!);
    expect(project.lyrics.lines).toHaveLength(2);
    expect(canRedo(history)).toBe(true);
    ({ state: project, history } = redo(project, history)!);
    expect(project.lyrics.lines).toHaveLength(1);
  });

  it('coalesces repeated nudges into one undo step', () => {
    let project = projectWithLines();
    let history = createHistory<typeof project>();
    const targetId = project.lyrics.lines[0]!.id;
    for (let i = 0; i < 5; i += 1) {
      ({ state: project, history } = applyCommand(
        project,
        history,
        nudgeCommand('Nudge start', targetId, 'start', usFromMs(10), project.lyrics.lines)
      ));
    }
    expect(project.lyrics.lines[0]!.start).toBe(usFromSeconds(1) + usFromMs(50));
    expect(history.past).toHaveLength(1);
    ({ state: project, history } = undo(project, history)!);
    expect(project.lyrics.lines[0]!.start).toBe(usFromSeconds(1));
  });

  it('treats a batch as a single undo step', () => {
    let project = projectWithLines();
    let history = createHistory<typeof project>();
    const lines = project.lyrics.lines;
    ({ state: project, history } = applyBatch(project, history, 'Split', [
      { label: 'a', apply: (p) => ({ ...p, lyrics: { ...p.lyrics, lines: lines.slice(0, 1) } }), revert: (p) => ({ ...p, lyrics: { ...p.lyrics, lines } }) },
      { label: 'b', apply: (p) => ({ ...p, meta: { ...p.meta, title: 'x' } }), revert: (p) => ({ ...p, meta: { ...p.meta, title: 'Test Song' } }) }
    ]));
    expect(project.meta.title).toBe('x');
    ({ state: project, history } = undo(project, history)!);
    expect(project.meta.title).toBe('Test Song');
    expect(project.lyrics.lines).toHaveLength(2);
  });

  it('returns null rather than throwing when there is nothing to undo', () => {
    const history = createHistory<object>();
    expect(undo({}, history)).toBeNull();
    expect(redo({}, history)).toBeNull();
  });
});

describe('subtitle exports', () => {
  it('exports LRC that parses back to the same timings', () => {
    const project = projectWithLines();
    const lrc = toLrc(project);
    expect(lrc).toContain('[ti:Test Song]');
    const parsed = parseLyrics(lrc, 'out.lrc');
    expect(parsed.lines).toHaveLength(2);
    // LRC stores hundredths, so a round trip is exact to 10 ms.
    expect(Math.abs((parsed.lines[0]?.start ?? 0) - usFromSeconds(1))).toBeLessThan(usFromMs(10));
  });

  it('exports SRT, VTT, ASS and plain text with the right structure', () => {
    const project = projectWithLines();
    expect(toSrt(project)).toMatch(/^1\n00:00:01,000 --> 00:00:03,000\nFirst line here/m);
    expect(toVtt(project)).toMatch(/^WEBVTT/);
    expect(toAss(project)).toContain('[Script Info]');
    expect(toAss(project)).toContain('{\\kf');
    expect(toPlainText(project)).toBe('First line here\nSecond line here');
  });

  it('applies the offset to exports without mutating stored timings', () => {
    const project = projectWithLines();
    const shifted = toSrt(project, { offsetUs: usFromMs(500) });
    expect(shifted).toContain('00:00:01,500');
    expect(project.lyrics.lines[0]!.start).toBe(usFromSeconds(1));
  });

  it('produces safe download filenames from arbitrary metadata', () => {
    const project = projectWithLines();
    project.meta.title = 'Bad/Path:Name?*<>';
    project.meta.artist = '';
    expect(suggestedFileName(project, '.mp4')).not.toMatch(/[\\/:*?"<>|]/);
    const empty = createProject();
    expect(suggestedFileName(empty, '.srt')).toBe('lyric-video.srt');
  });

  it('serialises every supported format without throwing', () => {
    const project = projectWithLines();
    for (const format of ['lrc', 'enhanced-lrc', 'srt', 'vtt', 'ass', 'txt', 'json'] as const) {
      expect(() => serialiseSubtitle(project, format)).not.toThrow();
      expect(serialiseSubtitle(project, format).length).toBeGreaterThan(0);
    }
  });
});
