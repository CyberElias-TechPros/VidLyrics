import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useEditor } from '../../state/store';
import { ASPECTS } from '../../core/design/tokens';
import { buildScene, compositionSize } from '../../core/render/scene';
import { renderFrame } from '../../core/render/frame';
import { createMeasureFn } from '../../media/canvasMeasurer';
import { getSceneImages } from '../../media/session';
import { useRafLoop } from '../../lib/hooks';
import { formatTimecode } from '../../core/time';
import { useDialogFocus } from './dialogFocus';
import type { Project } from '../../core/types';

const REVIEW_ASPECTS = ASPECTS.filter(aspect => ['16:9', '9:16', '1:1', '4:5'].includes(aspect.id));

/** Render a non-destructive output-format preview through the exact export renderer. */
function AspectCropCard({ project, aspect, timeUs, spectrum, beatGrid, imageAssetsVersion }: {
  project: Project;
  aspect: (typeof REVIEW_ASPECTS)[number];
  timeUs: number;
  spectrum: ReturnType<typeof useEditor.getState>['spectrum'];
  beatGrid: ReturnType<typeof useEditor.getState>['beatGrid'];
  imageAssetsVersion: number;
}) {
  const reduceMotion = useEditor((s) => s.reduceMotion);
  const previewProject = useMemo(() => ({
    ...project,
    design: { ...project.design, aspectId: aspect.id }
  }), [project, aspect.id]);
  const scene = useMemo(() => buildScene(previewProject, {
    spectrum,
    beatGrid,
    reduceMotion,
    assets: { images: getSceneImages() },
    pixelRatio: 1,
    durationUs: null
  }), [previewProject, spectrum, beatGrid, reduceMotion, imageAssetsVersion]);
  const measure = useMemo(() => createMeasureFn(previewProject.design.typography.fontStack), [previewProject.design.typography.fontStack]);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const { width, height } = compositionSize(previewProject.design);
  const scale = 280 / Math.max(width, height);
  const canvasWidth = Math.max(1, Math.round(width * scale));
  const canvasHeight = Math.max(1, Math.round(height * scale));
  const safe = aspect.safeArea;
  const safeLabel = `safe ${Math.round(safe.top * 100)}% top · ${Math.round(safe.right * 100)}% sides · ${Math.round(safe.bottom * 100)}% bottom`;

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d', { alpha: false });
    if (!ctx) return;
    const scaleX = canvasWidth / scene.width;
    const scaleY = canvasHeight / scene.height;
    ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
    renderFrame(ctx, scene, timeUs, { measure, showGuides: false, showHeat: false });
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.strokeStyle = 'rgba(255, 214, 102, 0.9)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 4]);
    ctx.strokeRect(
      scene.box.contentLeft * scaleX,
      scene.box.contentTop * scaleY,
      scene.box.contentWidth * scaleX,
      scene.box.contentHeight * scaleY
    );
    ctx.restore();
  }, [canvasHeight, canvasWidth, measure, scene, timeUs]);

  return (
    <article className="ed-crop-card">
      <h3>{aspect.id}</h3>
      <p>{aspect.label} · {safeLabel}</p>
      <canvas
        ref={canvasRef}
        width={canvasWidth}
        height={canvasHeight}
        role="img"
        aria-label={`${aspect.id} output preview with safe-area boundary`}
      />
      <span className="mono">{width} × {height}</span>
    </article>
  );
}

function AspectCropDialog({ project, timeUs, spectrum, beatGrid, imageAssetsVersion, onClose }: {
  project: Project;
  timeUs: number;
  spectrum: ReturnType<typeof useEditor.getState>['spectrum'];
  beatGrid: ReturnType<typeof useEditor.getState>['beatGrid'];
  imageAssetsVersion: number;
  onClose: () => void;
}) {
  const dialogRef = useDialogFocus(true, onClose);
  return (
    <div className="ed-crop-backdrop" onClick={onClose}>
      <section
        ref={dialogRef}
        className="ed-crop-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ed-crop-title"
        aria-describedby="ed-crop-description"
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="ed-crop-dialog-head">
          <div>
            <h2 id="ed-crop-title">Aspect-ratio crop check</h2>
            <p id="ed-crop-description">These are read-only renders at {formatTimecode(timeUs)}. Dashed lines mark each format’s safe area; choosing a preview here does not change your project or export settings.</p>
          </div>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onClose}>Close</button>
        </header>
        <div className="ed-crop-grid">
          {REVIEW_ASPECTS.map(aspect => (
            <AspectCropCard
              key={aspect.id}
              project={project}
              aspect={aspect}
              timeUs={timeUs}
              spectrum={spectrum}
              beatGrid={beatGrid}
              imageAssetsVersion={imageAssetsVersion}
            />
          ))}
        </div>
      </section>
    </div>
  );
}

/**
 * Live preview.
 *
 * Calls the SAME renderFrame the exporter calls, against a scene built from the
 * same project. There is no second rendering implementation anywhere in the app,
 * which is the only way to guarantee the exported file matches what was seen.
 *
 * Redraw is driven by requestAnimationFrame and never by React state: the
 * playhead moves 60 times a second and re-rendering the component tree at that
 * rate is how editors get laggy.
 */
export function Preview({ onFrameReview, reviewDisabled }: { onFrameReview: () => void; reviewDisabled: boolean }) {
  const project = useEditor((s) => s.project);
  const spectrum = useEditor((s) => s.spectrum);
  const beatGrid = useEditor((s) => s.beatGrid);
  const reduceMotion = useEditor((s) => s.reduceMotion);
  const playheadUs = useEditor((s) => s.playheadUs);
  const playing = useEditor((s) => s.playing);
  const showGuides = useEditor((s) => s.showGuides);
  const showStageGuides = useEditor((s) => s.showStageGuides);
  const showHeat = useEditor((s) => s.showHeat);
  const imageAssetsVersion = useEditor((s) => s.imageAssetsVersion);
  const [cropReviewTimeUs, setCropReviewTimeUs] = useState<number | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const playheadRef = useRef(playheadUs);
  playheadRef.current = playheadUs;

  const { width, height } = compositionSize(project.design);
  const scene = useMemo(
    () =>
      buildScene(project, {
        spectrum,
        beatGrid,
        reduceMotion,
        assets: { images: getSceneImages() },
        pixelRatio: 1,
        durationUs: null
      }),
    [project, spectrum, beatGrid, reduceMotion, imageAssetsVersion]
  );

  const measure = useMemo(() => createMeasureFn(project.design.typography.fontStack), [project.design.typography.fontStack]);

  // Paint when the scene, visual flags, or scrubbed playhead changes while paused.
  useEffect(() => {
    if (playing) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;
    renderFrame(ctx, scene, playheadUs, { measure, showGuides, showStageGuides, showHeat });
  }, [scene, measure, showGuides, showStageGuides, showHeat, width, height, playheadUs, playing]);

  useRafLoop(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;
    renderFrame(ctx, scene, playheadRef.current, { measure, showGuides, showStageGuides, showHeat });
  }, playing);

  return (
    <div className="ed-preview">
      <canvas
        ref={canvasRef}
        width={width}
        height={height}
        className="ed-preview-canvas"
        style={{ aspectRatio: `${width} / ${height}`, width: 'auto', height: 'auto', maxWidth: '100%', maxHeight: '100%' }}
        role="img"
        aria-label={`Composition preview, ${width} by ${height} pixels`}
      />
      <div className="ed-preview-actions">
        <button type="button" className="btn btn-sm btn-ghost" onClick={event => { event.currentTarget.focus(); onFrameReview(); }} disabled={reviewDisabled}>Frame review</button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setCropReviewTimeUs(playheadUs)}>Compare aspect ratios</button>
      </div>
      <div className="ed-preview-overlay">
        <span>{width}×{height}</span>
        <span aria-hidden="true">·</span>
        <span>{project.export.fps} fps</span>
        <span aria-hidden="true">·</span>
        <span className="mono">{formatTimecode(playheadUs)}</span>
      </div>
      {cropReviewTimeUs !== null && typeof document !== 'undefined' ? createPortal(
        <AspectCropDialog
          project={project}
          timeUs={cropReviewTimeUs}
          spectrum={spectrum}
          beatGrid={beatGrid}
          imageAssetsVersion={imageAssetsVersion}
          onClose={() => setCropReviewTimeUs(null)}
        />,
        document.body
      ) : null}
    </div>
  );
}
