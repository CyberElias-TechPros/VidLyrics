import { useEffect, useMemo, useRef } from 'react';
import type { Scene } from '../../core/render/scene';
import { renderFrame } from '../../core/render/frame';
import { createMeasureFn } from '../../media/canvasMeasurer';
import { formatClock } from '../../core/time';

export function StoryboardThumbnail({ scene, lineId, title }: { scene: Scene; lineId: string; title: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const line = scene.lines.find(item => item.id === lineId);
  const measure = useMemo(() => createMeasureFn(scene.design.typography.fontStack), [scene.design.typography.fontStack]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !line) return;
    let cancelled = false;
    let observer: IntersectionObserver | null = null;

    const paint = () => {
      if (cancelled) return;
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) return;
      const width = canvas.width;
      const height = canvas.height;
      ctx.fillStyle = '#05060a';
      ctx.fillRect(0, 0, width, height);
      const fit = Math.min(width / scene.width, height / scene.height);
      ctx.setTransform(fit, 0, 0, fit, (width - scene.width * fit) / 2, (height - scene.height * fit) / 2);
      const timeUs = scene.introUs + line.start + Math.max(0, Math.round((line.end - line.start) / 2));
      renderFrame(ctx, scene, timeUs, { measure, showGuides: false, showHeat: false });
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    };

    const schedulePaint = () => {
      if (typeof document !== 'undefined' && document.fonts) {
        void document.fonts.ready.then(() => { if (!cancelled) paint(); });
      } else paint();
    };

    if (typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) {
          schedulePaint();
          observer?.disconnect();
        }
      }, { rootMargin: '120px' });
      observer.observe(canvas);
    } else schedulePaint();

    return () => {
      cancelled = true;
      observer?.disconnect();
    };
  }, [line, measure, scene]);

  return (
    <canvas
      ref={canvasRef}
      className="ed-storyboard-thumbnail"
      width={320}
      height={180}
      role="img"
      aria-label={`Frame preview for ${title} at ${line ? formatClock(line.start) : 'scene start'}`}
    />
  );
}
