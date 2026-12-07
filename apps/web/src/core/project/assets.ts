import type { Project } from '../types';

/** Return every local binary asset referenced by a project, including sprite art. */
export function collectProjectAssetIds(project: Project): Set<string> {
  const ids = new Set<string>();
  if (project.audio) {
    ids.add(project.audio.assetId);
    ids.add(project.audio.peaksAssetId);
  }
  if (project.voiceover) ids.add(project.voiceover.assetId);
  for (const cue of project.audioCues ?? []) ids.add(cue.assetId);
  for (const character of project.characters ?? []) ids.add(character.assetId);
  for (const id of [project.design.background.assetId, project.design.brand.logoAssetId]) {
    if (id) ids.add(id);
  }
  for (const line of project.lyrics.lines) {
    if (line.scene?.background?.assetId) ids.add(line.scene.background.assetId);
    for (const sprite of line.scene?.sprites ?? []) ids.add(sprite.assetId);
  }
  return ids;
}

/** Return only image IDs required to build the visual scene. */
export function collectProjectImageAssetIds(project: Project): string[] {
  const ids = new Set<string>();
  if (project.design.background.assetId) ids.add(project.design.background.assetId);
  if (project.design.brand.logoAssetId) ids.add(project.design.brand.logoAssetId);
  for (const character of project.characters ?? []) ids.add(character.assetId);
  for (const line of project.lyrics.lines) {
    if (line.scene?.background?.assetId) ids.add(line.scene.background.assetId);
    for (const sprite of line.scene?.sprites ?? []) ids.add(sprite.assetId);
  }
  return [...ids];
}
