import { useEffect, useMemo, useState } from 'react';
import { useEditor } from '../../state/store';
import { lyricCompositionTime } from '../../core/project/clock';
import { seekTo } from '../../media/session';
import { listAssets } from '../../storage/projectRepo';
import { formatClock } from '../../core/time';
import { useT } from '../useT';
import { translate } from '../../core/i18n/i18n';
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
  const t = useT();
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
    <aside className="ed-assets" aria-label={t('editor.railAssets')} id="ed-assets">
      <div className="ed-assets-head">
        <span className="ed-panel-label" style={{ margin: 0 }}>{t('assets.title')}</span>
        <button className="ed-panel-close" type="button" onClick={onClose} aria-label={t('assets.close')}>✕</button>
      </div>

      <section className="ed-assets-section" aria-label={t('assets.audio')}>
        <h3 className="ed-group-title">{t('assets.audio')}</h3>
        {project.audio ? (
          <>
            <p className="ed-assets-row" data-state={audioMissing ? 'warn' : audioReady ? 'ok' : 'pending'}>
              <span className="ed-assets-name" title={project.audio.fileName}>{project.audio.fileName}</span>
              <span className="mono ed-assets-meta">{formatClock(project.audio.durationUs)}</span>
            </p>
            <p className="ed-hint">
              {audioMissing ? t('assets.audioMissing')
                : audioReady ? t('assets.audioReady')
                : t('assets.audioLinked')}
            </p>
            <div className="ed-row" style={{ gap: 6 }}>
              <button className="btn btn-sm btn-ghost" type="button" onClick={onImportSong} disabled={mediaState === 'IMPORTING'}>
                {audioMissing ? t('assets.relinkSong') : t('assets.replaceSong')}
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="ed-hint">{t('assets.noSong')}</p>
            <button className="btn btn-sm btn-primary" type="button" onClick={onImportSong}>{t('assets.importSong')}</button>
          </>
        )}
        <p className="ed-assets-row" style={{ marginTop: 6 }}>
          <span>{translate('assets.audioLayers', { n: project.audioCues.length, s: project.audioCues.length === 1 ? '' : 's' })}</span>
          <button className="btn btn-sm btn-ghost" type="button" onClick={onAddAudioLayer}>{t('assets.addLayer')}</button>
        </p>
      </section>

      <section className="ed-assets-section" aria-label={t('assets.scenes')}>
        <h3 className="ed-group-title">{t('assets.scenes')}</h3>
        {lines.length === 0 ? (
          <>
            <p className="ed-hint">{t('assets.noScenes')}</p>
            <button className="btn btn-sm btn-ghost" type="button" onClick={onOpenLyrics}>{t('assets.openScript')}</button>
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
                  <span className="ed-assets-name">{line.text || line.scene?.kicker || t('assets.emptyScene')}</span>
                  <span className="mono ed-assets-meta">{formatClock(line.start)}</span>
                </button>
              ))}
              {lines.length > 60 ? <p className="ed-hint" style={{ padding: '0 6px' }}>{t('assets.showing', { n: lines.length })}</p> : null}
            </div>
            <button className="btn btn-sm btn-ghost" type="button" onClick={onOpenLyrics}>{t('assets.openScript')}</button>
          </>
        )}
      </section>

      <section className="ed-assets-section" aria-label={t('assets.media')}>
        <h3 className="ed-group-title">{t('assets.media')}</h3>
        <p className="ed-hint">
          {images.length === 0 ? t('assets.noImages') : t('assets.imagesCount', { n: images.length, s: images.length === 1 ? '' : 's' })}
        </p>
        <button className="btn btn-sm btn-ghost" type="button" onClick={onImportImage}>{t('assets.importImage')}</button>
      </section>

      <section className="ed-assets-section" aria-label={t('assets.narration')}>
        <h3 className="ed-group-title">{t('assets.narration')}</h3>
        {voiceover ? (
          <p className="ed-assets-row" data-state="ok">
            <span className="ed-assets-name">{voiceover.fileName}</span>
            <span className="mono ed-assets-meta">{formatClock(voiceover.durationUs)}</span>
          </p>
        ) : (
          <p className="ed-hint">{t('assets.noNarration')}</p>
        )}
        <button className="btn btn-sm btn-ghost" type="button" onClick={onOpenNarration}>{t('assets.openVoiceover')}</button>
      </section>
    </aside>
  );
}
