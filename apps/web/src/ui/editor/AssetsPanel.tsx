import { useEffect, useMemo, useState } from 'react';
import { useEditor } from '../../state/store';
import { lyricCompositionTime } from '../../core/project/clock';
import { seekTo } from '../../media/session';
import { listAssets } from '../../storage/projectRepo';
import { formatClock } from '../../core/time';
import type { AssetRecord } from '../../core/types';

/**
 * Left-hand assets & layers navigator (Phase 2 of the redesign).
 *
 * One glanceable home for everything attached to the cut — original audio,
 * audio layers, scenes, media and narration — with jump-to actions. It never
 * owns editing controls: every action delegates to the same store commands the
 * inspector and workflow bar already use, and collapsing it changes nothing
 * about the project (contents live in the store, not in this component).
 */
export function AssetsPanel({ open, onClose, onImportSong, onImportImage, onAddAudioLayer, onOpenNarration, onOpenLyrics }: {
  open: boolean;
  onClose: () => void;
  onImportSong: () => void;
  onImportImage: () => void;
  onAddAudioLayer: () => void;
  onOpenNarration: () => void;
  onOpenLyrics: () => void;
}) {
  const project = useEditor((s) => s.project);
  const mediaState = useEditor((s) => s.media.state);
  const audioMissing = useEditor((s) => s.audioMissing);
  const playheadUs = useEditor((s) => s.playheadUs);
  const selectedIds = useEditor((s) => s.selectedIds);
  const imageAssetsVersion = useEditor((s) => s.imageAssetsVersion);
  const [images, setImages] = useState<AssetRecord[]>([]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void listAssets()
      .then((assets) => {
        if (!cancelled) setImages(assets.filter((asset) => asset.kind === 'image'));
      })
      .catch(() => { if (!cancelled) setImages([]); });
    return () => { cancelled = true; };
  }, [open, imageAssetsVersion]);

  const lines = useMemo(
    () => [...project.lyrics.lines].sort((a, b) => a.start - b.start),
    [project.lyrics.lines]
  );
  const currentLineId = useMemo(() => {
    const current = lines.find((line) => {
      const start = lyricCompositionTime(project, line.start);
      const end = lyricCompositionTime(project, line.end);
      return playheadUs >= start && playheadUs < end;
    });
    return current?.id ?? null;
  }, [lines, playheadUs, project]);

  if (!open) return null;

  const voiceover = project.voiceover;
  const audioReady = mediaState === 'READY' && !audioMissing;

  return (
    <aside className="ed-assets" aria-label="Project assets" id="ed-assets">
      <div className="ed-assets-head">
        <span className="ed-panel-label" style={{ margin: 0 }}>Assets</span>
        <button className="ed-panel-close" type="button" onClick={onClose} aria-label="Close assets panel">✕</button>
      </div>

      <section className="ed-assets-section" aria-label="Audio">
        <h3 className="ed-group-title">Audio</h3>
        {project.audio ? (
          <>
            <p className="ed-assets-row" data-state={audioMissing ? 'warn' : audioReady ? 'ok' : 'pending'}>
              <span className="ed-assets-name" title={project.audio.fileName}>{project.audio.fileName}</span>
              <span className="mono ed-assets-meta">{formatClock(project.audio.durationUs)}</span>
            </p>
            <p className="ed-hint">
              {audioMissing ? 'Not available in this browser — re-link to restore playback.'
                : audioReady ? 'Ready · analysed locally.'
                : 'Linked — decoding and analysis pending.'}
            </p>
            <div className="ed-row" style={{ gap: 6 }}>
              <button className="btn btn-sm btn-ghost" type="button" onClick={onImportSong} disabled={mediaState === 'IMPORTING'}>
                {audioMissing ? 'Re-link song' : 'Replace song'}
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="ed-hint">No song yet. A song anchors timing, waveform and export audio.</p>
            <button className="btn btn-sm btn-primary" type="button" onClick={onImportSong}>Import a song</button>
          </>
        )}
        <p className="ed-assets-row" style={{ marginTop: 6 }}>
          <span>{project.audioCues.length} audio layer{project.audioCues.length === 1 ? '' : 's'}</span>
          <button className="btn btn-sm btn-ghost" type="button" onClick={onAddAudioLayer}>Add layer</button>
        </p>
      </section>

      <section className="ed-assets-section" aria-label="Scenes">
        <h3 className="ed-group-title">Scenes</h3>
        {lines.length === 0 ? (
          <>
            <p className="ed-hint">No scenes yet. Paste a script, import lyrics, or add a scene.</p>
            <button className="btn btn-sm btn-ghost" type="button" onClick={onOpenLyrics}>Open script panel</button>
          </>
        ) : (
          <>
            <div className="ed-assets-list">
              {lines.slice(0, 60).map((line, index) => (
                <button
                  key={line.id}
                  type="button"
                  className="ed-assets-item"
                  data-selected={selectedIds.includes(line.id) ? 'true' : undefined}
                  data-current={currentLineId === line.id ? 'true' : undefined}
                  onClick={() => {
                    useEditor.getState().setSelection([line.id]);
                    seekTo(lyricCompositionTime(useEditor.getState().project, line.start));
                  }}
                >
                  <span className="mono ed-assets-index">{String(index + 1).padStart(2, '0')}</span>
                  <span className="ed-assets-name">{line.text || line.scene?.kicker || 'Empty scene'}</span>
                  <span className="mono ed-assets-meta">{formatClock(line.start)}</span>
                </button>
              ))}
              {lines.length > 60 ? <p className="ed-hint" style={{ padding: '0 6px' }}>Showing 60 of {lines.length} — open the script panel for the full list.</p> : null}
            </div>
            <button className="btn btn-sm btn-ghost" type="button" onClick={onOpenLyrics}>Open script panel</button>
          </>
        )}
      </section>

      <section className="ed-assets-section" aria-label="Media">
        <h3 className="ed-group-title">Media</h3>
        <p className="ed-hint">
          {images.length === 0 ? 'No background or character images imported yet.' : `${images.length} image${images.length === 1 ? '' : 's'} in this project.`}
        </p>
        <button className="btn btn-sm btn-ghost" type="button" onClick={onImportImage}>Import image</button>
      </section>

      <section className="ed-assets-section" aria-label="Narration">
        <h3 className="ed-group-title">Narration</h3>
        {voiceover ? (
          <p className="ed-assets-row" data-state="ok">
            <span className="ed-assets-name">{voiceover.fileName}</span>
            <span className="mono ed-assets-meta">{formatClock(voiceover.durationUs)}</span>
          </p>
        ) : (
          <p className="ed-hint">No local narration yet — generate speech from scenes with Piper (offline).</p>
        )}
        <button className="btn btn-sm btn-ghost" type="button" onClick={onOpenNarration}>Open voiceover</button>
      </section>
    </aside>
  );
}
