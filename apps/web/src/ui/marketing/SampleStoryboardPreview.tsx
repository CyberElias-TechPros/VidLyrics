import { useEffect, useRef, useState } from 'react';
import moonbotAssetUrl from '../../../../../examples/assets/moonbot.png?url';
import moonbotProjectText from '../../../../../examples/moonbot-explainer.vidlyricsproject?raw';

/** Render an actual sample frame through the same scene/frame pipeline as preview and export. */
export function SampleStoryboardPreview() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const render = async () => {
      try {
        const [projectModule, sceneModule, frameModule, measureModule] = await Promise.all([
          import('../../core/project/migrate'),
          import('../../core/render/scene'),
          import('../../core/render/frame'),
          import('../../media/canvasMeasurer')
        ]);
        const { project } = projectModule.loadProjectJson(JSON.parse(moonbotProjectText));
        const spriteLine = project.lyrics.lines.find(line => (line.scene?.sprites?.length ?? 0) > 0);
        const sprite = spriteLine?.scene?.sprites?.[0];
        const canvas = canvasRef.current;
        if (!sprite || !spriteLine || !canvas) throw new Error('The licensed sample frame is incomplete.');

        const image = new Image();
        image.src = moonbotAssetUrl;
        await image.decode();
        if (cancelled) return;

        const scene = sceneModule.buildScene(project, { assets: { images: new Map([[sprite.assetId, image]]) } });
        // The CSS preview is tiny; render a half-resolution frame to keep its memory cost bounded.
        const scale = 0.5;
        canvas.width = Math.round(scene.width * scale);
        canvas.height = Math.round(scene.height * scale);
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Canvas rendering is unavailable.');
        context.setTransform(scale, 0, 0, scale, 0, 0);
        const measure = measureModule.createMeasureFn(project.design.typography.fontStack);
        const sampleTime = Math.min(spriteLine.end, spriteLine.start + 650_000);
        frameModule.renderFrame(context, scene, sampleTime, { measure });
        if (!cancelled) setReady(true);
      } catch {
        if (!cancelled) setFailed(true);
      }
    };
    void render();
    return () => { cancelled = true; };
  }, []);

  return (
    <div className="pipeline-sample-art">
      <canvas
        ref={canvasRef}
        role={ready ? 'img' : undefined}
        aria-label={ready ? 'Moonbot sample scene frame rendered by the shared VidLyrics renderer' : undefined}
        aria-hidden={!ready}
        style={{ display: ready ? 'block' : 'none' }}
      />
      {!ready ? (
        <img src={moonbotAssetUrl} width="96" height="120" alt="Moonbot, original transparent CC0 character artwork included with the sample project" loading="lazy" />
      ) : null}
      {failed ? <span className="sr-only">The sample preview could not be rendered; the downloadable artwork remains available.</span> : null}
    </div>
  );
}
