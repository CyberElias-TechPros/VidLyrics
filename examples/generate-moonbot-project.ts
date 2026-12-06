import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createLine, createProject } from '../apps/web/src/core/project/factory';
import { buildProjectFile, serialiseProjectFile } from '../apps/web/src/core/export/subtitles';
import { designFromTheme } from '../apps/web/src/core/design/tokens';
import { interpolateWords } from '../apps/web/src/core/timing/distribute';
import type { AssetRecord } from '../apps/web/src/core/types';
import { usFromSeconds } from '../apps/web/src/core/time';

const artworkPath = resolve('examples/assets/moonbot.png');
const artwork = readFileSync(artworkPath);
const contentHash = createHash('sha256').update(artwork).digest('hex');
const assetId = `img_${contentHash.slice(0, 24)}`;
const createdAt = 1_700_000_000_000;

const project = createProject({ title: 'Moonbot and the Little Moon Seed', artist: 'VidLyrics sample story' });
project.id = 'prj_moonbot_sample';
project.createdAt = createdAt;
project.updatedAt = createdAt;
project.design = designFromTheme('nocturne', '9:16');
project.design.background = {
  ...project.design.background,
  kind: 'gradient',
  colors: ['#080e22', '#1c3561', '#47345f'],
  motion: 0.12,
  scrim: 0.18
};
project.export.width = 1080;
project.export.height = 1920;
project.export.rangeStartUs = 0;
project.export.rangeEndUs = usFromSeconds(10);
project.lyrics.source = 'spec';
project.lyrics.originalText = [
  'Meet Moonbot, a curious little explorer.',
  'Tonight, a tiny moon seed lights the way home.',
  'Every small discovery can become a bright new story.'
].join('\n');

const sprite = (id: string, x: number, y: number, motion: 'none' | 'float' | 'bounce' | 'fade' | 'slide-left' | 'slide-right') => ({
  id,
  assetId,
  assetName: 'moonbot.png',
  x,
  y,
  width: 0.42,
  rotation: 0,
  opacity: 1,
  zIndex: 1,
  motion
});

project.lyrics.lines = [
  createLine('Meet Moonbot, a curious little explorer.', {
    id: 'moonbot_intro',
    start: 0,
    end: usFromSeconds(3),
    source: 'human',
    scene: {
      layout: 'title', kicker: 'A TINY SPACE STORY', subtext: 'Moonbot and the little moon seed',
      transition: 'fade',
      background: { kind: 'horizon', colors: ['#101a37', '#263d70', '#f4a261'], motion: 0.2, scrim: 0.25 },
      sprites: [sprite('moonbot_intro_sprite', 0.5, 0.71, 'fade')]
    }
  }),
  createLine('Tonight, a tiny moon seed lights the way home.', {
    id: 'moonbot_discovery',
    start: usFromSeconds(3.25),
    end: usFromSeconds(6),
    source: 'human',
    scene: {
      layout: 'quote', kicker: 'A NEW LIGHT', subtext: 'Even a little glow can guide the way.',
      transition: 'wipe',
      background: { kind: 'mesh', colors: ['#08162b', '#154b65', '#ed9a61'], motion: 0.24, scrim: 0.2 },
      sprites: [sprite('moonbot_discovery_sprite', 0.56, 0.7, 'float')]
    }
  }),
  createLine('Every small discovery can become a bright new story.', {
    id: 'moonbot_outro',
    start: usFromSeconds(6.25),
    end: usFromSeconds(9.5),
    source: 'human',
    scene: {
      layout: 'title', kicker: 'THE END', subtext: 'Keep looking up.',
      transition: 'fade',
      background: { kind: 'horizon', colors: ['#101a37', '#263d70', '#f4a261'], motion: 0.12, scrim: 0.2 },
      sprites: [sprite('moonbot_outro_sprite', 0.5, 0.71, 'bounce')]
    }
  })
].map(line => ({
  ...line,
  words: interpolateWords(line, line.start, line.end)
}));

const asset: AssetRecord = {
  id: assetId,
  kind: 'image',
  fileName: 'moonbot.png',
  mimeType: 'image/png',
  bytes: artwork.byteLength,
  contentHash,
  createdAt
};
const file = buildProjectFile(project, [asset]);
file.exportedAt = createdAt;
writeFileSync(resolve('examples/moonbot-explainer.vidlyricsproject'), serialiseProjectFile(file));
console.log(`Wrote sample project with ${project.lyrics.lines.length} scenes and asset ${assetId}`);
