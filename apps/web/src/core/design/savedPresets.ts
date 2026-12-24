import { z } from 'zod';
import { presetStyleSchema } from '../project/schema';
import type { Design } from '../types';

// No album art, project IDs, media hashes, titles, brand marks or canvas size
// belong in a reusable motion/type style. Zod copies the resolved values.
const preset = z.object({ name: z.string().trim().min(1).max(60), style: presetStyleSchema });
const library = z.object({ version: z.literal(1), presets: z.array(preset).max(40) });
export type StylePreset = z.infer<typeof preset>;
export const presetStorageKey = 'vidlyrics.style-presets.v1';
export function readPresets(value: string | null): StylePreset[] {
  return value === null ? [] : library.parse(JSON.parse(value)).presets;
}
export function savePreset(items: StylePreset[], name: string, design: Design) {
  const item = preset.parse({ name, style: design });
  if (items.some(p => p.name.toLowerCase() === item.name.toLowerCase())) throw new Error('A style already has that name. Choose another.');
  if (items.length >= 40) throw new Error('The library is full. Remove a style first.');
  return [...items, item];
}
export function applyPreset(design: Design, item: StylePreset): Design {
  return { ...design, ...presetStyleSchema.parse(item.style) };
}

/**
 * Accept both the library envelope ({version, presets}) and a bare preset
 * array — hand-edited share files in the wild are often just the array.
 * Throws (zod) on anything that is not a valid preset list.
 */
export function parseShareFile(text: string): StylePreset[] {
  const parsed: unknown = JSON.parse(text);
  const envelope =
    parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) && Array.isArray((parsed as { presets?: unknown }).presets)
      ? parsed
      : { version: 1, presets: parsed };
  return library.parse(envelope).presets;
}

/** Serialize presets for sharing — the same envelope readPresets accepts. */
export function exportShareFile(items: StylePreset[], name: string): string {
  const picked = items.filter((p) => p.name === name);
  if (picked.length === 0) throw new Error('Choose a saved style to share first.');
  return JSON.stringify({ version: 1, presets: picked }, null, 2);
}

/**
 * Merge imported presets into the local list. Name conflicts are renamed
 * ("Name (imported)") — importing never overwrites an existing style.
 */
export function mergePresetImport(
  existing: StylePreset[],
  incoming: StylePreset[]
): { merged: StylePreset[]; renamed: number } {
  const merged = [...existing];
  let renamed = 0;
  const taken = (candidate: string) => merged.some((p) => p.name.toLowerCase() === candidate.toLowerCase());
  for (const item of incoming) {
    let name = item.name;
    if (taken(name)) {
      renamed += 1;
      const base = `${item.name} (imported)`.slice(0, 60);
      name = base;
      for (let n = 2; taken(name); n += 1) name = `${base.slice(0, 56)} ${n}`.slice(0, 60);
    }
    if (merged.length >= 40) throw new Error('The library is full. Remove a style before importing.');
    merged.push({ ...item, name });
  }
  return { merged, renamed };
}
