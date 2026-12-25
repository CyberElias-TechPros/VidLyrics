import type { DeliveryPlan } from '../../media/export/delivery';
import { useEffect, useMemo, useRef, useState } from 'react';
import { PROOF_MAX_SECONDS, outputFrameAtTime, outputFrameCount, outputFrameTimeUs, planVideoFrames, validateFrameOutput } from '../../core/export/frames';
import { suggestedFileName } from '../../core/export/subtitles';
import { projectTimelineDurationUs } from '../../core/project/production';
import { inspectReviewFrame, selectReviewSamples, type ReviewSample } from '../../core/render/review';
import type { ExportSettings, Project } from '../../core/types';
import { downloadBlob } from '../../media/export/encoder';
import { createOutputPainter, outputFit } from '../../media/export/framePainter';
import { renderFramePng, renderReviewSheet, thumbnailSize } from '../../media/export/reviewImages';
import { prepareFrameReview } from '../../media/session';
import { useEditor } from '../../state/store';
import { useDeliveryPlan } from './useDeliveryPlan';
import { useDialogFocus } from './dialogFocus';
import { translate, type MessageKey } from '../../core/i18n/i18n';
import { useT } from '../useT';

type Prepared = Awaited<ReturnType<typeof prepareFrameReview>>;

function seconds(us: number): string { return (us / 1_000_000).toFixed(6); }

function SampleTile({ review, output, sample, selected, onSelect }: {
  review: Prepared; output: ExportSettings; sample: ReviewSample; selected: boolean; onSelect: () => void;
}) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const { width, height } = thumbnailSize(output, 266);
  const timeUs = outputFrameTimeUs(output, sample.frame);
  const [noteCount, setNoteCount] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    try {
      const state = createOutputPainter(ref.current, review.scene, review.measure)(timeUs);
      setNoteCount(inspectReviewFrame(review.scene, state).warnings.length);
    } catch {
      setNoteCount(1);
    }
  }, [review, timeUs, width, height]);
  return (
    <button type="button" className="ed-frame-sample" aria-pressed={selected}
      aria-label={`${translate('frame.tileAria', { label: sample.label, frame: sample.frame, time: seconds(timeUs) })}${noteCount ? translate(noteCount === 1 ? 'frame.tileNoteOne' : 'frame.tileNoteMany', { n: noteCount }) : ''}`}
      onClick={onSelect}>
      <canvas ref={ref} width={width} height={height} aria-hidden="true" />
      <span>{sample.label} <strong>#{sample.frame}</strong></span>
      <small>{translate('frame.tileSeconds', { time: seconds(timeUs) })}{noteCount ? translate('frame.tileWarn', { n: noteCount }) : ''}</small>
    </button>
  );
}

export function FrameReviewDialog({ project, output, initialTimeUs, canProof, onClose, onShowFrame, onProof }: {
  project: Project;
  output: ExportSettings;
  initialTimeUs: number;
  canProof: boolean;
  onClose: () => void;
  onShowFrame: (timeUs: number) => void;
  onProof: (plan: DeliveryPlan, separateWav: boolean) => void;
}) {
  const t = useT();
  const errors = useMemo(() => validateFrameOutput(output), [output]);
  const count = errors.length ? 0 : outputFrameCount(output);
  const timelineUs = useMemo(() => projectTimelineDurationUs(project), [project]);
  const [frame, setFrame] = useState(() => count ? outputFrameAtTime(output, initialTimeUs) : 0);
  const { delivery } = useDeliveryPlan(project, output, canProof && count > 0, frame);
  const [wavConsent, setWavConsent] = useState<typeof delivery>(null);
  const wantsWav = Boolean(delivery?.plan?.placements.length && !delivery.plan.audio);
  const allowWav = wantsWav && wavConsent === delivery;
  const [frameEntry, setFrameEntry] = useState<string | null>(null);
  const [review, setReview] = useState<Prepared | null>(null);
  const [prepareError, setPrepareError] = useState('');
  const [paintError, setPaintError] = useState('');
  const [inspection, setInspection] = useState<ReturnType<typeof inspectReviewFrame> | null>(null);
  const [download, setDownload] = useState<'still' | 'sheet' | null>(null);
  const [downloadStatus, setDownloadStatus] = useState('');
  const [downloadError, setDownloadError] = useState('');
  const dialogRef = useDialogFocus(true, onClose);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const selection = useRef<HTMLDivElement | null>(null);
  const lifetime = useRef<AbortController | null>(null);
  const downloading = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    if (count) {
      void prepareFrameReview(project, controller.signal).then(prepared => {
        if (!controller.signal.aborted) setReview(prepared);
      }, error => {
        if (!controller.signal.aborted) setPrepareError(error instanceof Error ? error.message : 'The scene could not be loaded.');
      });
    }
    return () => controller.abort();
  }, [project, count]);

  const timeUs = outputFrameTimeUs(output, frame);
  const preview = thumbnailSize(output, 720);
  useEffect(() => {
    if (!review || !canvas.current) return;
    try {
      const state = createOutputPainter(canvas.current, review.scene, review.measure)(timeUs);
      setInspection(inspectReviewFrame(review.scene, state));
      setPaintError('');
    } catch (error) {
      setInspection(null);
      setPaintError(error instanceof Error ? error.message : 'This frame could not be drawn.');
    }
  }, [review, timeUs, preview.width, preview.height]);

  const samples = useMemo(() => review ? selectReviewSamples(review.scene, output) : [], [review, output]);
  const proof = count ? planVideoFrames(output, frame) : null;
  const fit = review ? outputFit(review.scene, output.width, output.height) : null;
  const beyondTimeline = timeUs > timelineUs;
  const hasBars = !!fit && Math.max(fit.left, fit.top) >= 0.5;
  const chooseFrame = (next: number) => {
    setFrame(Math.max(0, Math.min(count - 1, next)));
    setFrameEntry(null);
    setDownloadStatus('');
  };

  const savePng = async (kind: 'still' | 'sheet') => {
    const signal = lifetime.current?.signal;
    if (!review || !signal || signal.aborted || downloading.current) return;
    downloading.current = true;
    setDownload(kind);
    setDownloadStatus('');
    setDownloadError('');
    try {
      const blob = kind === 'still' ? await renderFramePng(review.scene, review.measure, output, frame)
        : await renderReviewSheet(review.scene, review.measure, output, samples, project.meta.title);
      if (signal.aborted || useEditor.getState().project !== project) return;
      const file = suggestedFileName(project, kind === 'still' ? `-frame-${frame}.png` : '-contact-sheet.png');
      downloadBlob(blob, file);
      setDownloadStatus(`Downloaded ${file}`);
    } catch (error) {
      if (!signal.aborted) setDownloadError(error instanceof Error ? error.message : 'The PNG could not be created.');
    } finally {
      downloading.current = false;
      if (!signal.aborted) setDownload(null);
    }
  };

  return (
    <div className="ed-crop-backdrop" onClick={onClose}>
      <section ref={dialogRef} className="ed-crop-dialog ed-frame-review" role="dialog" aria-modal="true"
        aria-labelledby="ed-frame-heading" aria-describedby="ed-frame-description" tabIndex={-1}
        onClick={event => event.stopPropagation()}
        onKeyDown={event => {
          if (!count || event.altKey || event.ctrlKey || event.metaKey || event.target instanceof HTMLInputElement) return;
          if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault();
            chooseFrame(frame + (event.key === 'ArrowLeft' ? -1 : 1));
          }
        }}>
        <header className="ed-crop-dialog-head">
          <div>
            <h2 id="ed-frame-heading">{t('frame.heading')}</h2>
            <p id="ed-frame-description">{t('frame.desc')}</p>
          </div>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onClose}>{t('common.close')}</button>
        </header>

        {errors.length ? <div className="ed-banner" data-kind="warning">
          <h3>{t('frame.checkExport')}</h3>
          <ul>{errors.map(error => <li key={error}>{error}</li>)}</ul>
        </div> : null}
        {!review && count > 0 && !prepareError ? <p role="status" className="ed-hint">{t('frame.preparing')}</p> : null}
        {prepareError && <p className="ed-banner" data-kind="error" role="alert">{prepareError}</p>}
        {review && count > 0 ? <>
          <div className="ed-frame-workspace">
            <div className="ed-frame-monitor">
              <canvas ref={canvas} width={preview.width} height={preview.height} role="img" aria-label={t('frame.previewAria', { frame })} />
            </div>
            <div className="ed-frame-controls">
              <div ref={selection} className="ed-frame-readout" tabIndex={-1} aria-live="polite">
                <strong>{t('frame.frameN', { frame })} <small>{t('frame.ofCount', { count })}</small></strong>
                <span className="mono">{t('frame.cutTime', { time: seconds(timeUs) })}</span>
              </div>
              <p className="ed-hint">{t('frame.outputSpec', { width: output.width, height: output.height, fps: output.fps })}<br />{t('frame.rangeSpec', { start: seconds(output.rangeStartUs), end: seconds(output.rangeEndUs) })}</p>
              <div className="ed-frame-actions">
                <button className="btn btn-sm btn-ghost" type="button" disabled={frame === 0} onClick={() => chooseFrame(frame - 1)}>{t('frame.previous')}</button>
                <button className="btn btn-sm btn-ghost" type="button" disabled={frame === count - 1} onClick={() => chooseFrame(frame + 1)}>{t('frame.next')}</button>
              </div>
              <input className="ed-scrub ed-frame-slider" type="range" min={0} max={Math.max(1, count - 1)} step={1} value={frame}
                aria-label={t('frame.sliderAria')} aria-valuetext={t('frame.sliderValue', { frame, time: seconds(timeUs) })} disabled={count < 2}
                onChange={event => chooseFrame(Number(event.target.value))} />
              <form className="ed-frame-go" onSubmit={event => {
                event.preventDefault();
                if (frameEntry !== null && frameEntry !== '') chooseFrame(Number(frameEntry));
              }}>
                <label className="ed-field">
                  <span className="ed-panel-label">{t('frame.frameIndex')}</span>
                  <input className="ed-input" type="number" min={0} max={count - 1} step={1} value={frameEntry ?? frame}
                    onChange={event => setFrameEntry(event.target.value)} />
                </label>
                <button type="submit" className="btn btn-sm btn-ghost">{t('frame.goTo')}</button>
              </form>
              {inspection && <div className="ed-frame-inspection">
                <span className="ed-panel-label">{inspection.section}</span>
                {inspection.text && <p>{inspection.text}</p>}
                {inspection.warnings.length > 0 && <ul>{inspection.warnings.map(note => <li key={note}>{note}</li>)}</ul>}
              </div>}
              {hasBars && <p className="ed-hint">{t('frame.hasBars')}</p>}
              {paintError && <p role="alert" className="ed-banner" data-kind="error">{paintError}</p>}
              <div className="ed-frame-actions">
                <button className="btn btn-sm btn-primary" type="button" disabled={!!download || !!paintError}
                  onClick={() => void savePng('still')}>{t(download === 'still' ? 'frame.savingFrame' : 'frame.downloadFrame')}</button>
                <button className="btn btn-sm btn-ghost" type="button" disabled={beyondTimeline} onClick={() => onShowFrame(timeUs)}>{t('frame.showOnTimeline')}</button>
              </div>
              {beyondTimeline && <p className="ed-hint">{t('frame.tailHint')}</p>}
              <div className="ed-frame-proof">
                <button className="btn btn-sm btn-ghost" type="button" disabled={!canProof || !delivery?.plan || (wantsWav && !allowWav) || !!download || !!paintError}
                  onClick={() => { if (delivery?.plan) onProof(delivery.plan, allowWav); }}>{t('frame.proofBtn')}</button>
                <p className="ed-hint">{canProof && proof
                  ? t('frame.proofReady', { max: PROOF_MAX_SECONDS, n: proof.frameCount })
                  : t('frame.proofFallback')}</p>
                {delivery?.plan ? <p className="ed-hint">{t('frame.plannedProof', { format: delivery.plan.format })}</p> : delivery?.error ? <p className="ed-hint">{delivery.error}</p> : null}
                {wantsWav && <label className="ed-row"><input type="checkbox" checked={allowWav} onChange={e => setWavConsent(e.target.checked ? delivery : null)} /> {t('frame.allowWav')}</label>}
              </div>
            </div>
          </div>
          <div className="ed-frame-sheet-head">
            <div><h3>{t('frame.contactSheet')}</h3><p className="ed-hint">{t('frame.contactSheetHint')}</p></div>
            <button className="btn btn-sm btn-ghost" type="button" disabled={!!download || samples.length === 0}
              onClick={() => void savePng('sheet')}>{t(download === 'sheet' ? 'frame.savingSheet' : 'frame.downloadSheet')}</button>
          </div>
          <div className="ed-frame-samples" role="group" aria-label={t('frame.samplesAria')}>
            {samples.map(sample => <SampleTile key={sample.frame} review={review} output={output} sample={sample} selected={sample.frame === frame}
              onSelect={() => { chooseFrame(sample.frame); selection.current?.focus(); }} />)}
          </div>
          {downloadStatus && <p className="ed-hint" role="status">{downloadStatus}</p>}
          {downloadError && <p className="ed-banner" data-kind="error" role="alert">{downloadError}</p>}
        </> : null}
      </section>
    </div>
  );
}
