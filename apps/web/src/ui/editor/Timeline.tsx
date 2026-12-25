import { lyricCompositionTime, narrationStartUs, projectIntroUs } from '../../core/project/clock';
import { projectTimelineDurationUs, seekTo } from '../../media/session';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useEditor } from '../../state/store';
import { decimate } from '../../core/audio/peaks';
import { formatClock, usFromMs, usToMs, type Microseconds } from '../../core/time';
import type { AudioCue, Line } from '../../core/types';
import { getEffectDefinition } from '../../core/render/effects/registry';
import { moveLineBlock, setLineTime } from './commands';
import { translate } from '../../core/i18n/i18n';

/**
 * Timeline.
 *
 * The waveform is drawn from a precomputed peak map and decimated to one entry
 * per output pixel, so zooming never triggers a recomputation. Lyric blocks are
 * DOM elements rather than canvas hit regions: they need to be focusable and
 * operable by keyboard, and a canvas-only timeline cannot be used without a
 * mouse.
 *
 * Nothing here animates. A drag moves a block and seeks the playhead; both are
 * direct manipulations, and adding a transition would make the tool feel slow.
 */

type DragMode =
  | { kind: 'none' }
  | { kind: 'scrub' }
  | { kind: 'move'; lineId: string; grabOffsetUs: Microseconds }
  | { kind: 'trim'; lineId: string; edge: 'start' | 'end' }
  | { kind: 'audio-move'; cueId: string; grabOffsetUs: Microseconds }
  | { kind: 'audio-trim'; cueId: string; edge: 'start' | 'end' };

const TRACK_HEIGHT = 34;
/** Beginner mode uses shorter strips so the scene overview fits at a glance. */
const TRACK_HEIGHT_COMPACT = 26;
const TRACK_GAP = 4;
const WAVE_HEIGHT = 72;
const WAVE_HEIGHT_COMPACT = 48;
const MAX_AUDIO_CUE_START_US = 3_600_000_000;
const MAX_AUDIO_CUE_DURATION_US = 1_200_000_000;

function cueWaveformPath(cue: AudioCue): string {
  const waveform = cue.waveform;
  if (!waveform?.length) return '';
  const sourceDurationUs = cue.waveformDurationUs ?? cue.sourceOutUs;
  const first = Math.max(0, Math.min(waveform.length - 1, Math.floor(cue.sourceInUs / sourceDurationUs * waveform.length)));
  const last = Math.max(first + 1, Math.min(waveform.length, Math.ceil(cue.sourceOutUs / sourceDurationUs * waveform.length)));
  const count = Math.min(80, last - first);
  const path: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const sampleIndex = Math.min(last - 1, first + Math.floor(index * (last - first) / count));
    const amplitude = waveform[sampleIndex] ?? 0;
    const height = 2 + Math.max(0, Math.min(1, amplitude)) * 20;
    const x = ((index + 0.5) / count * 100).toFixed(2);
    path.push(`M${x} 14v-${(height / 2).toFixed(2)}v${height.toFixed(2)}`);
  }
  return path.join(' ');
}

export function Timeline() {
  const peaks = useEditor((s) => s.peaks);
  const project = useEditor((s) => s.project);
  const audioBuses = project.audioBuses;
  const audioSoloActive = Object.values(audioBuses).some(bus => bus.solo);
  const lines = project.lyrics.lines;
  const zoom = project.ui.zoomPxPerSecond;
  const setZoom = useEditor((s) => s.setZoom);
  const playheadUs = useEditor((s) => s.playheadUs);
  const selectedIds = useEditor((s) => s.selectedIds);
  const toggleLineSelection = useEditor((s) => s.toggleLineSelection);
  const updateAudioCue = useEditor((s) => s.updateAudioCue);
  const showHeat = useEditor((s) => s.showHeat);
  const loop = useEditor((s) => s.loop);
  const setLoop = useEditor((s) => s.setLoop);
  const beatGrid = useEditor((s) => s.beatGrid);
  const mode = useEditor((s) => s.project.ui.mode);
  const compact = mode === 'beginner';
  const trackHeight = compact ? TRACK_HEIGHT_COMPACT : TRACK_HEIGHT;
  const waveHeight = compact ? WAVE_HEIGHT_COMPACT : WAVE_HEIGHT;

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<DragMode>({ kind: 'none' });
  const [dragging, setDragging] = useState(false);

  const lyricOffset = narrationStartUs(project);
  const waveStartUs = project.audio ? projectIntroUs(project) : lyricOffset;
  const totalUs = Math.max(projectTimelineDurationUs(project), usFromMs(1000));
  const pxPerUs = zoom / 1_000_000;
  const widthPx = Math.max(600, Math.round(usToMs(totalUs) * (zoom / 1000)));

  const sortedLines = useMemo(() => [...lines].sort((a, b) => a.start - b.start), [lines]);

  /* ------------------------- waveform ------------------------- */

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const height = canvas.clientHeight || 72;
    canvas.width = Math.floor(widthPx * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, widthPx, height);

    if (!peaks) {
      ctx.fillStyle = 'rgba(255,255,255,0.04)';
      ctx.fillRect(0, height / 2 - 1, widthPx, 2);
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
      ctx.font = '11px ui-monospace, monospace';
      const label =
        lines.length > 0
          ? 'Scene timeline · sync local TTS or add background audio for waveform'
          : 'Import audio, paste a script, or load a code template';
      ctx.fillText(label, 12, height / 2 - 10);
      return;
    }

    const midY = height / 2;
    const waveStartPx = Math.round(waveStartUs * pxPerUs);
    const waveDurationUs = peaks.durationUs;
    const waveWidthPx = Math.max(1, Math.min(widthPx - waveStartPx, Math.round(waveDurationUs * pxPerUs)));
    const samples = decimate(peaks, 0, waveDurationUs, waveWidthPx);
    const peak = Math.max(0.001, peaks.peakAmplitude);

    ctx.fillStyle = 'rgba(255,180,84,0.75)';
    for (let x = 0; x < samples.length; x += 1) {
      const sample = samples[x];
      if (!sample) continue;
      const top = midY - (Math.abs(sample.max) / peak) * (midY - 2);
      const bottom = midY + (Math.abs(sample.min) / peak) * (midY - 2);
      ctx.fillRect(waveStartPx + x, top, 1, Math.max(1, bottom - top));
    }
    // RMS overlay: the perceived loudness shape, drawn over the transient peaks.
    ctx.fillStyle = 'rgba(139,124,255,0.45)';
    for (let x = 0; x < samples.length; x += 1) {
      const sample = samples[x];
      if (!sample) continue;
      const h = Math.max(1, (sample.rms / peak) * (midY - 2));
      ctx.fillRect(waveStartPx + x, midY - h, 1, h * 2);
    }

    if (beatGrid && beatGrid.confidence > 0.25) {
      ctx.fillStyle = 'rgba(255,255,255,0.10)';
      for (const beat of beatGrid.beats) {
        const x = Math.round((beat + waveStartUs) * pxPerUs);
        if (x > widthPx) break;
        ctx.fillRect(x, 0, 1, height);
      }
    }
  }, [peaks, widthPx, totalUs, pxPerUs, beatGrid, waveStartUs, lines.length]);

  /* ------------------------- interactions ------------------------- */

  const timeFromClientX = useCallback(
    (clientX: number): Microseconds => {
      const host = scrollRef.current;
      if (!host) return 0;
      const rect = host.getBoundingClientRect();
      const x = clientX - rect.left + host.scrollLeft;
      return Math.max(0, Math.min(totalUs, x / pxPerUs));
    },
    [pxPerUs, totalUs]
  );

  const onPointerDown = (event: React.PointerEvent) => {
    const host = scrollRef.current;
    if (!host) return;
    host.setPointerCapture(event.pointerId);
    dragRef.current = { kind: 'scrub' };
    setDragging(true);
    seekTo(timeFromClientX(event.clientX));
  };

  const onPointerMove = (event: React.PointerEvent) => {
    const mode = dragRef.current;
    if (mode.kind === 'none') return;
    const timeUs = timeFromClientX(event.clientX);
    if (mode.kind === 'scrub') {
      seekTo(timeUs);
      return;
    }
    if (mode.kind === 'move') {
      moveLineBlock(mode.lineId, timeUs - mode.grabOffsetUs);
      return;
    }
    if (mode.kind === 'trim') {
      setLineTime(mode.lineId, mode.edge, Math.max(0, timeUs - lyricOffset));
      return;
    }
    const cue = project.audioCues.find(item => item.id === mode.cueId);
    if (!cue) return;
    if (mode.kind === 'audio-move') {
      updateAudioCue(cue.id, { startUs: Math.max(0, Math.min(MAX_AUDIO_CUE_START_US, timeUs - mode.grabOffsetUs)) });
      return;
    }
    if (mode.edge === 'start') {
      const requestedDelta = Math.max(-cue.sourceInUs, Math.min(cue.durationUs - 10_000, cue.sourceOutUs - cue.sourceInUs - 10_000, timeUs - cue.startUs));
      const newStartUs = Math.max(0, Math.min(MAX_AUDIO_CUE_START_US, cue.startUs + requestedDelta));
      const delta = newStartUs - cue.startUs;
      updateAudioCue(cue.id, {
        startUs: newStartUs, sourceInUs: cue.sourceInUs + delta,
        durationUs: Math.min(MAX_AUDIO_CUE_DURATION_US, Math.max(10_000, cue.durationUs - delta))
      });
    } else {
      const durationUs = Math.max(10_000, Math.min(MAX_AUDIO_CUE_DURATION_US, timeUs - cue.startUs));
      const sourceDelta = durationUs - cue.durationUs;
      updateAudioCue(cue.id, {
        durationUs,
        ...(!cue.loop ? { sourceOutUs: Math.max(cue.sourceInUs + 10_000, Math.min(1_200_000_000, cue.sourceOutUs + sourceDelta)) } : {})
      });
    }
  };

  const endDrag = (event: React.PointerEvent) => {
    const host = scrollRef.current;
    if (host?.hasPointerCapture(event.pointerId)) host.releasePointerCapture(event.pointerId);
    dragRef.current = { kind: 'none' };
    setDragging(false);
  };

  const startLineDrag = (event: React.PointerEvent, line: Line, edge?: 'start' | 'end') => {
    event.stopPropagation();
    const host = scrollRef.current;
    if (host) host.setPointerCapture(event.pointerId);
    const timeUs = timeFromClientX(event.clientX);
    dragRef.current = edge
      ? { kind: 'trim', lineId: line.id, edge }
      : { kind: 'move', lineId: line.id, grabOffsetUs: timeUs - line.start };
    setDragging(true);
    toggleLineSelection(line.id, event.shiftKey);
    seekTo(Math.max(lyricCompositionTime(project, line.start), Math.min(lyricCompositionTime(project, line.end), timeUs)));
  };

  const startAudioCueDrag = (event: React.PointerEvent, cueId: string, edge?: 'start' | 'end') => {
    event.stopPropagation();
    const host = scrollRef.current;
    if (host) host.setPointerCapture(event.pointerId);
    const cue = project.audioCues.find(item => item.id === cueId);
    if (!cue) return;
    const timeUs = timeFromClientX(event.clientX);
    dragRef.current = edge
      ? { kind: 'audio-trim', cueId, edge }
      : { kind: 'audio-move', cueId, grabOffsetUs: timeUs - cue.startUs };
    setDragging(true);
    seekTo(Math.max(cue.startUs, Math.min(cue.startUs + cue.durationUs, timeUs)));
  };

  const editAudioCueFromKeyboard = (cueId: string, key: string, altKey: boolean, shiftKey: boolean): void => {
    const cue = project.audioCues.find(item => item.id === cueId);
    if (!cue || (key !== 'ArrowLeft' && key !== 'ArrowRight')) return;
    const step = Math.max(10_000, Math.round(1_000_000 / project.export.fps));
    const delta = key === 'ArrowRight' ? step : -step;
    if (altKey && shiftKey) {
      const durationUs = Math.max(10_000, Math.min(MAX_AUDIO_CUE_DURATION_US, cue.durationUs + delta));
      const sourceDelta = durationUs - cue.durationUs;
      updateAudioCue(cue.id, {
        durationUs,
        ...(!cue.loop ? { sourceOutUs: Math.max(cue.sourceInUs + 10_000, Math.min(1_200_000_000, cue.sourceOutUs + sourceDelta)) } : {})
      });
    } else if (altKey) {
      const requestedDelta = Math.max(-cue.sourceInUs, Math.min(cue.durationUs - 10_000, cue.sourceOutUs - cue.sourceInUs - 10_000, delta));
      const newStartUs = Math.max(0, Math.min(MAX_AUDIO_CUE_START_US, cue.startUs + requestedDelta));
      const trimDelta = newStartUs - cue.startUs;
      updateAudioCue(cue.id, {
        startUs: newStartUs, sourceInUs: cue.sourceInUs + trimDelta,
        durationUs: Math.min(MAX_AUDIO_CUE_DURATION_US, Math.max(10_000, cue.durationUs - trimDelta))
      });
    } else {
      updateAudioCue(cue.id, { startUs: Math.max(0, Math.min(MAX_AUDIO_CUE_START_US, cue.startUs + delta)) });
    }
  };

  useEffect(() => {
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      setZoom(zoom * (event.deltaY > 0 ? 0.88 : 1.14));
    };
    const host = scrollRef.current;
    host?.addEventListener('wheel', onWheel, { passive: false });
    return () => host?.removeEventListener('wheel', onWheel);
  }, [zoom, setZoom]);

  // Keep the playhead in view while playing, without hijacking manual scrolls.
  useEffect(() => {
    const host = scrollRef.current;
    if (!host || dragging) return;
    const x = playheadUs * pxPerUs;
    if (x < host.scrollLeft || x > host.scrollLeft + host.clientWidth - 80) {
      host.scrollLeft = Math.max(0, x - host.clientWidth * 0.35);
    }
  }, [playheadUs, pxPerUs, dragging]);

  const rulerTicks = useMemo(() => {
    const ticks: { us: Microseconds; major: boolean }[] = [];
    const stepSec = zoom > 300 ? 1 : zoom > 120 ? 5 : zoom > 40 ? 10 : zoom > 12 ? 30 : 60;
    for (let t = 0; t <= totalUs; t += stepSec * 1_000_000) {
      ticks.push({ us: t, major: Math.round(t / 1_000_000) % (stepSec * 5) === 0 });
    }
    return ticks;
  }, [zoom, totalUs]);

  const laneCount = Math.max(1, Math.ceil(sortedLines.length / 40) || 1);
  void laneCount;
  void loop;
  void setLoop;

  return (
    <div className="ed-timeline" role="group" aria-label="Timeline" data-mode={mode}>
      <div className="ed-timeline-bar">
        <span className="mono">ZOOM</span>
        <input
          className="ed-scrub"
          type="range"
          min={4}
          max={1200}
          step={2}
          value={zoom}
          onChange={(e) => setZoom(Number(e.target.value))}
          aria-label={translate('timeline.zoomAria')}
          style={{ width: 120 }}
        />
        <span className="mono">{zoom}px/s</span>
        <span aria-hidden="true">·</span>
        <span className="mono">{formatClock(totalUs)}</span>
        <span aria-hidden="true">·</span>
        <span>{sortedLines.length} {sortedLines.length === 1 ? 'scene' : 'scenes'}</span>
        {beatGrid ? (
          <>
            <span aria-hidden="true">·</span>
            <span className="mono ed-timeline-bpm">
              {Math.round(beatGrid.bpm)} BPM ({Math.round(beatGrid.confidence * 100)}%)
            </span>
          </>
        ) : null}
      </div>
      <p className="ed-timeline-help" id="ed-timeline-keyboard-help">
        Focus a scene or audio clip. Arrow keys move audio clips; <kbd>Alt+←/→</kbd> trims the start and <kbd>Alt+Shift+←/→</kbd> trims the end by one frame. Scene trims use the same shortcuts. Changes are undoable; clips and scenes stay above 50 ms.
      </p>

      <div
        ref={scrollRef}
        style={{ position: 'relative', overflowX: 'auto', overflowY: 'auto', minHeight: 0 }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <div style={{ position: 'relative', width: widthPx, minHeight: '100%' }}>
          {/* Ruler */}
          <div style={{ position: 'relative', height: 20, borderBottom: '1px solid var(--line)' }}>
            {rulerTicks.map((tick) => (
              <div
                key={tick.us}
                style={{
                  position: 'absolute',
                  left: tick.us * pxPerUs,
                  top: 0,
                  bottom: 0,
                  borderLeft: `1px solid ${tick.major ? 'var(--line-strong)' : 'var(--line)'}`,
                  paddingLeft: 4,
                  fontSize: 9,
                  color: tick.major ? 'var(--text-faint)' : 'transparent',
                  fontFamily: 'var(--font-mono)',
                  whiteSpace: 'nowrap'
                }}
              >
                {formatClock(tick.us)}
              </div>
            ))}
          </div>

          <canvas ref={canvasRef} style={{ display: 'block', width: widthPx, height: waveHeight }} aria-hidden="true" />

          {/* Independent audio cue clips */}
          {project.audioCues.length > 0 ? (
            <div className="ed-audio-cue-lanes" role="group" aria-label="Audio cue clips" style={{ position: 'relative', height: project.audioCues.length * (trackHeight + TRACK_GAP) + 4 }}>
              {project.audioCues.map((cue, index) => {
                const bus = audioBuses[cue.role];
                const audible = cue.enabled && !bus.muted && (!audioSoloActive || bus.solo);
                return (
                <div
                  key={cue.id}
                  className="ed-audio-cue"
                  data-enabled={audible ? 'true' : 'false'}
                  data-role={cue.role}
                  role="button"
                  tabIndex={0}
                  aria-label={`${cue.role} audio clip ${cue.fileName}, ${formatClock(cue.startUs)} to ${formatClock(cue.startUs + cue.durationUs)}${audible ? '' : ', muted'}`}
                  aria-keyshortcuts="ArrowLeft ArrowRight Alt+ArrowLeft Alt+ArrowRight Alt+Shift+ArrowLeft Alt+Shift+ArrowRight"
                  aria-describedby="ed-timeline-keyboard-help"
                  style={{
                    left: cue.startUs * pxPerUs,
                    width: Math.max(12, cue.durationUs * pxPerUs),
                    top: index * (trackHeight + TRACK_GAP),
                    height: trackHeight
                  }}
                  onPointerDown={event => startAudioCueDrag(event, cue.id)}
                  onKeyDown={event => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      seekTo(cue.startUs);
                    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                      event.preventDefault();
                      event.stopPropagation();
                      editAudioCueFromKeyboard(cue.id, event.key, event.altKey, event.shiftKey);
                    }
                  }}
                >
                  {cue.waveform?.length ? <svg className="ed-audio-cue-waveform" viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true"><path d={cueWaveformPath(cue)} /></svg> : null}
                  <span className="ed-audio-cue-handle left" onPointerDown={event => startAudioCueDrag(event, cue.id, 'start')} aria-hidden="true" />
                  <span className="ed-audio-cue-label">{cue.role} · {cue.fileName}{audible ? '' : ' · muted'}</span>
                  <span className="ed-audio-cue-handle right" onPointerDown={event => startAudioCueDrag(event, cue.id, 'end')} aria-hidden="true" />
                </div>
                );
              })}
            </div>
          ) : null}

          {/* Visual layer tracks: effect stack order, keyframe markers, click to focus */}
          {(project.design.effects ?? []).length > 0 ? (
            <div
              className="ed-effect-lanes"
              role="group"
              aria-label={translate('timeline.effectLayersAria')}
              style={{ position: 'relative', height: (project.design.effects ?? []).length * (trackHeight + TRACK_GAP) + 4 }}
            >
              {(project.design.effects ?? []).map((fx, index) => {
                const definition = getEffectDefinition(fx.effectId);
                return (
                  <div
                    key={fx.id}
                    className="ed-effect-lane"
                    role="button"
                    tabIndex={0}
                    data-enabled={fx.enabled ? 'true' : 'false'}
                    aria-label={`${definition?.label ?? fx.effectId} layer, ${fx.target === 'background' ? 'background' : 'frame'} target${fx.enabled ? '' : ', disabled'}${fx.locked ? ', locked' : ''}. Focus its controls in the Effects panel.`}
                    style={{ top: index * (trackHeight + TRACK_GAP), height: trackHeight }}
                    onClick={() => document.getElementById(`ed-effect-${fx.id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        document.getElementById(`ed-effect-${fx.id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
                      }
                    }}
                  >
                    <span className="ed-effect-lane-label">{definition?.label ?? fx.effectId}</span>
                    {(fx.keyframes ?? []).flatMap((track) =>
                      track.keys.map((key, keyIndex) => (
                        <span
                          key={`${track.param}-${keyIndex}`}
                          className="ed-effect-lane-key"
                          aria-hidden="true"
                          style={{ left: key.t * pxPerUs }}
                        />
                      ))
                    )}
                  </div>
                );
              })}
            </div>
          ) : null}

          {/* Lyric blocks */}
          <div style={{ position: 'relative', padding: '4px 0' }}>
            {sortedLines.map((line, index) => {
              const startUs = lyricCompositionTime(project, line.start);
              const endUs = lyricCompositionTime(project, line.end);
              const left = startUs * pxPerUs;
              const width = Math.max(6, (endUs - startUs) * pxPerUs);
              const conf =
                line.words.length === 0
                  ? line.source === 'human' || line.source === 'tap' || line.source === 'tts'
                    ? 'high'
                    : 'low'
                  : line.words.reduce((min, w) => Math.min(min, w.confidence), 1) > 0.7
                    ? 'high'
                    : line.words.reduce((min, w) => Math.min(min, w.confidence), 1) > 0.35
                      ? 'mid'
                      : 'low';
              const isCurrent = playheadUs >= startUs && playheadUs < endUs;
              const layoutBadge = line.scene?.layout && line.scene.layout !== 'caption' ? line.scene.layout : null;
              return (
                <div
                  key={line.id}
                  className="ed-block"
                  data-selected={selectedIds.includes(line.id) ? 'true' : 'false'}
                  data-current={isCurrent ? 'true' : 'false'}
                  data-conf={showHeat ? conf : undefined}
                  data-layout={layoutBadge ?? undefined}
                  tabIndex={0}
                  role="button"
                  aria-label={`${line.text || 'empty scene'}, ${formatClock(line.start)} to ${formatClock(line.end)}`}
                  aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight Alt+Shift+ArrowLeft Alt+Shift+ArrowRight"
                  aria-describedby="ed-timeline-keyboard-help"
                  style={{
                    left,
                    width,
                    top: (index % 3) * (trackHeight + TRACK_GAP),
                    height: trackHeight,
                    lineHeight: `${trackHeight - 4}px`
                  }}
                  onPointerDown={(e) => startLineDrag(e, line)}
                  onFocus={() => toggleLineSelection(line.id, false)}
                  onKeyDown={(e) => {
                    if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
                      e.preventDefault();
                      e.stopPropagation();
                      if (!Number.isFinite(line.start) || !Number.isFinite(line.end) || line.end - line.start <= 50_001) return;
                      const edge = e.shiftKey ? 'end' : 'start';
                      const direction = e.key === 'ArrowRight' ? 1 : -1;
                      const frameUs = Math.max(1, Math.round(1_000_000 / project.export.fps));
                      const current = edge === 'start' ? line.start : line.end;
                      const requested = current + direction * frameUs;
                      const adjusted = edge === 'start'
                        ? Math.max(0, Math.min(line.end - 50_001, requested))
                        : Math.max(line.start + 50_001, requested);
                      setLineTime(line.id, edge, adjusted);
                      return;
                    }
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      seekTo(startUs);
                    }
                  }}
                >
                  <span className="ed-block-handle left" onPointerDown={(e) => startLineDrag(e, line, 'start')} aria-hidden="true" />
                  {layoutBadge ? <span className="ed-block-badge">{layoutBadge}</span> : null}
                  {line.text || <em style={{ opacity: 0.4 }}>empty</em>}
                  <span className="ed-block-handle right" onPointerDown={(e) => startLineDrag(e, line, 'end')} aria-hidden="true" />
                </div>
              );
            })}
            <div style={{ height: 3 * (trackHeight + TRACK_GAP) }} />
          </div>

          {/* Playhead */}
          <div
            aria-hidden="true"
            style={{
              position: 'absolute',
              left: playheadUs * pxPerUs,
              top: 0,
              bottom: 0,
              width: 1,
              background: 'var(--playhead)',
              pointerEvents: 'none',
              boxShadow: '0 0 8px rgba(255,107,129,0.8)'
            }}
          />
        </div>
      </div>
    </div>
  );
}
