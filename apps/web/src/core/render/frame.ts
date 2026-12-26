import type { BackgroundSpec, Microseconds, ModelAsset, ModelPlacement, ParticleFormation, SceneTransition, SpritePlacement } from '../types';
import type { CompositionBox, Scene } from './scene';
import { activeLineIndex, toMusicTime, totalDuration } from './scene';
import { layoutWords, rowOriginX, blockAnchorY, type Measurer } from './layout';
import {
  clamp01,
  easeOutCubic,
  easeInOutCubic,
  easeOutBack,
  smoothNoise,
  spring,
  linear
} from './easing';
import { energyAt, bandsAt } from '../audio/spectrum';
import { beatStrength } from '../audio/beats';
import { baseDirection } from '../lyrics/normalize';
import {
  buildBlockFrame,
  wrapTextRows,
  type TextRowSpec,
  isBlockLayout,
  paintBlock,
  resolveSceneBackground,
  type BlockFrame
} from './blocks';
import { getEffectDefinition, resolveEffects, type ResolvedEffect } from './effects/registry';
import { particleCount, particlePixel, particleRand, particleSize, particleWorld } from './particles';
import { drawWebglParticles, loadWebglLayer, webglLayerReady } from './webglLayer';
import {
  drawWebglModels,
  loadModelLayer,
  paintModels2D,
  compileModelAsset,
  modelLayerCompiled
} from './modelLayer';

export type { BlockFrame } from './blocks';
export type { ResolvedEffect } from './effects/registry';

/**
 * Frame computation and rasterisation.
 *
 * The two halves are deliberately separated:
 *
 *   computeFrameState(scene, timeUs, measurer) -> FrameState   PURE
 *   renderFrame(ctx, scene, timeUs)                            IMPURE (draws)
 *
 * `renderFrame` does nothing but paint a FrameState. Every number that decides
 * what appears on screen is produced by the pure half, so the entire visual
 * result is unit-testable and, more importantly, IDENTICAL between the live
 * preview and the offline encoder.
 *
 * Determinism contract: no Date.now(), no Math.random(), no wall-clock reads.
 * A frame is a pure function of (scene, timeUs).
 */

export type WordFillState = 'upcoming' | 'active' | 'done';

export interface WordFrame {
  text: string;
  /** 0..1 horizontal fill inside this word. */
  fill: number;
  state: WordFillState;
  widthPx: number;
  /** Extra glow at this instant (beat-reactive). */
  glow: number;
  scale: number;
  /** Per-word entrance scale (wordPop); 1 when the entrance is complete. */
  enterScale: number;
  /** Per-word entrance alpha (wordPop); 1 when the entrance is complete. */
  enterAlpha: number;
}

export interface RowFrame {
  tokens: WordFrame[];
  widthPx: number;
  originX: number;
  baselineY: number;
}

export interface LineFrame {
  id: string;
  rows: RowFrame[];
  opacity: number;
  translateX: number;
  translateY: number;
  scale: number;
  blurPx: number;
  /** 0..1 clip reveal progress for the 'clip' entrance. */
  clipWipe: number;
  isCurrent: boolean;
  fontSizePx: number;
  lineHeightPx: number;
  letterSpacingPx: number;
  weight: number;
  color: string;
  activeColor: string;
  uppercase: boolean;
  align: 'left' | 'center' | 'right';
  outlineWidth: number;
  outlineColor: string;
  shadowBlur: number;
  shadowColor: string;
  shadowOffsetY: number;
  glow: number;
  kicker: { text: string; opacity: number; fontSizePx: number } | null;
  translation: { rows: TextRowSpec[]; opacity: number; fontSizePx: number } | null;
  /** Lowest confidence on this line, so preview can flag uncertain timing. */
  minConfidence: number;
  /** Base writing direction of this line's text (bidi first-strong). */
  dir: 'ltr' | 'rtl';
  /** How the un-sung word fill is painted (typography.fill, default solid). */
  fillMode: 'solid' | 'outline' | 'gradient';
}

export interface BackgroundFrame {
  kind: string;
  /** Gradient stops, already positioned for this instant. */
  stops: { offset: number; color: string }[];
  /** Angle of a linear gradient, radians. */
  angle: number;
  /** Perspective grid phase in world coordinates; independent of wall-clock time. */
  horizonPhase?: number;
  /** Radial mesh blob centres/colours. */
  blobs: { x: number; y: number; radius: number; color: string }[];
  scrim: number;
  /** Ken Burns / drift transform for image backgrounds. */
  image: { assetId: string | null; scale: number; translateX: number; translateY: number };
  /** Visualizer band values 0..1, empty when disabled. */
  bands: number[];
  /** Beat pulse 0..1 for beat-reactive backgrounds. */
  pulse: number;
  /** Particle-world inputs when kind is 'particles' (null otherwise). */
  particles: { seed: number; formation: ParticleFormation; seconds: number; energy: number; speed: number } | null;
}

export interface CardFrame {
  title: string;
  subtitle: string;
  opacity: number;
  scale: number;
  kind: 'intro' | 'outro';
}

export interface BackgroundOverlayFrame {
  frame: BackgroundFrame;
  transition: SceneTransition;
  progress: number;
}

export interface SpriteFrame extends SpritePlacement {
  centerX: number;
  centerY: number;
  drawWidth: number;
  frameRotation: number;
  frameOpacity: number;
}

/** Resolved model placement for the current frame: placement + motion-derived rotation. */
export interface ModelFrame extends ModelPlacement {
  /** Yaw in degrees including the deterministic orbit offset at this instant. */
  frameRotation: number;
  /** Per-frame opacity (placement opacity × line opacity × entrance). */
  frameOpacity: number;
}

export interface FrameState {
  sprites: SpriteFrame[];
  /** 3D model placements resolved for this frame, sorted by zIndex. */
  models: ModelFrame[];
  timeUs: Microseconds;
  musicTimeUs: Microseconds;
  width: number;
  height: number;
  progress: number;
  background: BackgroundFrame;
  backgroundOverlay: BackgroundOverlayFrame | null;
  lines: LineFrame[];
  blocks: BlockFrame[];
  card: CardFrame | null;
  /**
   * Enabled effect stack with defaults merged, values clamped and keyframes
   * sampled at `timeUs` — resolved here, in the pure half, so the paint pass
   * draws the same numbers the unit tests assert.
   */
  effects: ResolvedEffect[];
  /**
   * Effects targeted at the background layer: resolved with the same
   * pipeline but painted behind sprites and captions so text stays sharp.
   */
  backgroundEffects: ResolvedEffect[];
  /** Safe-area rectangle, drawn only when guides are enabled. */
  guides: { x: number; y: number; width: number; height: number };
}

/**
 * A measurer factory rather than a single measurer.
 *
 * Every line can have its own font size and weight, and canvas `measureText`
 * only answers for the font currently set on the context. Passing one shared
 * measurer would measure every line at one size — a subtle bug that shows up as
 * text overflowing the safe area on the lines that use a per-line style override.
 */
export type MeasureFn = (fontSizePx: number, weight: number, letterSpacingPx: number) => Measurer;

export interface ComputeOptions {
  /** Draw the platform safe-area rectangle (editor only). */
  showGuides?: boolean;
  /** Show confidence heat in the preview. */
  showHeat?: boolean;
}

const MIN_WORD_DURATION_US = 120_000;

function wordFill(
  mode: string,
  timeUs: Microseconds,
  wordStart: Microseconds,
  wordEnd: Microseconds,
  lineStart: Microseconds,
  lineEnd: Microseconds,
  lineProgress: number
): { fill: number; state: WordFillState } {
  switch (mode) {
    case 'none':
      return { fill: 1, state: 'active' };
    case 'line':
      return {
        fill: lineProgress,
        state: timeUs >= lineEnd ? 'done' : timeUs >= lineStart ? 'active' : 'upcoming'
      };
    case 'word':
      if (timeUs >= wordEnd) return { fill: 1, state: 'done' };
      if (timeUs >= wordStart) return { fill: 1, state: 'active' };
      return { fill: 0, state: 'upcoming' };
    case 'progressive':
    default: {
      const duration = Math.max(MIN_WORD_DURATION_US, wordEnd - wordStart);
      const fill = clamp01((timeUs - wordStart) / duration);
      const state: WordFillState = fill >= 1 ? 'done' : fill > 0 ? 'active' : 'upcoming';
      return { fill, state };
    }
  }
}

export function computeFrameState(scene: Scene, timeUs: Microseconds, measure: MeasureFn, options: ComputeOptions = {}): FrameState {
  const musicTimeUs = toMusicTime(scene, timeUs);
  const design = scene.design;
  const typography = design.typography;
  const karaoke = design.karaoke;
  const motion = design.motion;
  const box = scene.box;
  const total = Math.max(1, totalDuration(scene));

  const resolvedBg = resolveSceneBackground(scene, musicTimeUs);
  const background = computeBackground(scene, musicTimeUs, resolvedBg.base);
  const backgroundOverlay: BackgroundOverlayFrame | null = resolvedBg.overlay
    ? {
        frame: computeBackground(scene, musicTimeUs, resolvedBg.overlay.spec),
        transition: resolvedBg.overlay.transition,
        progress: resolvedBg.overlay.progress
      }
    : null;
  const card = computeCard(scene, timeUs);

  const visible = card ? [] : collectVisible(scene, musicTimeUs);
  const currentIndex = activeLineIndex(scene, musicTimeUs);

  const lines: LineFrame[] = [];
  const blocks: BlockFrame[] = [];

  for (const entry of visible) {
    const sceneLine = scene.lines[entry.index];
    if (!sceneLine) continue;
    if (isBlockLayout(sceneLine)) {
      const enterProgress = motion.enterUs > 0 ? clamp01((musicTimeUs - (sceneLine.start - motion.enterUs)) / motion.enterUs) : 1;
      const exitProgress = motion.exitUs > 0 ? clamp01((musicTimeUs - sceneLine.end) / motion.exitUs) : 0;
      const basePx = Math.round((sceneLine.style.sizeRatio ?? typography.sizeRatio) * scene.height);
      const env = transitionTransform(
        sceneLine.scene?.enter ?? motion.enter,
        sceneLine.scene?.exit ?? motion.exit,
        enterProgress,
        exitProgress,
        basePx,
        motion.intensity
      );
      blocks.push(
        buildBlockFrame(scene, sceneLine, musicTimeUs, measure, box, {
          opacity: env.opacity,
          translateX: env.translateX,
          translateY: env.translateY,
          scale: env.scaleFactor,
          clipWipe: env.clipWipe
        })
      );
    } else {
      lines.push(buildLineFrame(scene, entry.index, musicTimeUs, measure, box, currentIndex === entry.index));
    }
  }

  // Resolve vertical collisions: if two lines overlap during a cross-fade, the
  // outgoing one sits above the incoming one rather than on top of it.
  separateOverlapping(lines);

  const sprites: SpriteFrame[] = [];
  for (const entry of visible) {
    const line = scene.lines[entry.index];
    if (!line?.scene?.sprites?.length) continue;
    const progress = clamp01((musicTimeUs - line.start) / Math.max(1, line.end - line.start));
    const motion = scene.design.motion;
    const enterProgress = motion.enterUs > 0 ? clamp01((musicTimeUs - (line.start - motion.enterUs)) / motion.enterUs) : 1;
    const exitProgress = motion.exitUs > 0 ? clamp01((musicTimeUs - line.end) / motion.exitUs) : 0;
    const lineOpacity = transitionTransform(
      line.scene.enter ?? motion.enter,
      line.scene.exit ?? motion.exit,
      enterProgress,
      exitProgress,
      scene.height * 0.08,
      motion.intensity
    ).opacity;
    for (const sprite of line.scene.sprites) {
      const entrance = sprite.motion === 'fade' ? clamp01(progress / 0.18) : 1;
      let centerX = sprite.x * scene.width;
      let centerY = sprite.y * scene.height;
      if (sprite.motion === 'float') centerY += Math.sin(progress * Math.PI * 2) * scene.height * 0.012;
      if (sprite.motion === 'bounce') centerY -= Math.abs(Math.sin(progress * Math.PI * 3)) * scene.height * 0.025;
      if (sprite.motion === 'slide-left') centerX += (1 - clamp01(progress / 0.2)) * scene.width * 0.18;
      if (sprite.motion === 'slide-right') centerX -= (1 - clamp01(progress / 0.2)) * scene.width * 0.18;
      let frameRotation = sprite.rotation;
      const actionPhase = progress * Math.PI * 2;
      if (sprite.action === 'idle') {
        centerY += Math.sin(actionPhase * 2) * scene.height * 0.006;
        frameRotation += Math.sin(actionPhase) * 1.5;
      } else if (sprite.action === 'walk') {
        const step = actionPhase * 4;
        centerX += Math.sin(step) * scene.width * 0.018;
        centerY -= Math.abs(Math.sin(step)) * scene.height * 0.012;
        frameRotation += Math.sin(step) * 2;
      } else if (sprite.action === 'jump') {
        centerY -= Math.sin(Math.PI * progress) * scene.height * 0.1;
      }
      sprites.push({
        ...sprite,
        centerX,
        centerY,
        drawWidth: sprite.width * scene.width,
        frameRotation,
        frameOpacity: sprite.opacity * entrance * lineOpacity
      });
    }
  }
  sprites.sort((a, b) => a.zIndex - b.zIndex || a.id.localeCompare(b.id));

  // 3D model placements: resolved from every visible scene's `models` array.
  // The orbit rotation is a deterministic function of timeUs (degrees per
  // ~10s of project time), so the same instant yields the same angle in
  // preview and export. Model assets are compiled lazily by the model layer.
  const models: ModelFrame[] = [];
  for (const entry of visible) {
    const line = scene.lines[entry.index];
    if (!line?.scene?.models?.length) continue;
    const progress = clamp01((musicTimeUs - line.start) / Math.max(1, line.end - line.start));
    const motion = scene.design.motion;
    const enterProgress = motion.enterUs > 0 ? clamp01((musicTimeUs - (line.start - motion.enterUs)) / motion.enterUs) : 1;
    const exitProgress = motion.enterUs > 0 ? clamp01((musicTimeUs - line.end) / motion.enterUs) : 0;
    const lineOpacity = transitionTransform(
      line.scene.enter ?? motion.enter,
      line.scene.exit ?? motion.exit,
      enterProgress,
      exitProgress,
      scene.height * 0.08,
      motion.intensity
    ).opacity;
    for (const model of line.scene.models) {
      const orbit = model.motion === 'orbit' ? (timeUs / 10_000_000) * 360 : 0;
      models.push({
        ...model,
        frameRotation: model.rotation + orbit,
        frameOpacity: model.opacity * lineOpacity
      });
    }
  }
  models.sort((a, b) => a.zIndex - b.zIndex || a.id.localeCompare(b.id));

  return {
    sprites,
    models,
    timeUs,
    musicTimeUs,
    width: scene.width,
    height: scene.height,
    progress: clamp01(timeUs / total),
    background,
    backgroundOverlay,
    lines,
    blocks,
    card,
    effects: resolveEffects(
      (scene.design.effects ?? []).filter((effect) => (effect.target ?? 'frame') === 'frame'),
      timeUs,
      {
        spectrum: scene.spectrum,
        beatGrid: scene.beatGrid,
        musicTimeUs,
        reduceMotion: scene.reduceMotion
      }
    ),
    backgroundEffects: resolveEffects(
      (scene.design.effects ?? []).filter((effect) => effect.target === 'background'),
      timeUs,
      {
        spectrum: scene.spectrum,
        beatGrid: scene.beatGrid,
        musicTimeUs,
        reduceMotion: scene.reduceMotion
      }
    ),
    guides: {
      x: box.contentLeft,
      y: box.contentTop,
      width: box.contentWidth,
      height: box.contentHeight
    }
  };

  function collectVisible(s: Scene, t: Microseconds): { index: number }[] {
    const overlap = motion.overlapUs;
    const out: { index: number }[] = [];
    for (let i = 0; i < s.lines.length; i += 1) {
      const line = s.lines[i];
      if (!line) continue;
      if (line.end + Math.max(overlap, motion.exitUs) < t) continue;
      if (line.start - motion.enterUs > t) break;
      out.push({ index: i });
    }
    return out;
  }
}

function buildLineFrame(
  scene: Scene,
  index: number,
  musicTimeUs: Microseconds,
  measure: MeasureFn,
  box: CompositionBox,
  isCurrent: boolean
): LineFrame {
  const line = scene.lines[index]!;
  const design = scene.design;
  const typography = design.typography;
  const karaoke = design.karaoke;
  const motion = design.motion;

  const style = line.style;
  let fontSizePx = Math.max(1, Math.round((style.sizeRatio ?? typography.sizeRatio) * scene.height));
  const weight = style.weight ?? typography.weight;
  const uppercase = style.uppercase ?? typography.uppercase;
  const align = style.align ?? typography.align;

  const rawWords = line.words;
  const tokens = rawWords.map((w, index) => ({ text: w.text, index }));
  const kickerText = line.scene?.kicker?.trim().toUpperCase();
  const translationText = (line.translation ?? line.scene?.subtext)?.trim() ?? '';
  const measureCaption = (size: number) => {
    const lineHeightPx = size * typography.lineHeight;
    const letterSpacingPx = typography.letterSpacing * size;
    const layout = layoutWords(tokens, measure(size, weight, letterSpacingPx), {
      fontSizePx: size, lineHeightPx, maxWidthPx: box.contentWidth, letterSpacingPx, uppercase
    });
    const subSize = Math.max(1, Math.round(size * 0.42));
    const sub = wrapTextRows(translationText, measure, {
      fontSizePx: subSize, weight: Math.max(300, weight - 200), lineHeightPx: subSize * 1.35,
      maxWidthPx: box.contentWidth, leftPx: box.contentLeft, topPx: 0, align
    });
    const kickerHeight = kickerText ? size * 0.8 : 0;
    const subGap = sub.rows.length ? subSize * 0.45 : 0;
    return { lineHeightPx, letterSpacingPx, layout, subSize, sub, kickerHeight, subGap,
      height: kickerHeight + layout.heightPx + subGap + sub.heightPx };
  };
  let measured = measureCaption(fontSizePx);
  while (measured.height > box.contentHeight && fontSizePx > 1) {
    fontSizePx = Math.max(1, Math.floor(fontSizePx * Math.sqrt(box.contentHeight / measured.height)));
    measured = measureCaption(fontSizePx);
  }
  const { lineHeightPx, letterSpacingPx, layout, subSize, sub, kickerHeight, subGap } = measured;

  // Entrance / exit progress, both derived from the same clock.
  const enterProgress = motion.enterUs > 0 ? clamp01((musicTimeUs - (line.start - motion.enterUs)) / motion.enterUs) : 1;
  const exitProgress = motion.exitUs > 0 ? clamp01((musicTimeUs - line.end) / motion.exitUs) : 0;
  const enterName = line.scene?.enter ?? motion.enter;

  const { opacity, translateX, translateY, blurPx, scaleFactor, clipWipe } = transitionTransform(
    enterName,
    line.scene?.exit ?? motion.exit,
    enterProgress,
    exitProgress,
    fontSizePx,
    motion.intensity
  );

  const lineProgress = clamp01((musicTimeUs - line.start) / Math.max(1, line.end - line.start));
  const beatTolerance = Math.round((scene.beatGrid?.intervalUs ?? 500_000) * 0.18);

  const rows: RowFrame[] = layout.rows.map((row, rowIndex) => {
    const tokens: WordFrame[] = [];
    for (const token of row.tokens) {
      const source = rawWords[token.wordIndex];
      const wStart = source?.start ?? line.start;
      const wEnd = source?.end ?? line.end;
      const { fill, state } = wordFill(karaoke.mode, musicTimeUs, wStart, wEnd, line.start, line.end, lineProgress);

      let glow = 0;
      let scale = 1;
      if (karaoke.glow > 0 && state !== 'upcoming') {
        const base = karaoke.glow * (state === 'active' ? 1 : 0.45);
        const beat = karaoke.beatAware && scene.beatGrid
          ? beatStrength(scene.beatGrid, musicTimeUs, beatTolerance)
          : 0;
        glow = Math.min(2, base * (1 + beat * 0.6));
      }
      if (karaoke.scale !== 1 && state === 'active') {
        const activate = clamp01((musicTimeUs - wStart) / Math.max(1, Math.min(160_000, wEnd - wStart)));
        scale = 1 + (karaoke.scale - 1) * easeOutBack(activate) * (1 - activate * 0.6);
      }

      // Per-word entrance (wordPop): words pop in sequence as the line's
      // entrance progresses; every other entrance keeps the words together.
      let enterScale = 1;
      let enterAlpha = 1;
      if (enterName === 'wordPop') {
        const wordCount = Math.max(1, rawWords.length);
        const wordProgress = clamp01(enterProgress * (wordCount + 1) - token.wordIndex);
        enterScale = 0.55 + 0.45 * easeOutBack(wordProgress);
        enterAlpha = easeOutCubic(wordProgress);
      }

      tokens.push({ text: token.text, fill, state, widthPx: token.widthPx, glow, scale, enterScale, enterAlpha });
    }

    const originX = rowOriginX(row, box.contentLeft, box.contentWidth, align);
    return {
      tokens,
      widthPx: row.widthPx,
      originX,
      baselineY: 0 // filled in below once the block origin is known
    };
  });

  const blockTop = blockAnchorY(measured.height, box.contentTop, box.contentHeight, typography.anchor) + kickerHeight;
  rows.forEach((row, i) => {
    row.baselineY = blockTop + i * lineHeightPx + fontSizePx * 0.82;
  });

  const activeColor = line.scene?.accent?.trim() || typography.activeColor;

  return {
    id: line.id,
    rows,
    opacity,
    translateX: translateX + (line.speaker === 'B' ? fontSizePx * 0.6 : 0),
    translateY,
    scale: scaleFactor,
    blurPx,
    clipWipe,
    isCurrent,
    fontSizePx,
    lineHeightPx,
    letterSpacingPx,
    weight,
    color: style.color ?? typography.color,
    activeColor,
    uppercase,
    align,
    outlineWidth: typography.outlineWidth * (scene.height / 1080),
    outlineColor: typography.outlineColor,
    shadowBlur: typography.shadowBlur * (scene.height / 1080),
    shadowColor: typography.shadowColor,
    shadowOffsetY: typography.shadowOffsetY * (scene.height / 1080),
    glow: karaoke.glow,
    kicker: kickerText
      ? { text: kickerText, opacity: opacity * 0.92, fontSizePx: Math.max(1, Math.round(fontSizePx * 0.36)) }
      : null,
    translation: translationText
      ? { rows: sub.rows.map(r => ({ ...r, baselineY: blockTop + layout.heightPx + subGap + r.baselineY })), opacity: opacity * 0.85, fontSizePx: subSize }
      : null,
    minConfidence: line.minConfidence,
    dir: baseDirection(rawWords.map((w) => w.text).join(' ')),
    fillMode: typography.fill ?? 'solid'
  };
}

function transitionTransform(
  enter: string,
  exit: string,
  enterProgress: number,
  exitProgress: number,
  fontSizePx: number,
  intensity: number
): { opacity: number; translateX: number; translateY: number; blurPx: number; scaleFactor: number; clipWipe: number } {
  const e = easeOutCubic(enterProgress);
  const x = easeInOutCubic(exitProgress);
  let opacity = e * (1 - x);
  let translateX = 0;
  let translateY = 0;
  let blurPx = 0;
  let scaleFactor = 1;
  let clipWipe = 1;

  switch (enter) {
    case 'fade':
      break;
    case 'rise':
      translateY += (1 - e) * fontSizePx * 0.55 * intensity;
      break;
    case 'clip':
      clipWipe = e;
      opacity = Math.min(1, e * 2) * (1 - x);
      break;
    case 'blur':
      blurPx += (1 - e) * fontSizePx * 0.28 * intensity;
      break;
    case 'wordCascade':
      translateY += (1 - e) * fontSizePx * 0.3 * intensity;
      break;
    case 'zoom':
      scaleFactor = 1 - (1 - e) * 0.12 * intensity;
      break;
    case 'typewriter':
      // Linear left-to-right reveal reads as typing; keep it flat and crisp.
      clipWipe = clamp01(enterProgress);
      opacity = Math.min(1, e * 3) * (1 - x);
      break;
    case 'drop': {
      const d = spring(enterProgress, 11, 0.72);
      translateY -= (1 - d) * fontSizePx * 1.1 * intensity;
      scaleFactor = 0.97 + 0.03 * d;
      break;
    }
    case 'wordPop':
      // The line fades as a whole; words pop individually in computeLine.
      translateY += (1 - e) * fontSizePx * 0.18 * intensity;
      break;
    case 'spring': {
      const s = spring(enterProgress, 8.5, 0.85);
      translateY += (1 - s) * fontSizePx * 0.5 * intensity;
      scaleFactor = 0.94 + 0.06 * s;
      break;
    }
    case 'none':
      opacity = enterProgress >= 1 ? 1 - x : 0;
      break;
  }

  switch (exit) {
    case 'fade':
      break;
    case 'sink':
      translateY += x * fontSizePx * 0.45 * intensity;
      break;
    case 'blur':
      blurPx += x * fontSizePx * 0.3 * intensity;
      break;
    case 'none':
      opacity = exitProgress > 0 ? 0 : opacity;
      break;
  }

  return { opacity: clamp01(opacity), translateX, translateY, blurPx, scaleFactor, clipWipe };
}

function separateOverlapping(lines: LineFrame[]): void {
  for (let i = 1; i < lines.length; i += 1) {
    const previous = lines[i - 1];
    const current = lines[i];
    if (!previous || !current) continue;
    if (!previous.isCurrent && !current.isCurrent) continue;
    const prevBottom = previous.rows[previous.rows.length - 1]?.baselineY ?? 0;
    const curTop = (current.rows[0]?.baselineY ?? 0) - current.fontSizePx;
    if (curTop < prevBottom && previous.isCurrent !== current.isCurrent) {
      const shift = current.isCurrent ? prevBottom - curTop + current.fontSizePx * 0.3 : 0;
      current.translateY -= shift;
    }
  }
}

function computeBackground(scene: Scene, musicTimeUs: Microseconds, bgSpec?: BackgroundSpec): BackgroundFrame {
  const bg = bgSpec ?? scene.design.background;
  const seconds = musicTimeUs / 1_000_000;
  const bands: number[] = [];
  let pulse = 0;

  if (scene.spectrum && (bg.kind === 'visualizer' || bg.visualizerGain > 0 || bg.kind === 'particles')) {
    const raw = bandsAt(scene.spectrum, musicTimeUs);
    for (let i = 0; i < raw.length; i += 1) bands.push(Math.min(1, (raw[i] ?? 0) / 255));
    pulse = Math.min(1, energyAt(scene.spectrum, musicTimeUs, bg.visualizerBand));
  }

  const drift = bg.motion * seconds;
  const stops = bg.colors.map((color, i) => ({
    offset: clamp01(i / Math.max(1, bg.colors.length - 1)),
    color
  }));

  const blobs =
    bg.kind === 'mesh'
      ? bg.colors.map((color, i) => ({
          x: 0.25 + 0.5 * smoothNoise(drift * 0.35 + i * 3.1, i),
          y: 0.3 + 0.4 * smoothNoise(drift * 0.28 + i * 7.7, i + 10),
          radius: 0.35 + 0.2 * (0.5 + 0.5 * smoothNoise(drift * 0.2 + i * 5.3, i + 20)) + pulse * 0.08,
          color
        }))
      : [];

  return {
    kind: bg.kind,
    stops,
    horizonPhase: drift - Math.floor(drift),
    angle: Math.PI * 0.5 + 0.25 * Math.sin(drift * 0.12),
    blobs,
    scrim: bg.scrim,
    image: {
      assetId: bg.assetId,
      scale: 1 + bg.motion * 0.12 + pulse * 0.03,
      translateX: bg.motion * 0.04 * smoothNoise(drift * 0.2, 1),
      translateY: bg.motion * 0.04 * smoothNoise(drift * 0.17, 2)
    },
    bands,
    pulse,
    particles:
      bg.kind === 'particles'
        ? {
            seed: bg.particles?.seed ?? 1,
            formation: bg.particles?.formation ?? 'sphere',
            // Reduced motion freezes the field at its t=0 pose (grain precedent).
            seconds: scene.reduceMotion ? 0 : seconds,
            energy: pulse,
            speed: bg.motion
          }
        : null
  };
}

function computeCard(scene: Scene, timeUs: Microseconds): CardFrame | null {
  const { intro, outro } = scene.design;
  if (intro.enabled && timeUs < scene.introUs) {
    const t = clamp01(timeUs / Math.max(1, scene.introUs));
    const fade = t < 0.15 ? t / 0.15 : t > 0.85 ? (1 - t) / 0.15 : 1;
    return { title: intro.title, subtitle: intro.subtitle, opacity: clamp01(fade), scale: 1 + (1 - easeOutCubic(Math.min(1, t * 4))) * 0.04, kind: 'intro' };
  }
  const outroStart = scene.introUs + scene.durationUs;
  if (outro.enabled && timeUs >= outroStart) {
    const t = clamp01((timeUs - outroStart) / Math.max(1, scene.outroUs));
    const fade = t < 0.15 ? t / 0.15 : t > 0.85 ? (1 - t) / 0.15 : 1;
    return { title: outro.title, subtitle: outro.subtitle, opacity: clamp01(fade), scale: 1, kind: 'outro' };
  }
  return null;
}

/* ------------------------------------------------------------------ *
 * RASTERISATION
 * ------------------------------------------------------------------ */

export interface RenderOptions extends ComputeOptions {
  measure: MeasureFn;
  /** Editor-only staging overlay; omitted from exports and crop comparisons. */
  showStageGuides?: boolean;
}

/**
 * Draw one frame. This is the ONLY function both the preview and the exporter
 * call. If a visual change is needed, it goes in here — never in a second
 * renderer, because a second renderer will diverge.
 */
export function renderFrame(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  scene: Scene,
  timeUs: Microseconds,
  options: RenderOptions
): FrameState {
  const state = computeFrameState(scene, timeUs, options.measure, options);
  const { width, height } = scene;

  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.clearRect(0, 0, width, height);

  paintBackground(ctx, scene, state);
  // Background-target effects sit under the visuals (captions stay sharp).
  for (const effect of state.backgroundEffects) {
    getEffectDefinition(effect.effectId)?.paint(ctx, { scene, timeUs }, effect.params);
  }
  paintSpriteLayers(ctx, scene, state.sprites);
  paintModelLayers(ctx, scene, state.models, timeUs);
  for (const block of state.blocks) paintBlock(ctx, scene, block);
  for (const line of state.lines) paintLine(ctx, scene, line, state);
  if (state.card) paintCard(ctx, scene, state.card, options.measure);
  paintBrand(ctx, scene, state);

  // Effect stack: resolved in computeFrameState, painted here in stack order.
  // Editor guides are drawn AFTER effects so overlays stay crisp and are never
  // graded or split — exports (which omit guides) still receive the effects.
  for (const effect of state.effects) {
    getEffectDefinition(effect.effectId)?.paint(ctx, { scene, timeUs }, effect.params);
  }

  if (options.showStageGuides) paintStageGuides(ctx, scene);
  if (options.showGuides) paintGuides(ctx, state);
  ctx.restore();

  return state;
}

function paintSpriteLayers(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  scene: Scene,
  sprites: SpriteFrame[]
): void {
  for (const sprite of sprites) {
    const image = scene.assets.images.get(sprite.assetId);
    if (!image || sprite.frameOpacity <= 0.001 || sprite.drawWidth <= 0) continue;
    const dimensions = sourceDimensions(image);
    if (!dimensions) continue;
    const drawHeight = sprite.drawWidth * dimensions.height / dimensions.width;
    ctx.save();
    ctx.globalAlpha = clamp01(sprite.frameOpacity);
    ctx.translate(sprite.centerX, sprite.centerY);
    ctx.rotate(sprite.frameRotation * Math.PI / 180);
    ctx.drawImage(image, -sprite.drawWidth / 2, -drawHeight / 2, sprite.drawWidth, drawHeight);
    ctx.restore();
  }
}

/**
 * Paint the 3D model layer. Warms the lazily-loaded WebGL model layer (idempotent
 * — the first frames draw the 2D placeholder until the GPU path is ready), then
 * draws every placement through `drawWebglModels`, falling back to
 * `paintModels2D` when WebGL2/three/GLTFLoader are unavailable.
 *
 * The composite is a pure function of (placement, model, timeUs): the model is
 * compiled ONCE and cached, so the same instant yields the same pixels in
 * preview and export. Missing model assets render nothing (not an error).
 */
function paintModelLayers(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  scene: Scene,
  models: ModelFrame[],
  timeUs: Microseconds
): void {
  if (models.length === 0) return;
  const modelAssets = scene.assets.models;
  // Kick off compilation for every model asset (idempotent; cached per asset).
  if (modelAssets) {
    for (const placement of models) {
      const asset = modelAssets.get(placement.assetId);
      if (asset && !modelLayerCompiled(placement.assetId)) {
        void compileModelAsset(placement.assetId, asset);
      }
    }
  }
  // Warm the GPU layer (idempotent); draw 2D until it is ready.
  void loadModelLayer();
  const drewOnGpu = drawWebglModels(ctx, {
    width: scene.width,
    height: scene.height,
    placements: models,
    models: modelAssets ?? new Map(),
    timeUs
  });
  if (!drewOnGpu) {
    paintModels2D(ctx, scene.width, scene.height, models, modelAssets ?? new Map());
  }
}

/** Whether the model layer has a compiled Object3D for the asset (avoids re-kicking). */
function compiledCacheHas(assetId: string): boolean {
  return modelLayerCompiled(assetId);
}

function sourceDimensions(image: CanvasImageSource): { width: number; height: number } | null {
  const rec = image as { width?: number | { baseVal?: { value?: number } }; height?: number | { baseVal?: { value?: number } }; videoWidth?: number; videoHeight?: number; naturalWidth?: number; naturalHeight?: number };
  const w = rec.naturalWidth || rec.videoWidth || (typeof rec.width === 'number' ? rec.width : rec.width?.baseVal?.value) || 0;
  const h = rec.naturalHeight || rec.videoHeight || (typeof rec.height === 'number' ? rec.height : rec.height?.baseVal?.value) || 0;
  return w > 0 && h > 0 ? { width: w, height: h } : null;
}

/** Canvas2D particle field — the deterministic fallback (and preview path
 * until the lazy WebGL layer loads). Same world, same palette, same sizes. */
let particleScratch: Float32Array | null = null;
function paintParticles2D(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  width: number,
  height: number,
  bg: BackgroundFrame
): void {
  const spec = bg.particles;
  if (!spec) return;
  ctx.fillStyle = bg.stops[0]?.color ?? '#000000';
  ctx.fillRect(0, 0, width, height);
  const count = particleCount(width, height, '2d');
  // Hardening: reuse one scratch buffer across frames instead of allocating.
  particleScratch = particleWorld(
    { seed: spec.seed, formation: spec.formation, speed: spec.speed },
    { seconds: spec.seconds, energy: spec.energy },
    count,
    particleScratch ?? undefined
  );
  const world = particleScratch;
  const palette = bg.stops.map((stop) => stop.color);
  const paletteLen = Math.max(1, palette.length);
  ctx.save();
  for (let i = 0; i < count; i += 1) {
    const p = particlePixel(world, i, width, height);
    const size = Math.max(
      1,
      particleSize(spec.seed, i) * (width / 900) * (1 + spec.energy * 0.5) * (1 + p.depth * 0.3)
    );
    ctx.globalAlpha = Math.min(1, 0.35 + 0.55 * particleRand(spec.seed, i, 3) + spec.energy * 0.1);
    ctx.fillStyle = palette[i % paletteLen] ?? '#ffffff';
    ctx.fillRect(p.x - size / 2, p.y - size / 2, size, size);
  }
  ctx.restore();
}

function paintBackgroundLayer(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  scene: Scene,
  bg: BackgroundFrame
): void {
  const { width, height } = scene;
  const bitmap = bg.kind === 'image' && bg.image.assetId ? scene.assets.images.get(bg.image.assetId) : undefined;
  const dims = bitmap ? sourceDimensions(bitmap) : null;

  if (bitmap && dims) {
    // Cover-fit with deterministic Ken Burns pan & zoom.
    const coverScale = Math.max(width / dims.width, height / dims.height) * Math.max(1, bg.image.scale);
    const drawW = dims.width * coverScale;
    const drawH = dims.height * coverScale;
    const drawX = (width - drawW) / 2 + bg.image.translateX * width;
    const drawY = (height - drawH) / 2 + bg.image.translateY * height;
    ctx.drawImage(bitmap, drawX, drawY, drawW, drawH);
  } else if (bg.kind === 'solid' || bg.stops.length === 0) {
    ctx.fillStyle = bg.stops[0]?.color ?? '#000000';
    ctx.fillRect(0, 0, width, height);
  } else if (bg.kind === 'mesh') {
    ctx.fillStyle = bg.stops[0]?.color ?? '#000000';
    ctx.fillRect(0, 0, width, height);
    for (const blob of bg.blobs) {
      const radius = Math.max(1, blob.radius * Math.max(width, height));
      const gradient = ctx.createRadialGradient(blob.x * width, blob.y * height, 0, blob.x * width, blob.y * height, radius);
      gradient.addColorStop(0, withAlpha(blob.color, 0.75));
      gradient.addColorStop(1, withAlpha(blob.color, 0));
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, width, height);
    }
  } else if (bg.kind === 'particles') {
    // Warm the lazily-loaded GPU layer (idempotent); draw 2D until it is ready.
    void loadWebglLayer();
    const spec = bg.particles;
    const drewOnGpu =
      spec !== null &&
      drawWebglParticles(
        ctx,
        width,
        height,
        { seed: spec.seed, formation: spec.formation, speed: spec.speed },
        { seconds: spec.seconds, energy: spec.energy },
        bg.stops.map((stop) => stop.color)
      );
    if (!drewOnGpu) paintParticles2D(ctx, width, height, bg);
  } else {
    const cx = width / 2;
    const cy = height / 2;
    const len = Math.max(width, height);
    const gradient = ctx.createLinearGradient(
      cx - (Math.cos(bg.angle) * len) / 2,
      cy - (Math.sin(bg.angle) * len) / 2,
      cx + (Math.cos(bg.angle) * len) / 2,
      cy + (Math.sin(bg.angle) * len) / 2
    );
    for (const stop of bg.stops) gradient.addColorStop(clamp01(stop.offset), stop.color);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
  }

  if (bg.kind === 'horizon') {
    // Project a ground grid from a single vanishing point. Sample the same
    // world coordinates on seek, preview and export, without a GPU runtime.
    const horizon = height * 0.42;
    ctx.save();
    ctx.strokeStyle = withAlpha(bg.stops.at(-1)?.color ?? '#57dfee', 0.8);
    ctx.lineWidth = Math.max(1, width / 900);
    ctx.beginPath();
    for (let ray = -12; ray <= 12; ray++) {
      ctx.moveTo(width / 2, horizon);
      ctx.lineTo(width / 2 + ray * width / 6, height);
    }
    for (let row = 1; row <= 24; row++) {
      const y = horizon + (height - horizon) / (row - (bg.horizonPhase ?? 0));
      if (y <= height) { ctx.moveTo(0, y); ctx.lineTo(width, y); }
    }
    ctx.stroke();
    ctx.restore();
  }
  if (bg.scrim > 0) {
    const scrim = ctx.createLinearGradient(0, 0, 0, height);
    scrim.addColorStop(0, `rgba(0,0,0,${bg.scrim * 0.5})`);
    scrim.addColorStop(0.5, `rgba(0,0,0,${bg.scrim})`);
    scrim.addColorStop(1, `rgba(0,0,0,${bg.scrim * 0.75})`);
    ctx.fillStyle = scrim;
    ctx.fillRect(0, 0, width, height);
  }
}

function paintBackground(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, scene: Scene, state: FrameState): void {
  const { width, height } = scene;
  paintBackgroundLayer(ctx, scene, state.background);

  if (state.backgroundOverlay && state.backgroundOverlay.progress > 0.001) {
    const { frame: overlayBg, transition, progress } = state.backgroundOverlay;
    const eased = easeInOutCubic(progress);
    ctx.save();
    switch (transition) {
      case 'wipe':
        ctx.beginPath();
        ctx.rect(0, 0, width * eased, height);
        ctx.clip();
        paintBackgroundLayer(ctx, scene, overlayBg);
        break;
      case 'slide':
        ctx.translate((1 - eased) * width, 0);
        paintBackgroundLayer(ctx, scene, overlayBg);
        break;
      case 'zoom': {
        const s = 1.12 - 0.12 * eased;
        ctx.globalAlpha = eased;
        ctx.translate(width / 2, height / 2);
        ctx.scale(s, s);
        ctx.translate(-width / 2, -height / 2);
        paintBackgroundLayer(ctx, scene, overlayBg);
        break;
      }
      case 'fade':
      default:
        ctx.globalAlpha = eased;
        paintBackgroundLayer(ctx, scene, overlayBg);
        break;
    }
    ctx.restore();
  }

  const activeBands = state.backgroundOverlay?.frame.bands.length ? state.backgroundOverlay.frame.bands : state.background.bands;
  if (activeBands.length > 0 && scene.design.background.visualizerGain > 0) {
    paintVisualizer(ctx, scene, activeBands, scene.design.background.visualizerGain);
  }
}

function paintVisualizer(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, scene: Scene, bands: number[], gain: number): void {
  const { width, height } = scene;
  const barCount = bands.length;
  const gap = width * 0.004;
  const barWidth = (width - gap * (barCount - 1)) / barCount;
  const maxHeight = height * 0.16;
  ctx.save();
  ctx.globalAlpha = 0.32;
  ctx.fillStyle = scene.design.typography.activeColor;
  for (let i = 0; i < barCount; i += 1) {
    const value = clamp01((bands[i] ?? 0) * gain);
    const barHeight = Math.max(2, value * maxHeight);
    const x = i * (barWidth + gap);
    ctx.fillRect(x, height - barHeight, barWidth, barHeight);
  }
  ctx.restore();
}

function paintLine(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, scene: Scene, line: LineFrame, state: FrameState): void {
  if (line.opacity <= 0.001) return;
  const fontStack = scene.design.typography.fontStack;

  ctx.save();
  ctx.globalAlpha = clamp01(line.opacity);
  ctx.translate(line.translateX, line.translateY);
  if (line.scale !== 1) {
    const cx = scene.width / 2;
    const cy = scene.height / 2;
    ctx.translate(cx, cy);
    ctx.scale(line.scale, line.scale);
    ctx.translate(-cx, -cy);
  }
  if (line.clipWipe < 0.999) {
    ctx.beginPath();
    ctx.rect(0, 0, scene.width * clamp01(line.clipWipe), scene.height);
    ctx.clip();
  }
  ctx.textBaseline = 'alphabetic';
  // Bidi: paint the run with its own base direction so mixed text and
  // punctuation land on the correct side; token order flips for RTL rows.
  ctx.direction = line.dir;

  if (line.kicker) {
    const firstBaseline = line.rows[0]?.baselineY ?? scene.height / 2;
    ctx.save();
    ctx.globalAlpha = clamp01(line.kicker.opacity);
    ctx.direction = baseDirection(line.kicker.text);
    ctx.font = `700 ${line.kicker.fontSizePx}px ${fontStack}`;
    if ('letterSpacing' in ctx) {
      (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${Math.round(line.kicker.fontSizePx * 0.14)}px`;
    }
    ctx.fillStyle = line.activeColor;
    ctx.textAlign = line.align;
    const kx =
      line.align === 'center'
        ? scene.box.contentLeft + scene.box.contentWidth / 2
        : line.align === 'right'
          ? scene.box.contentLeft + scene.box.contentWidth
          : scene.box.contentLeft;
    ctx.fillText(line.kicker.text, kx, firstBaseline - line.fontSizePx * 1.12, scene.box.contentWidth);
    ctx.restore();
  }

  const font = `${line.weight} ${line.fontSizePx}px ${fontStack}`;
  ctx.font = font;
  if ('letterSpacing' in ctx) {
    (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${line.letterSpacingPx}px`;
  }
  ctx.textAlign = 'left';

  for (const row of line.rows) {
    // RTL rows run right-to-left: start at the row's right edge and step back.
    let cursorX = line.dir === 'rtl' ? row.originX + row.widthPx : row.originX;
    const step = line.dir === 'rtl' ? -1 : 1;
    // Gradient fill is per row (one vertical ramp across the line box).
    let rowFill: string | CanvasGradient = line.color;
    if (line.fillMode === 'gradient') {
      const grad = ctx.createLinearGradient(
        0,
        row.baselineY - line.fontSizePx * 0.85,
        0,
        row.baselineY + line.fontSizePx * 0.18
      );
      grad.addColorStop(0, line.activeColor);
      grad.addColorStop(1, line.color);
      rowFill = grad;
    }

    for (const token of row.tokens) {
      const width = token.widthPx;
      const scale = token.scale * token.enterScale;

      ctx.save();
      ctx.globalAlpha = clamp01(line.opacity * token.enterAlpha);
      if (scale !== 1) {
        ctx.translate(cursorX + width / 2, row.baselineY);
        ctx.scale(scale, scale);
        ctx.translate(-(cursorX + width / 2), -row.baselineY);
      }

      // Pass 1: the un-sung portion.
      ctx.shadowColor = line.shadowColor;
      ctx.shadowBlur = line.shadowBlur;
      ctx.shadowOffsetY = line.shadowOffsetY;
      // Hollow ('outline' fill) needs a stroke even when no halo is set.
      const outlineW =
        line.fillMode === 'outline' && line.outlineWidth <= 0
          ? Math.max(1, line.fontSizePx * 0.05)
          : line.outlineWidth;
      if (outlineW > 0) {
        ctx.lineWidth = outlineW;
        ctx.strokeStyle = line.outlineColor;
        ctx.lineJoin = 'round';
        ctx.strokeText(token.text, cursorX, row.baselineY);
      }
      // 'outline' fill mode skips the solid pass so hollow words fill in as
      // karaoke activates them (pass 2 below still paints the sung portion).
      if (line.fillMode !== 'outline') {
        ctx.fillStyle = rowFill;
        ctx.fillText(token.text, cursorX, row.baselineY);
      }

      // Pass 2: the sung portion, clipped to the fill width.
      if (token.fill > 0.001) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(cursorX - 2, row.baselineY - line.fontSizePx * 1.2, width * token.fill + 2, line.fontSizePx * 1.8);
        ctx.clip();
        ctx.shadowBlur = line.shadowBlur + token.glow * line.fontSizePx * 0.5;
        ctx.shadowColor = withAlpha(line.activeColor, Math.min(1, 0.5 + token.glow * 0.4));
        if (outlineW > 0) {
          ctx.lineWidth = outlineW;
          ctx.strokeStyle = line.outlineColor;
          ctx.strokeText(token.text, cursorX, row.baselineY);
        }
        ctx.fillStyle = line.activeColor;
        ctx.fillText(token.text, cursorX, row.baselineY);
        ctx.restore();
      }

      ctx.restore();
      cursorX += step * width;
    }
  }

  if (line.translation) {
    ctx.save();
    ctx.globalAlpha = line.translation.opacity;
    ctx.font = `${Math.max(300, line.weight - 200)} ${line.translation.fontSizePx}px ${fontStack}`;
    ctx.fillStyle = withAlpha(line.activeColor, 0.9);
    ctx.textAlign = 'left';
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    for (const row of line.translation.rows) ctx.fillText(row.text, row.x, row.baselineY);
    ctx.restore();
  }

  ctx.restore();
  void state;
}

function paintCard(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, scene: Scene, card: CardFrame, measure: MeasureFn): void {
  const { width, height } = scene;
  ctx.save();
  ctx.globalAlpha = card.opacity;
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillRect(0, 0, width, height);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  const { box } = scene;
  const titleSize = Math.round(Math.min(width, height) * 0.075);
  const subSize = Math.max(1, Math.round(titleSize * 0.45));
  const parts = [
    { text: card.title, size: titleSize, weight: scene.design.typography.weight, color: '#ffffff' },
    { text: card.subtitle, size: subSize, weight: 400, color: 'rgba(255,255,255,0.75)' }
  ].filter(p => p.text).map(p => ({ ...p, ...wrapTextRows(p.text, measure, {
    fontSizePx: p.size, weight: p.weight, lineHeightPx: p.size * 1.25,
    maxWidthPx: box.contentWidth, leftPx: -box.contentWidth / 2, topPx: 0, align: 'center'
  }) }));
  const gap = subSize * 0.5;
  const groupHeight = parts.reduce((h, p, i) => h + p.heightPx + (i ? gap : 0), 0);
  const widestRow = Math.max(1, ...parts.flatMap(p => p.rows.map(r => r.widthPx)));
  const scale = Math.min(card.scale, box.contentHeight / Math.max(1, groupHeight), box.contentWidth / widestRow);
  ctx.translate(box.contentLeft + box.contentWidth / 2, box.contentTop + box.contentHeight / 2);
  ctx.scale(scale, scale);
  let y = -groupHeight / 2;
  for (const p of parts) {
    ctx.font = `${p.weight} ${p.size}px ${scene.design.typography.fontStack}`;
    ctx.fillStyle = p.color;
    for (const row of p.rows) ctx.fillText(row.text, row.x, row.baselineY + y);
    y += p.heightPx + gap;
  }
  ctx.restore();
}

function paintBrand(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, scene: Scene, state: FrameState): void {
  const brand = scene.design.brand;
  if (!brand.enabled || !brand.text.trim() || state.card) return;
  const { width, height } = scene;
  const size = Math.round(height * 0.026);
  const pad = Math.round(height * 0.03);
  ctx.save();
  ctx.globalAlpha = brand.opacity;
  ctx.font = `500 ${size}px ${scene.design.typography.fontStack}`;
  ctx.fillStyle = 'rgba(255,255,255,0.8)';
  ctx.textBaseline = 'middle';
  const metrics = ctx.measureText(brand.text).width;
  const positions: Record<string, [number, number, CanvasTextAlign]> = {
    'top-left': [pad, pad, 'left'],
    'top-right': [width - pad, pad, 'right'],
    'bottom-left': [pad, height - pad, 'left'],
    'bottom-right': [width - pad, height - pad, 'right']
  };
  const [x, y, align] = positions[brand.position] ?? positions['bottom-right']!;
  ctx.textAlign = align;
  ctx.fillText(brand.text, x, y);
  void metrics;
  ctx.restore();
}

export function stagingGuideGeometry(width: number, height: number) {
  return {
    vertical: [width / 3, width / 2, width * 2 / 3],
    horizontal: [height / 3, height / 2, height * 2 / 3],
    groundY: height * 0.82
  };
}

function paintStageGuides(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, scene: Scene): void {
  const { width, height } = scene;
  const guides = stagingGuideGeometry(width, height);
  ctx.save();
  ctx.lineWidth = Math.max(1, width / 1600);
  ctx.strokeStyle = 'rgba(114, 224, 255, 0.3)';
  ctx.setLineDash([width / 100, width / 180]);
  for (const x of guides.vertical) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke();
  }
  for (const y of guides.horizontal) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(255, 214, 102, 0.75)';
  ctx.setLineDash([width / 70, width / 180]);
  ctx.beginPath(); ctx.moveTo(0, guides.groundY); ctx.lineTo(width, guides.groundY); ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = 'rgba(255, 214, 102, 0.9)';
  ctx.font = `600 ${Math.max(12, Math.round(height * 0.018))}px sans-serif`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  ctx.fillText('GROUND', width - width * 0.025, guides.groundY - height * 0.012);
  ctx.restore();
}

function paintGuides(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, state: FrameState): void {
  const g = state.guides;
  ctx.save();
  ctx.strokeStyle = 'rgba(255,214,102,0.55)';
  ctx.lineWidth = Math.max(1, state.width / 1920);
  ctx.setLineDash([state.width / 120, state.width / 160]);
  ctx.strokeRect(g.x, g.y, g.width, g.height);
  ctx.restore();
}

function withAlpha(color: string, alpha: number): string {
  const a = clamp01(alpha);
  if (color.startsWith('#')) {
    const hex = color.length === 4
      ? color.slice(1).split('').map((c) => c + c).join('')
      : color.slice(1);
    if (hex.length < 6) return `rgba(255,255,255,${a})`;
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    return `rgba(${r},${g},${b},${a})`;
  }
  if (color.startsWith('rgb(')) return color.replace('rgb(', 'rgba(').replace(')', `,${a})`);
  if (color.startsWith('rgba(')) return color.replace(/,[^,]*\)$/, `,${a})`);
  return color;
}

/** Linear easing re-exported for the export loop's progress reporting. */
export const progressEase = linear;
