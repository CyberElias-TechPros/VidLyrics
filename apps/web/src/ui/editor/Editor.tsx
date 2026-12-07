import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useEditor } from '../../state/store';
import { Preview } from './Preview';
import { Timeline } from './Timeline';
import { DesignPanel, ExportPanel, LyricsPanel } from './Panels';
import { CodePanel } from './CodePanel';
import { formatTimecode, usFromMs } from '../../core/time';
import { tapProgress } from '../../core/timing/tap';
import { isVideoSpecJson } from '../../core/spec/schema';
import { VIDEO_TEMPLATES } from '../../core/spec/templates';
import {
  cancelExport, importAudioFile, importAudioCueFile, relinkAudioFile, importProjectFile, importVideoSpecText, importImageAsset,
  loadStoredProject, persist, runExport, seekTo, togglePlayback, nudgePlayhead, disposeSession,
  setLoopRegion, clearLoopRegion, projectTimelineDurationUs
} from '../../media/session';
import { listProjects, deleteProject, garbageCollectAssets } from '../../storage/projectRepo';
import { useHotkeys, useModifierHotkeys } from '../../lib/hooks';
import { useDialogFocus } from './dialogFocus';
import { RECOVERY_LABELS } from '../../core/errors';
import { classifyFile, validateLyricsText } from '../../core/validation/files';
import { parseLyrics } from '../../core/lyrics/parse';
import { detectCapabilities, probeCodecs, summariseSupport, type SupportSummary } from '../../media/capability';
import { createTabCoordinator } from '../../storage/tabLock';

/**
 * The editor shell.
 *
 * Every interaction path — mouse, keyboard, drag, file drop — converges on the
 * same store commands, so a keyboard-only user and a mouse user get identical
 * results and identical undo history.
 */

const SHORTCUTS: [string, string][] = [
  ['Space', 'Play / pause'],
  ['T', 'Tap-sync the current line'],
  ['Z', 'Undo last tap'],
  ['J / K', 'Previous / next line'],
  ['← / →', 'Nudge playhead 100 ms'],
  ['Shift + ← / →', 'Nudge 1 second'],
  ['[ / ]', 'Nudge selected line start / end'],
  ['I / O', 'Set loop in / out at the playhead'],
  ['L', 'Clear loop'],
  ['+ / −', 'Zoom timeline in / out'],
  ['G', 'Toggle safe-area guides'],
  ['H', 'Toggle confidence heat'],
  ['C', 'Open Video-as-Code spec editor'],
  ['E', 'Export video'],
  ['Ctrl/⌘ + Z', 'Undo'],
  ['Ctrl/⌘ + Shift + Z', 'Redo']
];

type RailIconName = 'script' | 'code' | 'design' | 'export' | 'safe' | 'staging' | 'confidence' | 'sync' | 'help';

function RailIcon({ name }: { name: RailIconName }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {name === 'script' ? <><path d="M5 6h14M5 12h14M5 18h9" /></> : null}
      {name === 'code' ? <><path d="m8 7-5 5 5 5M16 7l5 5-5 5M14 4l-4 16" /></> : null}
      {name === 'design' ? <><circle cx="12" cy="12" r="8.5" /><path d="M12 3.5v17A8.5 8.5 0 0 0 12 3.5Z" /></> : null}
      {name === 'export' ? <><path d="M12 3v12m-4-4 4 4 4-4M5 17v3h14v-3" /></> : null}
      {name === 'safe' ? <><rect x="3.5" y="3.5" width="17" height="17" rx="1" /><rect x="7" y="7" width="10" height="10" rx=".5" strokeDasharray="2 2" /></> : null}
      {name === 'staging' ? <><path d="M8 3v18M16 3v18M3 8h18M3 16h18" strokeDasharray="2 2" /><circle cx="12" cy="12" r="1.4" fill="currentColor" /></> : null}
      {name === 'confidence' ? <><circle cx="12" cy="12" r="8.5" /><path d="M12 3.5v8.5h8.5A8.5 8.5 0 0 1 12 20.5Z" /></> : null}
      {name === 'sync' ? <><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="2.2" fill="currentColor" /></> : null}
      {name === 'help' ? <><circle cx="12" cy="12" r="9" /><path d="M9.5 9a2.6 2.6 0 1 1 4.8 1.4c-.8 1.1-2.3 1.4-2.3 3M12 17.4v.1" /></> : null}
    </svg>
  );
}

export function Editor() {
  const store = useEditor();
  const { project, media, render, tap, tapActive, playheadUs, playing, panel, dirty, notices } = store;
  const [searchParams, setSearchParams] = useSearchParams();
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showProjects, setShowProjects] = useState(false);
  const [pendingProjectDeleteId, setPendingProjectDeleteId] = useState<string | null>(null);
  const [exportSupport, setExportSupport] = useState<SupportSummary | null>(null);
  const [composerDraftState, setComposerDraftState] = useState({ projectId: project.id, value: '' });
  const composerDraft = composerDraftState.projectId === project.id ? composerDraftState.value : '';
  const [codeDraftState, setCodeDraftState] = useState<{ projectId: string; value: string } | null>(null);
  const codeDraft = codeDraftState?.projectId === project.id ? codeDraftState.value : undefined;
  const shortcutsDialogRef = useDialogFocus(showShortcuts, () => setShowShortcuts(false));
  const projectsDialogRef = useDialogFocus(showProjects, () => setShowProjects(false));
  const [projects, setProjects] = useState<Awaited<ReturnType<typeof listProjects>>>([]);
  const [activeProjectPeers, setActiveProjectPeers] = useState(0);
  const [panelOpen, setPanelOpen] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const audioCueInputRef = useRef<HTMLInputElement | null>(null);
  const projectInputRef = useRef<HTMLInputElement | null>(null);
  const lyricInputRef = useRef<HTMLInputElement | null>(null);
  const autosaveRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let active = true;
    const capabilities = detectCapabilities();
    void probeCodecs().then(codecs => {
      if (active) setExportSupport(summariseSupport(capabilities, codecs));
    });
    return () => { active = false; };
  }, []);

  // Editing remains local-first, but simultaneous tabs can still overwrite a project.
  useEffect(() => {
    setActiveProjectPeers(0);
    const coordinator = createTabCoordinator(project.id, lock => setActiveProjectPeers(lock.peers.length));
    return () => coordinator.close();
  }, [project.id]);

  // Success/info are transient; warnings and recovery errors stay dismissible.
  useEffect(() => {
    const timers = notices.filter(n => n.kind === 'info' || n.kind === 'success').map(n =>
      setTimeout(() => useEditor.getState().dismissNotice(n.id), 9000));
    return () => timers.forEach(clearTimeout);
  }, [notices]);

  /* --------------------------- autosave --------------------------- */

  useEffect(() => {
    if (!dirty) return;
    if (autosaveRef.current) clearTimeout(autosaveRef.current);
    autosaveRef.current = setTimeout(() => void persist(), 2000);
    return () => {
      if (autosaveRef.current) clearTimeout(autosaveRef.current);
    };
  }, [dirty, project]);

  // Flush on unload. IndexedDB writes started in `beforeunload` are not
  // guaranteed to finish, which is why the debounced write above is the primary
  // mechanism and this is only the last chance.
  useEffect(() => {
    const onUnload = () => void persist();
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, []);

  useEffect(() => () => disposeSession(), []);

  // Support deep links like `/app?template=video-as-code` or `/app?panel=code`.
  useEffect(() => {
    const templateId = searchParams.get('template');
    const requestedPanel = searchParams.get('panel');
    if (!templateId && !requestedPanel) return;
    if (templateId) {
      const match = VIDEO_TEMPLATES.find((t) => t.id === templateId) ?? VIDEO_TEMPLATES[0];
      if (match && useEditor.getState().project.lyrics.lines.length === 0 && !useEditor.getState().project.audio) {
        useEditor.getState().applyVideoSpec(match.spec, { label: `Template: ${match.name}`, resetPlayhead: true });
      }
      useEditor.getState().setPanel('code');
      setPanelOpen(true);
    } else if (requestedPanel === 'code' || requestedPanel === 'lyrics' || requestedPanel === 'design' || requestedPanel === 'export') {
      useEditor.getState().setPanel(requestedPanel);
      setPanelOpen(true);
    }
    setSearchParams({}, { replace: true });
  }, [searchParams, setSearchParams]);

  /* --------------------------- shortcuts --------------------------- */

  const selectedLine = useMemo(
    () => project.lyrics.lines.find((l) => l.id === store.selectedIds[0]) ?? null,
    [project.lyrics.lines, store.selectedIds]
  );

  const jumpToLine = (delta: number) => {
    const lines = [...project.lyrics.lines].sort((a, b) => a.start - b.start);
    if (lines.length === 0) return;
    let index = lines.findIndex((l) => l.id === selectedLine?.id);
    if (index === -1) index = lines.findIndex((l) => playheadUs < l.start);
    const next = lines[Math.max(0, Math.min(lines.length - 1, index + delta))];
    if (next) {
      store.setSelection([next.id]);
      seekTo(next.start);
    }
  };

  useHotkeys({
    ' ': () => void togglePlayback(),
    t: () => {
      if (!tapActive) return;
      store.tapAt(useEditor.getState().playheadUs);
    },
    z: () => {
      if (tapActive) store.tapUndo();
    },
    j: () => jumpToLine(-1),
    k: () => jumpToLine(1),
    ArrowLeft: () => nudgePlayhead(-usFromMs(100)),
    ArrowRight: () => nudgePlayhead(usFromMs(100)),
    '[': () => selectedLine && store.nudgeLine(selectedLine.id, 'start', -usFromMs(50)),
    ']': () => selectedLine && store.nudgeLine(selectedLine.id, 'end', usFromMs(50)),
    i: () => setLoopRegion(playheadUs, projectTimelineDurationUs(project) || playheadUs + usFromMs(5000)),
    o: () => setLoopRegion(useEditor.getState().loop?.startUs ?? 0, playheadUs),
    l: () => clearLoopRegion(),
    '+': () => store.setZoom(project.ui.zoomPxPerSecond * 1.25),
    '-': () => store.setZoom(project.ui.zoomPxPerSecond / 1.25),
    g: () => store.setShowGuides(!store.showGuides),
    h: () => store.setShowHeat(!store.showHeat),
    c: () => { store.setPanel('code'); setPanelOpen(true); },
    e: () => void runExport(),
    '?': () => setShowShortcuts(true)
  });

  useModifierHotkeys({
    z: () => store.undo(),
    'shift+z': () => store.redo(),
    s: () => void persist()
  });

  /* --------------------------- file input --------------------------- */

  const onAudioFiles = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    const current = useEditor.getState();
    if (current.audioMissing && current.project.audio) {
      await relinkAudioFile(file, current.project.audio.contentHash);
      return;
    }
    await importAudioFile(file);
  };

  const onAudioCueFiles = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    await importAudioCueFile(file);
  };

  const onProjectFiles = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    await importProjectFile(file);
  };

  const onLyricFiles = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    if (classifyFile(file.name, file.type) === 'audio') {
      await importAudioFile(file);
      return;
    }
    const text = await file.text();
    if (isVideoSpecJson(text)) {
      if (importVideoSpecText(text, `Import ${file.name}`)) {
        store.setPanel('code');
        setPanelOpen(true);
      }
      return;
    }
    const validity = validateLyricsText(text);
    if (!validity.ok) {
      store.notify({ kind: 'error', title: 'No lyrics found', detail: 'That file had no readable lyric lines.' });
      return;
    }
    const parsed = parseLyrics(text, file.name);
    if (!store.setLyricsFromText(text, 'file', file.name)) return;
    for (const warning of parsed.warnings) {
      store.notify({ kind: 'warning', title: 'Import note', detail: warning });
    }
    store.notify({ kind: 'success', title: `${parsed.lines.length} lines imported`, detail: `Detected as ${parsed.format.toUpperCase()}.` });
  };

  /* --------------------------- drag & drop --------------------------- */

  const [dragOver, setDragOver] = useState(false);
  const onDrop = (event: React.DragEvent) => {
    event.preventDefault();
    setDragOver(false);
    const file = event.dataTransfer.files?.[0];
    if (!file) return;
    const kind = classifyFile(file.name, file.type);
    if (kind === 'audio' || kind === 'unknown') void onAudioFiles(event.dataTransfer.files);
    else if (kind === 'lyrics') void onLyricFiles(event.dataTransfer.files);
    else if (kind === 'project') void onProjectFiles(event.dataTransfer.files);
    else if (kind === 'image') {
      void (async () => {
        const asset = await importImageAsset(file);
        if (asset) {
          store.setDesign({
            background: {
              ...store.project.design.background,
              kind: 'image',
              assetId: asset.id,
              scrim: Math.max(0.3, store.project.design.background.scrim)
            }
          });
          store.notify({ kind: 'success', title: 'Background image imported', detail: asset.fileName });
        }
      })();
    } else store.notify({ kind: 'warning', title: 'Unsupported drop', detail: 'Choose an audio file, script/lyrics file, spec JSON, image, or VidLyrics project.' });
  };

  const busy = render.state === 'RENDERING' || render.state === 'ENCODING' || render.state === 'PREPARING' || render.state === 'MUXING' || render.state === 'QUEUED';
  const relinkingAudio = media.state === 'IMPORTING' || media.state === 'DECODING' || media.state === 'ANALYZING';
  const totalUs = projectTimelineDurationUs(project);
  const hasTimelineContent = Boolean(project.audio) || media.state === 'READY' || project.lyrics.lines.length > 0 || Boolean(project.voiceover) || project.audioCues.length > 0;

  const startWithCodeTemplate = () => {
    const starter = VIDEO_TEMPLATES[0];
    if (starter) {
      store.applyVideoSpec(starter.spec, { label: `Template: ${starter.name}`, resetPlayhead: true });
    }
    store.setPanel('code');
    setPanelOpen(true);
  };

  return (
    <div
      className="ed"
      data-actions-open={actionsOpen}
      data-panel-open={panelOpen ? 'true' : 'false'}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={onDrop}
    >
      <input ref={audioInputRef} type="file" accept="audio/*,video/*,application/octet-stream,.mp3,.mp2,.wav,.flac,.m4a,.m4b,.aac,.ogg,.opus,.aiff,.aif,.aifc,.caf,.amr,.gsm,.wma,.ape,.wv,.tta,.mpc,.dsf,.dff,.eac3,.ac3,.dts,.qoa,.mod,.xm,.s3m,.it,.mpa,.m1a,.m2a,.mkv,.mka,.avi,.mov,.m4v,.3gp,.3g2" className="sr-only" onChange={(e) => { void onAudioFiles(e.target.files); e.currentTarget.value = ''; }} />
      <input ref={audioCueInputRef} type="file" accept="audio/*,application/octet-stream,.mp3,.wav,.flac,.m4a,.aac,.ogg,.opus,.aiff,.caf,.wma,.ape,.wv,.tta,.mpc,.dsf,.dff,.eac3,.ac3,.dts,.qoa,.mod,.xm,.s3m,.it" className="sr-only" onChange={(e) => { void onAudioCueFiles(e.target.files); e.currentTarget.value = ''; }} />
      <input ref={projectInputRef} type="file" accept=".vidlyricsproject,.vlsp,.json" className="sr-only" onChange={(e) => void onProjectFiles(e.target.files)} />
      <input ref={lyricInputRef} type="file" accept=".lrc,.srt,.vtt,.ass,.ssa,.txt,.json" className="sr-only" onChange={(e) => void onLyricFiles(e.target.files)} />

      {/* ---------------- top bar ---------------- */}
      <header className="ed-top" onKeyDown={event => {
        if (event.key === 'Escape' && actionsOpen) {
          setActionsOpen(false);
          event.currentTarget.querySelector<HTMLButtonElement>('[aria-controls="studio-actions"]')?.focus();
        }
      }}>
        <Link to="/" className="mkt-brand" style={{ fontSize: 'var(--step-0)', flex: 'none' }} aria-label="Back to home">
          <svg width="20" height="20" viewBox="0 0 26 26" aria-hidden="true">
            <rect x="1" y="9" width="3" height="8" rx="1.5" fill="currentColor" opacity="0.55" />
            <rect x="6" y="5" width="3" height="16" rx="1.5" fill="currentColor" opacity="0.8" />
            <rect x="11" y="2" width="3" height="22" rx="1.5" fill="#ffb454" />
            <rect x="16" y="7" width="3" height="12" rx="1.5" fill="currentColor" opacity="0.8" />
            <rect x="21" y="10" width="3" height="6" rx="1.5" fill="currentColor" opacity="0.55" />
          </svg>
        </Link>
        <div className="ed-title-field">
          <input
            className="ed-title-input"
            value={project.meta.title}
            placeholder="Untitled project"
            onChange={(e) => store.setMeta({ title: e.target.value })}
            aria-label="Project title"
          />
          <input
            className="ed-artist-input"
            value={project.meta.artist}
            placeholder="Artist"
            onChange={(e) => store.setMeta({ artist: e.target.value })}
            aria-label="Artist"
          />
        </div>
        <span className="ed-save" data-dirty={dirty ? 'true' : 'false'} role="status" aria-label={dirty ? 'Project saving to this browser' : 'Project saved in this browser only; not backed up'}>
          {dirty ? 'Saving…' : 'Saved locally'}
        </span>
        <details className="ed-backup-reminder">
          <summary aria-label="Project backup information">Backup</summary>
          <div className="ed-backup-popover">
            <p>Projects are saved in this browser, not in a cloud backup. Browser storage can be cleared; export a project file to keep a separate copy.</p>
            <button className="btn btn-sm btn-primary" type="button" onClick={() => { store.setPanel('export'); setPanelOpen(true); }}>Open export options</button>
          </div>
        </details>
        <button className="ed-mobile-action btn btn-sm btn-ghost" aria-expanded={actionsOpen} aria-controls="studio-actions" onClick={() => setActionsOpen(!actionsOpen)}>Actions</button>
        <div className="ed-top-actions" id="studio-actions" onClick={event => {
          if (event.target instanceof Element && event.target.closest('button')) setActionsOpen(false);
        }}>
          <label className="ed-mobile-action ed-field">Artist
            <input className="ed-input" value={project.meta.artist} onChange={e => store.setMeta({ artist: e.target.value })} />
          </label>
          <button className="ed-mobile-action btn btn-sm btn-ghost" aria-pressed={store.showGuides} onClick={() => store.setShowGuides(!store.showGuides)}>Safe areas</button>
          <button className="ed-mobile-action btn btn-sm btn-ghost" aria-pressed={store.showStageGuides} onClick={() => store.setShowStageGuides(!store.showStageGuides)}>Staging guides</button>
          <button className="ed-mobile-action btn btn-sm btn-ghost" aria-pressed={store.showHeat} onClick={() => store.setShowHeat(!store.showHeat)}>Timing confidence</button>
          <button className="ed-mobile-action btn btn-sm btn-ghost" onClick={() => tapActive ? store.stopTapSync() : store.startTapSync()}>Tap-sync</button>
          <button className="btn btn-sm btn-ghost" onClick={() => store.undo()} disabled={!store.canUndo()} title={store.undoLabel() ?? 'Nothing to undo'}>
            Undo
          </button>
          <button className="btn btn-sm btn-ghost" onClick={() => store.redo()} disabled={!store.canRedo()} title={store.redoLabel() ?? 'Nothing to redo'}>
            Redo
          </button>
          <button className="btn btn-sm btn-ghost" onClick={() => audioInputRef.current?.click()}>
            Audio
          </button>
          <button className="btn btn-sm btn-ghost" onClick={() => { store.setPanel('design'); setPanelOpen(true); audioCueInputRef.current?.click(); }}>
            Audio layer
          </button>
          <button className="btn btn-sm btn-ghost" onClick={() => lyricInputRef.current?.click()}>
            Lyrics
          </button>
          <button className="btn btn-sm btn-ghost" onClick={() => { store.setPanel('code'); setPanelOpen(true); }} title="Video-as-Code spec editor (C)">
            Code
          </button>
          <button className="btn btn-sm btn-ghost" onClick={() => projectInputRef.current?.click()}>
            Open
          </button>
          <button className="btn btn-sm btn-ghost" onClick={async () => { setShowProjects(true); setProjects(await listProjects()); }}>
            Projects
          </button>
          <button className="btn btn-sm btn-primary" onClick={() => void runExport()} disabled={busy || hasExportBlockers(project, store.audioMissing) || exportSupport?.canExportMp4 === false} title={exportSupport?.canExportMp4 === false ? exportSupport.blockers.find(message => message.includes('WebCodecs') || message.includes('codec')) : undefined}>
            {busy ? 'Rendering…' : 'Export video'}
          </button>
        </div>
      </header>

      {/* ---------------- rail ---------------- */}
      <nav className="ed-rail" aria-label="Tools">
        <button className="ed-rail-btn" aria-label="Script and lyrics" aria-pressed={panel === 'lyrics'} title="Script & lyrics" onClick={() => { store.setPanel('lyrics'); setPanelOpen(true); }}><RailIcon name="script" /></button>
        <button className="ed-rail-btn" aria-label="Video as code" aria-pressed={panel === 'code'} title="Video as code (C)" onClick={() => { store.setPanel('code'); setPanelOpen(true); }}><RailIcon name="code" /></button>
        <button className="ed-rail-btn" aria-label="Design" aria-pressed={panel === 'design'} title="Design" onClick={() => { store.setPanel('design'); setPanelOpen(true); }}><RailIcon name="design" /></button>
        <button className="ed-rail-btn" aria-label="Export" aria-pressed={panel === 'export'} title="Export" onClick={() => { store.setPanel('export'); setPanelOpen(true); }}><RailIcon name="export" /></button>
        <span className="ed-rail-sep" />
        <button className="ed-rail-btn" aria-label="Safe-area guides" aria-pressed={store.showGuides} title="Safe-area guides (G)" onClick={() => store.setShowGuides(!store.showGuides)}><RailIcon name="safe" /></button>
        <button className="ed-rail-btn" aria-label="Staging guides" aria-pressed={store.showStageGuides} title="Staging guides: thirds, center and ground line" onClick={() => store.setShowStageGuides(!store.showStageGuides)}><RailIcon name="staging" /></button>
        <button className="ed-rail-btn" aria-label="Timing confidence heat" aria-pressed={store.showHeat} title="Confidence heat (H)" onClick={() => store.setShowHeat(!store.showHeat)}><RailIcon name="confidence" /></button>
        <button className="ed-rail-btn" aria-label="Tap-sync" aria-pressed={tapActive} title="Tap-sync (T)" onClick={() => (tapActive ? store.stopTapSync() : store.startTapSync())}><RailIcon name="sync" /></button>
        <span className="ed-rail-sep" />
        <button className="ed-rail-btn" aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)" onClick={() => setShowShortcuts(true)}><RailIcon name="help" /></button>
      </nav>

      {/* ---------------- stage ---------------- */}
      <main className="ed-stage">
        {store.audioMissing && project.audio ? (
          <div className="ed-empty" style={{ gridRow: '1 / 3', placeSelf: 'center' }} role="alert">
            <h2>Re-link your audio</h2>
            <p>
              This project still has its lyrics and timing, but the original track “{project.audio.fileName}”
              is not available in this browser. Select the same audio file to restore playback and keep
              the existing timing aligned; VidLyrics verifies it by content hash.
            </p>
            {relinkingAudio ? <p className="ed-hint" role="status">Verifying and loading the selected audio locally…</p> : null}
            {media.state === 'FAILED' && media.error ? (
              <div className="ed-banner" data-kind="error" style={{ textAlign: 'left', maxWidth: 460 }}>
                <h3>{media.error.title}</h3>
                <p>{media.error.detail}</p>
              </div>
            ) : null}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
              <button className="btn btn-primary" onClick={() => audioInputRef.current?.click()} disabled={relinkingAudio}>{relinkingAudio ? 'Relinking…' : 'Re-link'}</button>
              <button className="btn btn-ghost" onClick={() => lyricInputRef.current?.click()}>Import lyrics</button>
              <button className="btn btn-ghost" onClick={() => projectInputRef.current?.click()}>Open project</button>
            </div>
          </div>
        ) : media.error || !hasTimelineContent ? (
          <div className="ed-empty" style={{ gridRow: '1 / 3', placeSelf: 'center' }}>
            <h2>Choose your starting point</h2>
            <p>
              Drop an audio track, paste a script for local voiceover, or author scenes in declarative JSON.
              Have artwork but no song? Start a storyboard and add timed scenes without audio. Audio analysis, speech synthesis, rendering and encoding run locally. First-use TTS may download its selected voice model; your script and media are not uploaded.
            </p>
            <div className="ed-start-paths">
              <button className="btn btn-ghost" onClick={() => { store.setPanel('lyrics'); setPanelOpen(true); }}>Script to video</button>
              <button className="btn btn-ghost" onClick={() => { store.addScene('title'); store.setPanel('lyrics'); setPanelOpen(true); }}>Start a storyboard</button>
              <button className="btn btn-ghost" onClick={() => audioInputRef.current?.click()}>Song to lyric video</button>
              <button className="btn btn-ghost" onClick={startWithCodeTemplate}>Video as code</button>
            </div>
            <button className="btn btn-sm btn-ghost" onClick={() => projectInputRef.current?.click()}>Open project</button>
            {media.error ? (
              <div className="ed-banner" data-kind="error" style={{ textAlign: 'left', maxWidth: 460 }}>
                <h3>{media.error.title}</h3>
                <p>{media.error.detail}</p>
                <div className="ed-banner-actions">
                  {media.error.recovery.map((route) => (
                    <button
                      key={route}
                      className="btn btn-sm btn-ghost"
                      onClick={() => {
                        if (route === 'try-different-file') audioInputRef.current?.click();
                        else if (route === 'manual-tap-sync') store.startTapSync();
                        else if (route === 'retry') store.setMedia({ error: null });
                        else if (route === 'remove-project') void (async () => { setShowProjects(true); setProjects(await listProjects()); })();
                        else if (route === 'documentation') window.location.assign('/support');
                      }}
                    >
                      {RECOVERY_LABELS[route]}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        ) : (
          <Preview />
        )}
        {hasTimelineContent && !(store.audioMissing && project.audio) ? <Timeline /> : null}
      </main>

      {/* ---------------- panel ---------------- */}
      <aside className="ed-panel" aria-label="Inspector">
        <div className="ed-tabs">
          <div className="ed-tab-list" role="tablist" aria-label="Editor panels">
            {(['lyrics', 'code', 'design', 'export'] as const).map((tab, index, tabs) => (
              <button
                key={tab}
                id={`editor-tab-${tab}`}
                className="ed-tab"
                type="button"
                role="tab"
                aria-selected={panel === tab}
                aria-controls="editor-tabpanel"
                tabIndex={panel === tab ? 0 : -1}
                onClick={() => store.setPanel(tab)}
                onKeyDown={(event) => {
                  let nextIndex: number | null = null;
                  if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
                  else if (event.key === 'ArrowLeft') nextIndex = (index + tabs.length - 1) % tabs.length;
                  else if (event.key === 'Home') nextIndex = 0;
                  else if (event.key === 'End') nextIndex = tabs.length - 1;
                  if (nextIndex === null) return;
                  event.preventDefault();
                  const next = tabs[nextIndex]!;
                  store.setPanel(next);
                  document.getElementById(`editor-tab-${next}`)?.focus();
                }}
              >
                {tab === 'lyrics' ? 'script' : tab}
              </button>
            ))}
          </div>
          <button className="ed-panel-close" type="button" onClick={() => setPanelOpen(false)} aria-label="Close panel">✕</button>
        </div>
        <div id="editor-tabpanel" className="ed-panel-body" role="tabpanel" aria-labelledby={`editor-tab-${panel}`} tabIndex={0}>
          {panel === 'lyrics' ? <LyricsPanel draft={composerDraft} onDraftChange={value => setComposerDraftState({ projectId: project.id, value })} /> : null}
          {panel === 'code' ? <CodePanel key={project.id} draft={codeDraft} onDraftChange={value => setCodeDraftState({ projectId: project.id, value })} /> : null}
          {panel === 'design' ? <DesignPanel onAddAudioCue={() => audioCueInputRef.current?.click()} /> : null}
          {panel === 'export' ? <ExportPanel support={exportSupport} /> : null}
        </div>
      </aside>

      {/* ---------------- transport ---------------- */}
      <footer className="ed-transport">
        <button className="ed-transport-btn" onClick={() => seekTo(0)} title="Go to start" aria-label="Go to start">⏮</button>
        <button className="ed-transport-btn" data-primary="true" onClick={() => void togglePlayback()} title="Play / pause (Space)" aria-label={playing ? 'Pause' : 'Play'}>
          {playing ? '❚❚' : '▶'}
        </button>
        <span className="ed-time mono">
          {formatTimecode(playheadUs, true, project.export.fps)} <small>/ {formatTimecode(totalUs)}</small>
        </span>
        <input
          className="ed-scrub"
          type="range"
          min={0}
          max={Math.max(1, totalUs)}
          step={1000}
          value={Math.min(playheadUs, totalUs)}
          onChange={(e) => seekTo(Number(e.target.value))}
          aria-label="Scrub playhead"
        />
        <span className="ed-transport-spacer" />
        <span className="mono" style={{ fontSize: 11, color: 'var(--text-faint)' }}>
          {media.state === 'READY'
            ? 'Audio ready'
            : media.state !== 'IDLE'
              ? media.state
              : project.voiceover
                ? 'Voiceover ready'
                : project.lyrics.lines.length > 0
                  ? `${project.lyrics.lines.length} scene${project.lyrics.lines.length === 1 ? '' : 's'}`
                  : 'IDLE'}
        </span>
        {busy ? (
          <button className="btn btn-sm btn-ghost" onClick={() => cancelExport()}>Cancel render</button>
        ) : null}
      </footer>

      <nav className="ed-workspace-switch" aria-label="Mobile workspace">
        <button aria-pressed={!panelOpen} onClick={() => { setPanelOpen(false); setActionsOpen(false); }}>Preview &amp; timeline</button>
        <button aria-pressed={panelOpen} onClick={() => { setPanelOpen(true); setActionsOpen(false); }}>Edit project</button>
      </nav>

      {/* ---------------- tap-sync ---------------- */}
      {tapActive ? (
        <div className="ed-tap" role="region" aria-label="Tap-sync">
          <div className="ed-tap-head">
            <div>
              <strong>Tap-sync</strong>{' '}
              <span className="ed-hint">
                Press <span className="ed-tap-key">T</span> at the start of each line while the track plays.
                {tap.taps.length} of {project.lyrics.lines.length} marked.
              </span>
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button className="btn btn-sm btn-ghost" onClick={() => void togglePlayback()}>{playing ? 'Pause' : 'Play'}</button>
              <button className="btn btn-sm btn-ghost" onClick={() => store.tapAt(useEditor.getState().playheadUs)}>Mark line</button>
              <button className="btn btn-sm btn-ghost" onClick={() => store.tapUndo()} disabled={tap.taps.length === 0}>Undo tap (Z)</button>
              <button className="btn btn-sm btn-ghost" onClick={() => store.tapReset()}>Reset</button>
              <button className="btn btn-sm btn-primary" onClick={() => store.applyTapTimings()} disabled={tap.taps.length === 0}>Apply timings</button>
              <button className="btn btn-sm btn-ghost" onClick={() => store.stopTapSync()}>Close</button>
            </div>
          </div>
          <div className="ed-tap-progress">
            <i style={{ width: `${Math.round(tapProgress(tap, project.lyrics.lines.length) * 100)}%` }} />
          </div>
        </div>
      ) : null}

      {/* ---------------- toasts ---------------- */}
      <div className="ed-toasts" role="status" aria-live="polite">
        {activeProjectPeers > 0 ? (
          <div className="ed-toast" data-kind="warning" role="alert">
            <strong>This project is open in another tab</strong>
            <p>{activeProjectPeers} other {activeProjectPeers === 1 ? 'tab is' : 'tabs are'} editing this project. Both tabs can save; the later save may replace the other tab’s changes. Close the other tab or export a backup before continuing.</p>
          </div>
        ) : null}
        {notices.map((notice) => {
          const canUndoNotice = Boolean(notice.undoCommand && useEditor.getState().history.past.at(-1) === notice.undoCommand);
          return (
            <div key={notice.id} className="ed-toast" data-kind={notice.kind}>
              <strong>{notice.title}</strong>
              {notice.detail ? <p>{notice.detail}</p> : null}
              {notice.undoCommand ? <button className="btn btn-sm btn-ghost" type="button" disabled={!canUndoNotice} onClick={() => { store.undoIfCurrentCommand(notice.undoCommand!); store.dismissNotice(notice.id); }}>Undo</button> : null}
              <button className="ed-icon-btn" style={{ justifySelf: 'end' }} onClick={() => store.dismissNotice(notice.id)} aria-label="Dismiss">✕</button>
            </div>
          );
        })}
      </div>

      {/* ---------------- shortcuts ---------------- */}
      {showShortcuts ? (
        <div className="ed-modal-backdrop" onClick={() => setShowShortcuts(false)}>
          <div ref={shortcutsDialogRef} className="ed-modal" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" tabIndex={-1} onClick={(e) => e.stopPropagation()}>
            <h2>Keyboard shortcuts</h2>
            <p className="ed-hint">A full sync can be completed without touching the mouse. Shortcuts are ignored while a text field has focus, so editing lyrics is safe.</p>
            <table className="compare">
              <tbody>
                {SHORTCUTS.map(([key, description]) => (
                  <tr key={key}>
                    <td><span className="ed-tap-key">{key}</span></td>
                    <td>{description}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button className="btn btn-sm btn-ghost" onClick={() => setShowShortcuts(false)}>Close</button>
          </div>
        </div>
      ) : null}

      {/* ---------------- projects ---------------- */}
      {showProjects ? (
        <div className="ed-modal-backdrop" onClick={() => setShowProjects(false)}>
          <div ref={projectsDialogRef} className="ed-modal" role="dialog" aria-modal="true" aria-label="Projects" tabIndex={-1} onClick={(e) => e.stopPropagation()}>
            <h2>Projects</h2>
            <p className="ed-hint">Stored in this browser. Nothing is uploaded. Export a project file to keep a copy elsewhere.</p>
            <div style={{ display: 'grid', gap: 6, maxHeight: '40svh', overflowY: 'auto' }}>
              {projects.length === 0 ? <p className="ed-hint">No saved projects yet.</p> : null}
              {projects.map((p) => (
                <div key={p.id} className="ed-row" style={{ padding: 8, border: '1px solid var(--line)', borderRadius: 4 }}>
                  <div style={{ minWidth: 0 }}>
                    <strong style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.title}</strong>
                    <span className="ed-hint">
                      {p.lineCount} scenes · {p.hasAudio ? 'audio linked' : p.hasVoiceover ? 'local TTS' : 'script / code'} · {new Date(p.updatedAt).toLocaleString()}
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button className="btn btn-sm btn-ghost" onClick={async () => { await loadStoredProject(p.id); setPendingProjectDeleteId(null); setShowProjects(false); }}>Open</button>
                    <button className="btn btn-sm btn-ghost" onClick={() => setPendingProjectDeleteId(current => current === p.id ? null : p.id)}>
                      {pendingProjectDeleteId === p.id ? 'Cancel delete' : 'Delete'}
                    </button>
                  </div>
                  {pendingProjectDeleteId === p.id ? (
                    <div className="ed-banner" data-kind="warning" role="alert" style={{ gridColumn: '1 / -1', textAlign: 'left' }}>
                      <strong>Delete “{p.title}” from this browser?</strong>
                      <p>This removes its saved project. If it is open now, the editing session will be replaced with a blank project. Images used only by this project may also be removed. Export a project backup first if you need a copy.</p>
                      <div className="ed-row">
                        <button className="btn btn-sm ed-btn-danger" type="button" onClick={async () => {
                          try {
                            const deletingActiveProject = useEditor.getState().project.id === p.id;
                            await deleteProject(p.id);
                            if (deletingActiveProject) store.newProject();
                            await garbageCollectAssets();
                            setPendingProjectDeleteId(null);
                            setProjects(await listProjects());
                          } catch (error) {
                            store.notify({ kind: 'error', title: 'Project deletion failed', detail: error instanceof Error ? error.message : String(error) });
                          }
                        }}>
                          Delete permanently
                        </button>
                        <button className="btn btn-sm btn-ghost" type="button" onClick={() => setPendingProjectDeleteId(null)}>Keep project</button>
                      </div>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn btn-sm btn-primary" onClick={() => { store.newProject(); setShowProjects(false); }}>New project</button>
              <button className="btn btn-sm btn-ghost" onClick={() => setShowProjects(false)}>Close</button>
            </div>
          </div>
        </div>
      ) : null}

      {dragOver ? (
        <div className="ed-modal-backdrop" style={{ pointerEvents: 'none' }}>
          <div className="ed-modal" style={{ textAlign: 'center', pointerEvents: 'none' }}>
            <h2>Drop to import</h2>
            <p className="ed-hint">Audio files are decoded locally. Lyric files are parsed, never uploaded.</p>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Keep the export button honest: never offer a render that cannot succeed. */
function hasExportBlockers(project: ReturnType<typeof useEditor.getState>['project'], audioMissing: boolean): boolean {
  if (project.lyrics.lines.length === 0) return true;
  if (project.audio && audioMissing) return true;
  return false;
}

