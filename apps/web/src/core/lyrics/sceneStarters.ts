import type { SceneVisual } from '../types';

export const SCENE_STARTERS = [
  { id: 'title', label: 'Title / intro', text: 'New scene', durationUs: 3_000_000, scene: { layout: 'title' } },
  { id: 'establishing', label: 'Establishing shot', text: 'Establishing shot', durationUs: 4_000_000, scene: { layout: 'caption', kicker: 'ESTABLISHING', background: { kind: 'horizon' }, transition: 'fade' } },
  { id: 'dialogue', label: 'Dialogue beat', text: 'Dialogue', durationUs: 5_000_000, scene: { layout: 'quote', kicker: 'DIALOGUE' } },
  { id: 'closeup', label: 'Character close-up', text: 'Character close-up', durationUs: 3_000_000, scene: { layout: 'title', kicker: 'CLOSE-UP', enter: 'zoom' } },
  { id: 'cutaway', label: 'Cutaway', text: 'Cutaway detail', durationUs: 3_000_000, scene: { layout: 'caption', kicker: 'CUTAWAY', background: { kind: 'mesh' }, transition: 'fade' } },
  { id: 'outro', label: 'Outro', text: 'Thanks for watching', durationUs: 4_000_000, scene: { layout: 'title', kicker: 'THE END', background: { kind: 'horizon' }, transition: 'fade' } }
] as const satisfies readonly {
  id: string;
  label: string;
  text: string;
  durationUs: number;
  scene: SceneVisual;
}[];

export type SceneStarterId = (typeof SCENE_STARTERS)[number]['id'];

export function getSceneStarter(id: SceneStarterId) {
  return SCENE_STARTERS.find(starter => starter.id === id) ?? SCENE_STARTERS[0];
}
