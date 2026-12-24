import { describe, expect, it } from 'vitest';
import { exportShareFile, mergePresetImport, parseShareFile, type StylePreset } from '../src/core/design/savedPresets';
import { designFromTheme } from '../src/core/design/tokens';

/** Preset sharing: export envelope, tolerant import parsing, conflict-safe merge. */

const sample = (name: string): StylePreset => ({ name, style: designFromTheme('nocturne') });

describe('preset share files', () => {
  it('exports one preset in the library envelope and round-trips', () => {
    const file = exportShareFile([sample('Tour titles'), sample('Other')], 'Tour titles');
    const parsed = parseShareFile(file);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]!.name).toBe('Tour titles');
  });

  it('refuses to export an unknown preset name', () => {
    expect(() => exportShareFile([sample('A')], 'B')).toThrow(/Choose a saved style/);
  });

  it('parses a bare preset array (hand-edited share file)', () => {
    const parsed = parseShareFile(JSON.stringify([sample('Loose file')]));
    expect(parsed.map((p) => p.name)).toEqual(['Loose file']);
  });

  it('rejects garbage instead of clobbering the library', () => {
    expect(() => parseShareFile('{"presets": "nope"}')).toThrow();
    expect(() => parseShareFile('not json')).toThrow();
  });

  it('renames conflicts on import and never overwrites', () => {
    const { merged, renamed } = mergePresetImport([sample('Tour titles')], [sample('Tour titles'), sample('Fresh')]);
    expect(renamed).toBe(1);
    expect(merged.map((p) => p.name)).toEqual(['Tour titles', 'Tour titles (imported)', 'Fresh']);
  });

  it('keeps renaming when the "(imported)" name is also taken', () => {
    const { merged } = mergePresetImport([sample('Dup'), sample('Dup (imported)')], [sample('Dup')]);
    expect(merged.map((p) => p.name)).toEqual(['Dup', 'Dup (imported)', 'Dup (imported) 2']);
  });

  it('enforces the 40-preset library cap during merge', () => {
    const many = Array.from({ length: 40 }, (_, i) => sample(`Style ${i}`));
    expect(() => mergePresetImport(many, [sample('One more')])).toThrow(/full/);
  });
});
