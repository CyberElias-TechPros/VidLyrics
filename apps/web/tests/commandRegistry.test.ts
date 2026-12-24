import { describe, expect, it } from 'vitest';
import { groupCommands, searchCommands, type CommandDef } from '../src/ui/editor/commandRegistry';

const cmd = (over: Partial<CommandDef> & Pick<CommandDef, 'id' | 'title'>): CommandDef => ({
  group: 'Create',
  run: () => undefined,
  ...over
});

const REGISTRY: CommandDef[] = [
  cmd({ id: 'export.open', group: 'Export', title: 'Export video', hint: 'Render MP4 or download deliverables', keywords: ['render', 'mp4'] }),
  cmd({ id: 'export.subtitles', group: 'Export', title: 'Download subtitles', hint: 'SRT, VTT, LRC', keywords: ['captions', 'lyrics file'] }),
  cmd({ id: 'timing.tap', group: 'Timing', title: 'Tap-sync lines', keywords: ['tap', 'rhythm'] }),
  cmd({ id: 'create.song', group: 'Create', title: 'Import a song', keywords: ['audio', 'music'] }),
  cmd({ id: 'view.pro', group: 'View', title: 'Switch to Pro mode', keywords: ['studio'], enabled: () => false })
];

describe('searchCommands', () => {
  it('returns every enabled command for an empty query, in registry order', () => {
    const result = searchCommands(REGISTRY, '');
    expect(result.map((c) => c.id)).toEqual(['export.open', 'export.subtitles', 'timing.tap', 'create.song']);
    expect(result.some((c) => c.id === 'view.pro')).toBe(false);
  });

  it('ranks an exact title above a keyword hit', () => {
    const result = searchCommands(REGISTRY, 'export');
    expect(result[0]?.id).toBe('export.open');
    expect(result.map((c) => c.id)).toContain('export.subtitles');
  });

  it('matches keywords, hints and groups case-insensitively', () => {
    expect(searchCommands(REGISTRY, 'MP4')[0]?.id).toBe('export.open');
    expect(searchCommands(REGISTRY, 'captions')[0]?.id).toBe('export.subtitles');
    expect(searchCommands(REGISTRY, 'TIMING')[0]?.id).toBe('timing.tap');
  });

  it('finds word-boundary substrings inside longer titles', () => {
    expect(searchCommands(REGISTRY, 'song').map((c) => c.id)).toContain('create.song');
  });

  it('returns nothing when no command matches', () => {
    expect(searchCommands(REGISTRY, 'zzzz')).toEqual([]);
  });

  it('keeps registry order for equal scores so the list never jitters', () => {
    const twins = [
      cmd({ id: 'a', title: 'Scene timing' }),
      cmd({ id: 'b', title: 'Scene timing' })
    ];
    expect(searchCommands(twins, 'scene').map((c) => c.id)).toEqual(['a', 'b']);
  });
});

describe('groupCommands', () => {
  it('collapses consecutive commands of the same group', () => {
    const groups = groupCommands(searchCommands(REGISTRY, ''));
    expect(groups.map((g) => g.group)).toEqual(['Export', 'Timing', 'Create']);
    expect(groups[0]?.commands.map((c) => c.id)).toEqual(['export.open', 'export.subtitles']);
  });
});
