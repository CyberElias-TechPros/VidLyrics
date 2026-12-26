import { OfflineStatus } from '../shared/OfflineStatus';
import { compositionToLyricTime, lyricCompositionTime } from '../../core/project/clock';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { createPortal } from 'react-dom';
import { useEditor, type EditorState } from '../../state/store';
import { Preview } from './Preview';
import { Timeline } from './Timeline';
import { DesignPanel, ExportPanel, LyricsPanel } from './Panels';
import { CodePanel, type CodeDraft } from './CodePanel';
import { BuildDraftDialog } from './BuildDraftDialog';
import { FrameReviewDialog } from './FrameReviewDialog';
import { StartScreen, type StarterId } from './StartScreen';
import { useLocale, useT } from '../useT';
import { CommandPalette } from './CommandPalette';
import { GuidedTour } from './GuidedTour';
import { HelpOverlay } from './HelpOverlay';
import { RematchPrompt } from './RematchPrompt';
import type { CommandDef } from './commandRegistry';
import { describeSelection, studioStatusForProject } from './inspectorContext';
import { AssetsPanel } from './AssetsPanel';
import { buildDiagnostics, serialiseDiagnostics } from './diagnostics';
import { detectCapabilities } from '../../media/capability';
import { APP_NAME, APP_VERSION, PROJECT_FORMAT_VERSION } from '../../core/project/factory';
import { VIDEO_SPEC_VERSION } from '../../core/spec/schema';
import type { Project } from '../../core/types';
import { ProductionWorkflow, type WorkflowDestination, type WorkflowStep } from './ProductionWorkflow';
import { exportSettingsForTimeline, isRenderInProgress, isStoryboardSource, productionRenderBlocker } from '../../core/project/production';
import { formatTimecode, usFromMs } from '../../core/time';
import { tapProgress } from '../../core/timing/tap';
import { estimateLineTimings } from '../../core/timing/distribute';
import { getLocale, LOCALES, LOCALE_LABELS, setLocale, translate, type MessageKey } from '../../core/i18n/i18n';
import { validateExportSettings } from '../../core/design/tokens';
import { isVideoSpecJson } from '../../core/spec/schema';
import { VIDEO_TEMPLATES } from '../../core/spec/templates';
import {
  cancelExport, cancelProjectTransfer, importAudioFile, importAudioCueFile, relinkAudioFile, importProjectFile, importVideoSpecText, importImageAsset,
  loadStoredProject, startNewProject, openSongDemo, openRecoveryCopy, reopenSavedProject, removeStoredProject, exportPortableProject, persist, runExport, seekTo, togglePlayback, nudgePlayhead, resumeSession, disposeSession,
  setLoopRegion, clearLoopRegion, projectTimelineDurationUs, pausePlayback
} from '../../media/session';
import { listProjects } from '../../storage/projectRepo';
import { readRevisionLog, revisionEntries, REVISION_LOG_KEY, type RevisionLog } from '../../storage/revisionLog';
import { flushBeforeLeaving } from '../../media/projectPersistence';
import { requestPersistentStorage } from '../../storage/idb';
import { useEvent, useHotkeys, useModifierHotkeys, usePrefersReducedMotion } from '../../lib/hooks';
import { useDialogFocus } from './dialogFocus';
import { RECOVERY_LABELS } from '../../core/errors';
import { classifyFile, validateLyricsText } from '../../core/validation/files';
import { parseLyrics } from '../../core/lyrics/parse';
import { isExportSupported } from '../../media/export/encoder';
import { createTabCoordinator } from '../../storage/tabLock';

/**
 * The editor shell.
 *
 * Every interaction path — mouse, keyboard, drag, file drop — converges on the
 * same store commands, so a keyboard-only user and a mouse user get identical
 * results and identical undo history.
 */

const SHORTCUTS: [string, MessageKey][] = [
  ['Ctrl/⌘ + K', 'shortcuts.palette'],
  ['Space', 'shortcuts.playPause'],
  ['T', 'shortcuts.tapSync'],
  ['Z', 'shortcuts.undoTap'],
  ['J / K', 'shortcuts.prevNext'],
  ['← / →', 'shortcuts.nudge100'],
  ['Shift + ← / →', 'shortcuts.nudge1s'],
  ['[ / ]', 'shortcuts.nudgeLine'],
  ['I / O', 'shortcuts.loopIn'],
  ['L', 'shortcuts.clearLoop'],
  ['+ / −', 'shortcuts.zoom'],
  ['G', 'shortcuts.guides'],
  ['H', 'shortcuts.heat'],
  ['C', 'shortcuts.code'],
  ['E', 'shortcuts.export'],
  ['Ctrl/⌘ + Z', 'shortcuts.undo'],
  ['Ctrl/⌘ + Shift + Z', 'shortcuts.redo']
];

/** First-step coaching shown when a Create starter is chosen. */
const STARTER_GUIDANCE: Record<StarterId, { titleKey: MessageKey; detailKey: MessageKey }> = {
  music: { titleKey: 'guide.starter.music.title', detailKey: 'guide.starter.music.detail' },
  script: { titleKey: 'guide.starter.script.title', detailKey: 'guide.starter.script.detail' },
  storyboard: { titleKey: 'guide.starter.storyboard.title', detailKey: 'guide.starter.storyboard.detail' },
  code: { titleKey: 'guide.starter.code.title', detailKey: 'guide.starter.code.detail' }
};

type Panel = EditorState['panel'];
const PANEL_STEP: Record<Panel, WorkflowStep> = { lyrics: 'create', code: 'create', design: 'design', export: 'export' };

type FocusTarget = 'ed-start' | 'ed-relink' | 'ed-stage' | 'editor-tabpanel' |
  'ed-composer' | 'ed-transcription' | 'ed-narration' | 'ed-word-timing' | 'ed-scene-timing' | 'ed-tap-sync';

interface WorkflowVisit {
  projectId: string;
  step: WorkflowStep;
  focus?: FocusTarget;
}

type RailIconName = 'script' | 'assets' | 'code' | 'design' | 'export' | 'safe' | 'staging' | 'confidence' | 'sync' | 'help';

function RailIcon({ name }: { name: RailIconName }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {name === 'script' ? <><path d="M5 6h14M5 12h14M5 18h9" /></> : null}
      {name === 'assets' ? <><path d="M12 3 3 7.5 12 12l9-4.5L12 3Z" /><path d="m3 12.5 9 4.5 9-4.5" /><path d="m3 17 9 4.5 9-4.5" /></> : null}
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
  // Reduced motion is a rendering input (Scene.reduceMotion), not a style
  // preference: mirror the OS setting into the store for every scene builder.
  const prefersReducedMotion = usePrefersReducedMotion();
  useEffect(() => {
    useEditor.getState().setReduceMotion(prefersReducedMotion);
  }, [prefersReducedMotion]);
  // Beginner mode has no code tab: leave it if that is where we were.
  useEffect(() => {
    if (project.ui.mode === 'beginner' && useEditor.getState().panel === 'code') {
      useEditor.getState().setPanel('lyrics');
    }
  }, [project.ui.mode]);
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const startsWithDemo = useRef(searchParams.get('demo') === 'song');
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [showPalette, setShowPalette] = useState(false);
  const [assetsOpen, setAssetsOpen] = useState(false);
  const [draftProjectId, setDraftProjectId] = useState<string | null>(null);
  const showDraftBuilder = draftProjectId === project.id;
  const [frameReview, setFrameReview] = useState<{ project: Project; timeUs: number } | null>(null);
  const showFrameReview = frameReview?.project === project;
  useEffect(() => {
    if (frameReview && !showFrameReview) setFrameReview(null);
  }, [frameReview, showFrameReview]);
  const [showProjects, setShowProjects] = useState(false);
  const [showRematch, setShowRematch] = useState(false);
  const [revisionLog, setRevisionLog] = useState<RevisionLog>({});
  const [confirmReopen, setConfirmReopen] = useState<Project | null>(null);
  const [pendingProjectDeleteId, setPendingProjectDeleteId] = useState<string | null>(null);
  const [composerDraftState, setComposerDraftState] = useState({ projectId: project.id, value: '' });
  const composerDraft = composerDraftState.projectId === project.id ? composerDraftState.value : '';
  const [codeState, setCodeState] = useState<{ projectId: string; draft?: CodeDraft; live?: boolean } | null>(null);
  const codeSession = codeState?.projectId === project.id ? codeState : null;
  const [workflowVisit, setWorkflowVisit] = useState<WorkflowVisit | null>(null);
  const visit = workflowVisit?.projectId === project.id ? workflowVisit : null;
  const workflowStep = visit?.step ?? PANEL_STEP[panel];
  const shortcutsDialogRef = useDialogFocus(showShortcuts, () => setShowShortcuts(false));
  const projectsDialogRef = useDialogFocus(showProjects, () => setShowProjects(false));
  const rematchDialogRef = useDialogFocus(showRematch, () => setShowRematch(false));
  useLocale(); // language switch re-renders converted copy (save pill, dialogs)
  const t = useT();
  const [projects, setProjects] = useState<Awaited<ReturnType<typeof listProjects>>>([]);
  const [activeProjectPeers, setActiveProjectPeers] = useState(0);
  const [panelOpen, setPanelOpen] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const audioCueInputRef = useRef<HTMLInputElement | null>(null);
  const projectInputRef = useRef<HTMLInputElement | null>(null);
  const lyricInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const autosaveSince = useRef<number | null>(null);

  const openInspector = useCallback((next: Panel, focus?: FocusTarget, step = PANEL_STEP[next]) => {
    const editor = useEditor.getState();
    setWorkflowVisit({ projectId: editor.project.id, step, focus });
    editor.setPanel(next);
    setPanelOpen(true);
    setActionsOpen(false);
  }, []);

  const showStage = (step: 'create' | 'timing' | 'preview', focus?: FocusTarget) => {
    setWorkflowVisit({ projectId: useEditor.getState().project.id, step, focus });
    setPanelOpen(false);
    setActionsOpen(false);
  };

  // Wait for React to reveal the requested section (including the mobile inspector).
  useEffect(() => {
    const focus = visit?.focus;
    if (!focus) return;
    const frame = requestAnimationFrame(() => {
      const target = document.getElementById(focus);
      if (!target) return;
      const workspace = target.closest<HTMLElement>('.ed-panel-body, .ed-stage');
      if (workspace === target) {
        workspace.scrollTop = 0;
      } else if (workspace) {
        // Scroll only the destination workspace. scrollIntoView would also
        // scroll the outer studio shell and push the workflow offscreen.
        const inset = Number.parseFloat(getComputedStyle(workspace).paddingTop) || 0;
        workspace.scrollTop += target.getBoundingClientRect().top - workspace.getBoundingClientRect().top - inset;
      }
      target.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [visit]);

  const goToWorkflow = useEvent((destination: WorkflowDestination) => {
    switch (destination) {
      case 'create':
        if (store.audioMissing && project.audio) showStage('create', 'ed-relink');
        else if (codeSession?.draft && codeSession.draft.appliedTo === undefined) openInspector('code', 'editor-tabpanel');
        else if (composerDraft.trim()) openInspector('lyrics', 'ed-composer');
        else if (project.lyrics.lines.length && project.lyrics.source === 'spec') openInspector('code', 'editor-tabpanel');
        else if (project.lyrics.lines.length) openInspector('lyrics', 'editor-tabpanel');
        else if (project.audio) openInspector('lyrics', 'ed-composer');
        else showStage('create', 'ed-start');
        break;
      case 'timing':
        openInspector('lyrics', project.lyrics.lines.length === 0 ? 'editor-tabpanel' :
          isStoryboardSource(project.lyrics.source) ? 'ed-scene-timing' : 'ed-word-timing', 'timing');
        break;
      case 'tap-sync':
        if (!tapActive) store.startTapSync();
        showStage('timing', 'ed-tap-sync');
        break;
      case 'design':
      case 'export':
        openInspector(destination, 'editor-tabpanel');
        break;
      case 'preview':
        showStage('preview', 'ed-stage');
        break;
      case 'paste-lyrics':
        openInspector('lyrics', 'ed-composer');
        break;
      case 'import-lyrics':
        lyricInputRef.current?.click();
        break;
      case 'transcription':
        openInspector('lyrics', 'ed-transcription');
        break;
      case 'narration':
        openInspector('lyrics', 'ed-narration');
        break;
    }
  });

  // Presence is advisory; the IndexedDB revision guard enforces safe writes.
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
    if (!dirty || store.saveIssue) { autosaveSince.current = null; return; }
    autosaveSince.current ??= Date.now();
    const delay = Math.max(0, Math.min(2000, autosaveSince.current + 5000 - Date.now()));
    const timer = setTimeout(() => {
      autosaveSince.current = null;
      void persist();
    }, delay);
    return () => clearTimeout(timer);
  }, [dirty, project, store.saveIssue]);

  useEffect(() => {
    if (!dirty) return;
    const onUnload = (event: BeforeUnloadEvent) => {
      if (!useEditor.getState().dirty) return;
      event.preventDefault();
      event.returnValue = '';
    };
    const onVisibility = () => { if (document.visibilityState === 'hidden') void persist(); };
    window.addEventListener('beforeunload', onUnload);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [dirty]);

  useEffect(() => {
    if (!startsWithDemo.current) resumeSession();
    return () => { void persist(); disposeSession(); };
  }, []);
  useEffect(() => { setDraftProjectId(null); }, [project.id]);

  const tryDemo = useCallback(async () => {
    if (!await openSongDemo()) return false;
    const editor = useEditor.getState();
    editor.setPanel('lyrics');
    setPanelOpen(false);
    setWorkflowVisit({ projectId: editor.project.id, step: 'preview', focus: 'ed-stage' });
    return true;
  }, []);

  // Project-menu example gallery: apply a Video-as-Code template the same way
  // the ?template= deep link does — only into an empty project, never over
  // existing work (the panel still opens so the template stays discoverable).
  const loadExampleTemplate = useCallback((templateId: string) => {
    const match = VIDEO_TEMPLATES.find((t) => t.id === templateId);
    if (!match) return;
    const state = useEditor.getState();
    const empty = state.project.lyrics.lines.length === 0 && !state.project.audio;
    if (empty) {
      state.applyVideoSpec(match.spec, { label: `Template: ${match.name}`, resetPlayhead: true });
    } else {
      state.notify({
        kind: 'info',
        title: translate('notice.exampleNotApplied', { name: match.name }),
        detail: translate('notice.templatesFillAnEmptyProjectStartANewProjectToL')
      });
    }
    openInspector('code');
  }, [openInspector]);

  useEffect(() => {
    if (searchParams.get('demo') !== 'song') return;
    // Let StrictMode's first effect cleanup finish before starting the transfer.
    const timer = window.setTimeout(async () => {
      if (!await tryDemo() && startsWithDemo.current) resumeSession();
      setSearchParams({}, { replace: true });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [searchParams, setSearchParams, tryDemo]);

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
      openInspector('code');
    } else if (requestedPanel === 'code' || requestedPanel === 'lyrics' || requestedPanel === 'design' || requestedPanel === 'export') {
      openInspector(requestedPanel);
    }
    setSearchParams({}, { replace: true });
  }, [searchParams, setSearchParams, openInspector]);

  /* --------------------------- shortcuts --------------------------- */

  const selectedLine = useMemo(
    () => project.lyrics.lines.find((l) => l.id === store.selectedIds[0]) ?? null,
    [project.lyrics.lines, store.selectedIds]
  );
  // Contextual inspector: explain a timeline selection wherever the user is,
  // and offer the one control group that owns it.
  const selectionContext = useMemo(
    () => describeSelection(project.lyrics.lines, store.selectedIds, panel),
    [project.lyrics.lines, store.selectedIds, panel]
  );

  const jumpToLine = (delta: number) => {
    const lines = [...project.lyrics.lines].sort((a, b) => a.start - b.start);
    if (lines.length === 0) return;
    let index = lines.findIndex((l) => l.id === selectedLine?.id);
    if (index === -1) index = lines.findIndex((l) => playheadUs < lyricCompositionTime(project, l.start));
    const next = lines[Math.max(0, Math.min(lines.length - 1, index + delta))];
    if (next) {
      store.setSelection([next.id]);
      seekTo(lyricCompositionTime(project, next.start));
    }
  };

  useHotkeys(showDraftBuilder || showFrameReview ? {} : {
    ' ': () => void togglePlayback(),
    t: () => {
      if (!tapActive) return;
      store.tapAt(compositionToLyricTime(useEditor.getState().project, useEditor.getState().playheadUs));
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
    c: () => openInspector('code'),
    e: () => requestExport(),
    '?': () => setShowShortcuts(true)
  });

  useModifierHotkeys(showDraftBuilder || showFrameReview ? {} : {
    z: () => store.undo(),
    'shift+z': () => store.redo(),
    s: () => void persist(),
    k: () => setShowPalette(true)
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
    const beforeHash = current.project.audio?.contentHash ?? null;
    const hadLines = current.project.lyrics.lines.length > 0;
    await importAudioFile(file);
    // A *different* track under existing cues → offer the re-match wizard.
    // Same content hash (re-import) and first import stay prompt-free.
    const after = useEditor.getState().project.audio;
    if (beforeHash !== null && after && after.contentHash !== beforeHash && hadLines) setShowRematch(true);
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
    }    const text = await file.text();
    if (isVideoSpecJson(text)) {
      if (importVideoSpecText(text, `Import ${file.name}`)) {
        openInspector('code');
      }
      return;
    }
    const validity = validateLyricsText(text);
    if (!validity.ok) {
      store.notify({ kind: 'error', title: translate('notice.noLyricsFound'), detail: translate('notice.thatFileHadNoReadableLyricLines') });
      return;
    }
    const parsed = parseLyrics(text, file.name);
    if (!store.setLyricsFromText(text, 'file', file.name)) return;
    for (const warning of parsed.warnings) {
      store.notify({ kind: 'warning', title: translate('notice.importNote'), detail: warning });
    }
    store.notify({ kind: 'success', title: translate('notice.linesImported', { n: parsed.lines.length }), detail: translate('notice.formatDetected', { format: parsed.format.toUpperCase() }) });
  };

  /* --------------------------- drag & drop --------------------------- */

  const onImageFiles = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    const asset = await importImageAsset(file);
    if (!asset) return;
    store.setDesign({
      background: {
        ...store.project.design.background,
        kind: 'image',
        assetId: asset.id,
        scrim: Math.max(0.3, store.project.design.background.scrim)
      }
    });
    store.notify({ kind: 'success', title: translate('notice.backgroundImageImported'), detail: asset.fileName });
  };

  const [dragOver, setDragOver] = useState(false);
  const onDrop = (event: React.DragEvent) => {
    event.preventDefault();
    setDragOver(false);
    if (showDraftBuilder) return;
    const file = event.dataTransfer.files?.[0];
    if (!file) return;
    const kind = classifyFile(file.name, file.type);
    if (kind === 'audio' || kind === 'unknown') void onAudioFiles(event.dataTransfer.files);
    else if (kind === 'lyrics') void onLyricFiles(event.dataTransfer.files);
    else if (kind === 'project') void onProjectFiles(event.dataTransfer.files);
    else if (kind === 'image') void onImageFiles(event.dataTransfer.files);
    else store.notify({ kind: 'warning', title: translate('notice.unsupportedDrop'), detail: translate('notice.chooseAnAudioFileScriptLyricsFileSpecJsonImage') });
  };

  const busy = isRenderInProgress(render.state);
  const relinkingAudio = media.state === 'IMPORTING' || media.state === 'VALIDATING' || media.state === 'DECODING' || media.state === 'ANALYZING';
  const buildBlocked = busy || relinkingAudio || [store.transcription.state, store.voiceoverJob.state]
    .some(state => ['PREPARING', 'DOWNLOADING', 'LOADING', 'RUNNING', 'SAVING'].includes(state));
  const pendingCode = codeSession?.draft?.appliedTo === undefined ? codeSession?.draft?.value ?? '' : '';
  const composerIsCode = Boolean(composerDraft.trim()) && isVideoSpecJson(composerDraft);
  const draftStart = composerIsCode || (pendingCode && (panel === 'code' || !composerDraft.trim())) ? 'code'
    : composerDraft.trim() ? (project.audio ? 'song' : 'script') : project.lyrics.lines.length ? 'current' : project.audio ? 'song' : 'script';
  const openBuilder = useEvent(() => setDraftProjectId(useEditor.getState().project.id));
  const renderBlocker = useMemo(() => productionRenderBlocker(project, {
    audioMissing: store.audioMissing, voiceoverAvailable: store.voiceoverJob.available
  }), [project, store.audioMissing, store.voiceoverJob.available]);
  const totalUs = projectTimelineDurationUs(project);
  const exportSettings = useMemo(() => exportSettingsForTimeline(project.export, totalUs), [project.export, totalUs]);
  const exportErrors = useMemo(() => validateExportSettings(exportSettings), [exportSettings]);
  const canProof = !busy && !relinkingAudio && project.lyrics.lines.length > 0 && exportErrors.length === 0 && isExportSupported();
  const openFrameReview = () => {
    pausePlayback();
    const current = useEditor.getState();
    setFrameReview({ project: current.project, timeUs: current.playheadUs });
  };
  const requestExport = () => {
    openInspector('export', 'editor-tabpanel');
  };
  const hasTimelineContent = Boolean(project.audio) || media.state === 'READY' || project.lyrics.lines.length > 0 || Boolean(project.voiceover) || project.audioCues.length > 0;

  const startWithCodeTemplate = () => {
    const starter = VIDEO_TEMPLATES[0];
    if (starter && !hasTimelineContent) {
      store.applyVideoSpec(starter.spec, { label: `Template: ${starter.name}`, resetPlayhead: true });
    }
    openInspector('code', 'editor-tabpanel');
  };

  const startBlankProject = async () => {
    if (!await startNewProject()) return;
    setShowProjects(false);
    useEditor.getState().setPanel('lyrics');
    showStage('create');
  };

  const openProjects = async () => {
    setPendingProjectDeleteId(null);
    setShowProjects(true);
    setRevisionLog(readRevisionLog(localStorage.getItem(REVISION_LOG_KEY)));
    try { setProjects(await listProjects()); }
    catch { store.notify({ kind: 'error', title: translate('notice.projectsCouldNotBeRead'), detail: translate('notice.checkThatThisBrowserPermitsLocalStorage') }); }
  };
  const goHome = async () => { if (await flushBeforeLeaving() && !useEditor.getState().dirty) navigate('/'); };
  const saveStatus = store.saveIssue ? translate(store.saveIssue.conflict ? 'editor.save.conflict' : 'editor.save.failed')
    : dirty ? translate('editor.save.saving') : store.lastSavedAt ? translate('editor.save.saved') : translate('editor.save.fresh');
  // One glanceable line for the status pill, project menu and palette.
  const studioStatus = studioStatusForProject(project, {
    save: saveStatus,
    audioReady: media.state === 'READY',
    audioMissing: store.audioMissing,
    transcriptionState: store.transcription.state,
    voiceoverState: store.voiceoverJob.state
  });
  /** Close a header popover after any of its buttons runs. */
  const closeMenuOnClick = (event: React.MouseEvent<HTMLElement>) => {
    if (!(event.target instanceof Element) || !event.target.closest('button')) return;
    const details = event.currentTarget.closest('details');
    if (details) details.open = false;
  };

  /** Route a Create-screen starter into the existing production engine. */
  const startStarter = (id: StarterId) => {
    switch (id) {
      case 'music':
        showStage('create');
        audioInputRef.current?.click();
        break;
      case 'script':
        openInspector('lyrics', 'ed-composer');
        break;
      case 'storyboard':
        store.addScene('title');
        openInspector('lyrics', 'editor-tabpanel');
        break;
      case 'code':
        startWithCodeTemplate();
        break;
    }
    store.notify({ kind: 'info', title: translate(STARTER_GUIDANCE[id].titleKey), detail: translate(STARTER_GUIDANCE[id].detailKey) });
  };

  /** Copy environment + status diagnostics (never project content). */
  const copyDiagnostics = async () => {
    const state = useEditor.getState();
    let storage: { usageBytes: number | null; quotaBytes: number | null } | null = null;
    try {
      if (navigator.storage?.estimate) {
        const estimate = await navigator.storage.estimate();
        storage = { usageBytes: estimate.usage ?? null, quotaBytes: estimate.quota ?? null };
      }
    } catch {
      storage = null;
    }
    const text = serialiseDiagnostics(buildDiagnostics({
      appVersion: APP_VERSION,
      projectFormatVersion: PROJECT_FORMAT_VERSION,
      videoSpecVersion: VIDEO_SPEC_VERSION,
      userAgent: navigator.userAgent,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      interfaceMode: state.project.ui.mode,
      saveStatus,
      sceneCount: state.project.lyrics.lines.length,
      audioLinked: Boolean(state.project.audio),
      audioMissing: state.audioMissing,
      transcriptionState: state.transcription.state,
      voiceoverState: state.voiceoverJob.state,
      renderState: state.render.state,
      capabilities: detectCapabilities() as unknown as Record<string, boolean | number | string | null>,
      storage,
      locale: navigator.language,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone ?? ''
    }));
    try {
      await navigator.clipboard.writeText(text);
      state.notify({ kind: 'success', title: translate('notice.diagnosticsCopied'), detail: translate('notice.diagnosticsEnv', { name: APP_NAME }) });
    } catch {
      const blob = new Blob([text], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'vidlyrics-diagnostics.json';
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      state.notify({ kind: 'info', title: translate('notice.diagnosticsDownloaded'), detail: translate('notice.clipboardWasUnavailableSoTheReportSavedAsAJson') });
    }
  };

  /**
   * Command palette registry (Ctrl/⌘ + K). Every entry calls the same store
   * commands as the visible controls — the palette adds discoverability, never
   * a second implementation of a feature.
   */
  const paletteCommands: CommandDef[] = [
    // --- Create ---
    { id: 'create.import-song', group: 'Create', title: t('cmd.importSong'), hint: t('cmd.importSongHint'), keywords: ['audio', 'music', 'track', 'mp3', 'wav'], run: () => { showStage('create'); audioInputRef.current?.click(); } },
    { id: 'create.demo', group: 'Create', title: t('cmd.songDemo'), hint: t('cmd.songDemoHint'), keywords: ['example', 'sample', 'starter'], run: () => void tryDemo() },
    { id: 'create.paste', group: 'Create', title: t('cmd.pasteLyrics'), hint: t('cmd.pasteLyricsHint'), keywords: ['composer', 'text', 'lines'], run: () => openInspector('lyrics', 'ed-composer') },
    { id: 'create.import-lyrics', group: 'Create', title: t('cmd.importLyrics'), hint: t('cmd.importLyricsHint'), keywords: ['subtitle', 'file', 'lyrics'], run: () => lyricInputRef.current?.click() },
    { id: 'create.image', group: 'Create', title: t('cmd.importImage'), keywords: ['artwork', 'picture', 'photo'], run: () => imageInputRef.current?.click() },
    { id: 'create.audio-layer', group: 'Create', title: t('cmd.addAudioLayer'), hint: t('cmd.addAudioLayerHint'), keywords: ['cue', 'layer', 'sound'], run: () => { openInspector('design'); audioCueInputRef.current?.click(); } },
    { id: 'create.storyboard', group: 'Create', title: t('cmd.startStoryboard'), keywords: ['scene', 'cartoon', 'board'], run: () => { store.addScene('title'); openInspector('lyrics', 'editor-tabpanel'); } },
    { id: 'create.voiceover', group: 'Create', title: t('cmd.addNarration'), hint: t('cmd.addNarrationHint'), keywords: ['tts', 'speech', 'piper', 'narrate'], run: () => openInspector('lyrics', 'ed-narration') },
    { id: 'create.code', group: 'Create', title: t('cmd.openCode'), hint: t('cmd.openCodeHint'), keywords: ['spec', 'json', 'template', 'programmatic'], enabled: () => useEditor.getState().project.ui.mode !== 'beginner', run: startWithCodeTemplate },
    { id: 'create.build-draft', group: 'Create', title: t('cmd.buildDraft'), hint: t('cmd.buildDraftHint'), keywords: ['draft', 'generate', 'auto'], run: openBuilder },
    // --- Timing ---
    { id: 'timing.review', group: 'Timing', title: t('cmd.reviewTiming'), hint: t('cmd.reviewTimingHint'), keywords: ['sync', 'cues'], run: () => goToWorkflow('timing') },
    { id: 'timing.tap-sync', group: 'Timing', title: t('cmd.tapSync'), hint: t('cmd.tapSyncHint'), keywords: ['tap', 'rhythm', 'beat'], run: () => goToWorkflow('tap-sync') },
    { id: 'timing.transcribe', group: 'Timing', title: t('cmd.transcribe'), hint: t('cmd.transcribeHint'), keywords: ['whisper', 'transcription', 'speech to text', 'asr'], run: () => goToWorkflow('transcription') },
    { id: 'timing.auto', group: 'Timing', title: t('cmd.autoTiming'), keywords: ['distribute', 'guess', 'automatic'], enabled: () => useEditor.getState().project.lyrics.lines.length > 0, run: () => useEditor.getState().generateTimings() },
    { id: 'timing.word', group: 'Timing', title: t('cmd.wordTiming'), hint: t('cmd.wordTimingHint'), keywords: ['words', 'confidence', 'karaoke'], run: () => openInspector('lyrics', 'ed-word-timing', 'timing') },
    // --- Design ---
    { id: 'design.open', group: 'Design', title: t('cmd.designOpen'), hint: t('cmd.designOpenHint'), keywords: ['style', 'typography', 'theme', 'animation'], run: () => openInspector('design') },
    { id: 'design.direction', group: 'Design', title: t('cmd.sceneDirection'), hint: t('cmd.sceneDirectionHint'), keywords: ['director', 'treatment', 'shots'], run: () => openInspector('design') },
    { id: 'design.aspect', group: 'Design', title: t('cmd.changeAspect'), hint: t('cmd.changeAspectHint'), keywords: ['crop', 'portrait', 'square', 'format'], run: () => openInspector('design') },
    // --- Preview ---
    { id: 'preview.open', group: 'Preview', title: t('cmd.previewOpen'), run: () => goToWorkflow('preview') },
    { id: 'preview.play', group: 'Preview', title: t('cmd.playPause'), keywords: ['transport', 'watch'], run: () => void togglePlayback() },
    { id: 'preview.frame-review', group: 'Preview', title: t('cmd.frameReview'), hint: t('cmd.frameReviewHint'), keywords: ['still', 'snapshot', 'proof'], run: openFrameReview },
    // --- Export ---
    { id: 'export.open', group: 'Export', title: t('cmd.exportVideo'), hint: t('cmd.exportVideoHint'), keywords: ['render', 'mp4', 'download'], run: requestExport },
    { id: 'export.backup', group: 'Export', title: t('cmd.saveBackup'), hint: t('cmd.saveBackupHint'), keywords: ['bundle', 'vidlyricsbundle', 'archive'], run: () => void exportPortableProject() },
    { id: 'export.subtitles', group: 'Export', title: t('cmd.downloadSubtitles'), hint: t('cmd.downloadSubtitlesHint'), keywords: ['captions', 'lyrics file', 'subtitles'], run: requestExport },
    // --- Project ---
    { id: 'project.new', group: 'Project', title: t('cmd.newProject'), run: () => void startBlankProject() },
    { id: 'project.open', group: 'Project', title: t('cmd.openProjectFile'), keywords: ['import', 'bundle'], run: () => projectInputRef.current?.click() },
    { id: 'project.projects', group: 'Project', title: t('cmd.projects'), hint: t('cmd.projectsHint'), keywords: ['recent', 'list', 'manage'], run: () => void openProjects() },
    { id: 'project.save', group: 'Project', title: t('cmd.saveNow'), hint: t('cmd.saveNowHint'), keywords: ['autosave', 'persist'], run: () => void persist() },
    { id: 'project.home', group: 'Project', title: t('cmd.backHome'), keywords: ['landing', 'exit'], run: () => void goHome() },
    // --- View ---
    { id: 'view.mode-beginner', group: 'View', title: t('cmd.modeBeginner'), hint: t('cmd.modeBeginnerHint'), keywords: ['guided', 'simple'], enabled: () => useEditor.getState().project.ui.mode !== 'beginner', run: () => useEditor.getState().setUiMode('beginner') },
    { id: 'view.mode-pro', group: 'View', title: t('cmd.modePro'), hint: t('cmd.modeProHint'), keywords: ['full', 'studio'], enabled: () => useEditor.getState().project.ui.mode !== 'pro', run: () => useEditor.getState().setUiMode('pro') },
    { id: 'view.mode-advanced', group: 'View', title: t('cmd.modeAdvanced'), hint: t('cmd.modeAdvancedHint'), keywords: ['power user', 'reactive'], enabled: () => useEditor.getState().project.ui.mode !== 'advanced', run: () => useEditor.getState().setUiMode('advanced') },
    { id: 'view.undo', group: 'View', title: t('cmd.undo'), keywords: ['revert', 'back'], enabled: () => useEditor.getState().canUndo(), run: () => useEditor.getState().undo() },
    { id: 'view.redo', group: 'View', title: t('cmd.redo'), keywords: ['forward'], enabled: () => useEditor.getState().canRedo(), run: () => useEditor.getState().redo() },
    { id: 'view.safe-areas', group: 'View', title: t('cmd.toggleSafeAreas'), keywords: ['crop', 'margins'], run: () => useEditor.getState().setShowGuides(!useEditor.getState().showGuides) },
    { id: 'view.staging', group: 'View', title: t('cmd.toggleStaging'), keywords: ['thirds', 'composition'], run: () => useEditor.getState().setShowStageGuides(!useEditor.getState().showStageGuides) },
    { id: 'view.confidence', group: 'View', title: t('cmd.toggleConfidence'), keywords: ['heatmap', 'confidence'], run: () => useEditor.getState().setShowHeat(!useEditor.getState().showHeat) },
    { id: 'view.language', group: 'View', title: t('cmd.switchLanguage'), hint: t('cmd.switchLanguageHint'), keywords: ['language', 'langue', 'locale', 'i18n'], run: () => {
      const next = LOCALES[(LOCALES.indexOf(getLocale()) + 1) % LOCALES.length]!;
      setLocale(next);
      useEditor.getState().notify({ kind: 'info', title: translate('lang.switched', { name: LOCALE_LABELS[next] }) });
    } },
    { id: 'view.assets', group: 'View', title: t('cmd.toggleAssets'), hint: t('cmd.toggleAssetsHint'), keywords: ['layers', 'navigator', 'files', 'media'], run: () => setAssetsOpen((open) => !open) },
    // --- Help ---
    { id: 'help.explainer', group: 'Help', title: t('cmd.explainer'), hint: t('cmd.explainerHint'), keywords: ['explainer', 'guide', 'what', 'explain', 'help'], run: () => setShowHelp(true) },
    { id: 'help.shortcuts', group: 'Help', title: t('cmd.shortcuts'), keywords: ['keys', 'hotkeys'], run: () => setShowShortcuts(true) },
    { id: 'help.palette', group: 'Help', title: t('cmd.palette'), hint: t('cmd.paletteHint'), keywords: ['search', 'actions'], run: () => setShowPalette(true) }
  ];
  const saveActions = store.saveIssue ? <div className="ed-banner" data-kind="warning" role="status">
    <h3>{store.saveIssue.conflict ? t('editor.saveIssueConflict') : t('editor.saveIssueFailed')}</h3>
    <p>{store.saveIssue.detail}</p>
    <div className="ed-row" style={{ flexWrap: 'wrap' }}>
      {store.saveIssue.conflict
        ? <button className="btn btn-sm btn-primary" type="button" onClick={async () => { if (await openRecoveryCopy()) setShowProjects(false); }}>{t('editor.saveEditAsCopy')}</button>
        : <button className="btn btn-sm btn-primary" type="button" onClick={() => void persist()}>{t('editor.retrySave')}</button>}
      <button className="btn btn-sm btn-ghost" type="button" onClick={() => void exportPortableProject()} disabled={!!store.projectTransfer}>{translate('projects.saveBackup')}</button>
      {store.projectRevision && confirmReopen !== project ? <button className="btn btn-sm btn-ghost" type="button"
        onClick={() => setConfirmReopen(project)}>{t('editor.reopenSavedCut')}</button> : null}
    </div>
    {confirmReopen === project ? <div role="group" aria-label={t('editor.confirmDiscardAria')}>
      <p>{t('editor.confirmDiscard')}</p>
      <div className="ed-row" style={{ flexWrap: 'wrap' }}>
        <button className="btn btn-sm ed-btn-danger" type="button" disabled={!!store.projectTransfer} onClick={async () => {
          if (await reopenSavedProject()) { setConfirmReopen(null); setShowProjects(false); }
        }}>{t('editor.discardUnsaved')}</button>
        <button className="btn btn-sm btn-ghost" type="button" onClick={() => setConfirmReopen(null)}>{t('editor.keepEditing')}</button>
      </div>
    </div> : null}
  </div> : null;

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
      <input ref={audioInputRef} type="file" accept="audio/*,video/*,application/octet-stream,.mp3,.mp2,.wav,.flac,.m4a,.m4b,.aac,.ogg,.opus,.aiff,.aif,.aifc,.caf,.amr,.gsm,.wma,.ape,.wv,.tta,.mpc,.dsf,.dff,.eac3,.ac3,.dts,.qoa,.mod,.xm,.s3m,.it,.mpa,.m1a,.m2a,.mkv,.mka,.avi,.mov,.m4v,.3gp,.3g2" className="sr-only" aria-label={t('editor.file.audio')} onChange={(e) => { void onAudioFiles(e.target.files); e.currentTarget.value = ''; }} />
      <input ref={audioCueInputRef} type="file" accept="audio/*,application/octet-stream,.mp3,.wav,.flac,.m4a,.aac,.ogg,.opus,.aiff,.caf,.wma,.ape,.wv,.tta,.mpc,.dsf,.dff,.eac3,.ac3,.dts,.qoa,.mod,.xm,.s3m,.it" className="sr-only" aria-label={t('editor.file.audioCue')} onChange={(e) => { void onAudioCueFiles(e.target.files); e.currentTarget.value = ''; }} />
      <input ref={projectInputRef} type="file" accept=".vidlyricsbundle,.vidlyricsproject,.vlsp,.json" aria-label={t('editor.file.project')} className="sr-only" onChange={(e) => { void onProjectFiles(e.target.files); e.currentTarget.value = ''; }} />
      <input ref={lyricInputRef} type="file" accept=".lrc,.srt,.vtt,.ass,.ssa,.txt,.json" className="sr-only" aria-label={t('editor.file.lyric')} onChange={(e) => { void onLyricFiles(e.target.files); e.currentTarget.value = ''; }} />
      <input ref={imageInputRef} type="file" accept="image/*" className="sr-only" aria-label={t('editor.file.backgroundImage')} onChange={(e) => { void onImageFiles(e.target.files); e.currentTarget.value = ''; }} />

      {/* ---------------- top bar ---------------- */}
      <header className="ed-top" onKeyDown={event => {
        if (event.key === 'Escape' && actionsOpen) {
          setActionsOpen(false);
          event.currentTarget.querySelector<HTMLButtonElement>('[aria-controls="studio-actions"]')?.focus();
        }
      }}>
        <Link to="/" className="mkt-brand" style={{ fontSize: 'var(--step-0)', flex: 'none' }} aria-label="Back to home" onClick={event => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault(); void goHome();
        }}>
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
            placeholder={t('editor.titlePlaceholder')}
            onChange={(e) => store.setMeta({ title: e.target.value })}
            aria-label={t('editor.projectTitle')}
          />
          <input
            className="ed-artist-input"
            value={project.meta.artist}
            placeholder={t('editor.artistPlaceholder')}
            onChange={(e) => store.setMeta({ artist: e.target.value })}
            aria-label={t('editor.artist')}
          />
        </div>
        <span
          className="ed-save"
          data-dirty={dirty ? 'true' : 'false'}
          role="status"
          title={studioStatus}
          aria-label={studioStatus}
        >
          {saveStatus}
        </span>

        {/* Project menu: every project-level operation lives here so the
            header keeps one job — navigate, add, export. */}
        <details className="ed-menu ed-project-menu">
          <summary aria-label={t('editor.projectMenu')}>{t('editor.projectMenu')}</summary>
          <div className="ed-menu-popover" onClick={closeMenuOnClick}>
            <p className="ed-menu-status" role="status">{studioStatus} · {t('editor.localOnly')}</p>
            <button className="ed-menu-item" type="button" onClick={() => void startBlankProject()}>{translate('projects.new')}</button>
            <button className="ed-menu-item" type="button" onClick={() => projectInputRef.current?.click()}>{t('editor.menuOpenProject')}</button>
            <button className="ed-menu-item" type="button" onClick={() => void openProjects()}>{translate('projects.title')}</button>
            <button className="ed-menu-item" type="button" disabled={!!store.projectTransfer} onClick={() => void exportPortableProject()}>{translate('projects.saveBackup')}</button>
            <button className="ed-menu-item" type="button" onClick={async () => {
              const granted = await requestPersistentStorage();
              store.notify({ kind: 'info', title: granted ? translate('notice.persistentStorageGranted') : translate('notice.persistentStorageNotGranted'), detail: translate('notice.keepASeparateBackupEitherWay') });
            }}>{translate('projects.protect')}</button>
            <button className="ed-menu-item" type="button" onClick={() => void copyDiagnostics()}>{t('editor.menuCopyDiagnostics')}</button>
            <hr className="ed-menu-sep" />
            <div className="ed-menu-group" role="radiogroup" aria-label={t('editor.interfaceMode')}>
              <p className="ed-menu-label" aria-hidden="true">{t('editor.interfaceMode')}</p>
              {([
                ['beginner', 'editor.modeBeginner', 'editor.modeBeginnerTitle'],
                ['pro', 'editor.modePro', 'editor.modeProTitle'],
                ['advanced', 'editor.modeAdvanced', 'editor.modeAdvancedTitle']
              ] as const).map(([id, labelKey, titleKey]) => (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={project.ui.mode === id}
                  className={`ed-menu-item${project.ui.mode === id ? ' is-on' : ''}`}
                  title={t(titleKey)}
                  onClick={() => store.setUiMode(id)}
                >{t(labelKey)}</button>
              ))}
            </div>
            <hr className="ed-menu-sep" />
            <div className="ed-menu-group" role="group" aria-label={t('editor.examples')}>
              <p className="ed-menu-label" aria-hidden="true">{t('editor.examples')}</p>
              <button className="ed-menu-item" type="button" onClick={() => void tryDemo()}>{t('editor.menuDemoSong')}</button>
              <button className="ed-menu-item" type="button" onClick={() => loadExampleTemplate('script-explainer')}>{t('editor.menuTemplateScript')}</button>
              <button className="ed-menu-item" type="button" onClick={() => loadExampleTemplate('social-reel')}>{t('editor.menuTemplateReel')}</button>
            </div>
            <hr className="ed-menu-sep" />
            <button className="ed-menu-item" type="button" onClick={() => setShowShortcuts(true)}>{translate('shortcuts.aria')}</button>
            <button className="ed-menu-item" type="button" onClick={() => setShowPalette(true)}>{t('editor.menuCommandPalette')}</button>
            <button className="ed-menu-item" type="button" onClick={() => void goHome()}>{t('cmd.backHome')}</button>
            <hr className="ed-menu-sep" />
            <div className="ed-menu-note">
              <p>{t('editor.menuNote')}</p>
              <OfflineStatus />
            </div>
          </div>
        </details>

        <div className="ed-edit-actions ed-hide-mobile">
          <button className="btn btn-sm btn-ghost" onClick={() => store.undo()} disabled={!store.canUndo()} title={store.undoLabel() ?? t('editor.nothingToUndo')}>
            {t('cmd.undo')}
          </button>
          <button className="btn btn-sm btn-ghost" onClick={() => store.redo()} disabled={!store.canRedo()} title={store.redoLabel() ?? t('editor.nothingToRedo')}>
            {t('cmd.redo')}
          </button>
        </div>

        {/* Universal add: one contextual menu instead of permanent tool buttons. */}
        <details className="ed-menu ed-add-menu">
          <summary aria-label={t('editor.addMenu')}>{t('editor.addMenu')}</summary>
          <div className="ed-menu-popover" onClick={closeMenuOnClick}>
            <button className="ed-menu-item" type="button" onClick={() => { showStage('create'); audioInputRef.current?.click(); }}>{t('editor.addSong')}</button>
            <button className="ed-menu-item" type="button" onClick={() => lyricInputRef.current?.click()}>{t('editor.addLyric')}</button>
            <button className="ed-menu-item" type="button" onClick={() => { openInspector('design'); audioCueInputRef.current?.click(); }}>{t('editor.addAudioLayer')}</button>
            <button className="ed-menu-item" type="button" onClick={() => imageInputRef.current?.click()}>{t('editor.addBackgroundImage')}</button>
            <button className="ed-menu-item" type="button" onClick={() => { store.addScene('title'); openInspector('lyrics', 'editor-tabpanel'); }}>{t('editor.addScene')}</button>
            <button className="ed-menu-item" type="button" onClick={() => openInspector('lyrics', 'ed-narration')}>{t('editor.addVoiceover')}</button>
            {project.ui.mode !== 'beginner' ? (
              <button className="ed-menu-item" type="button" onClick={startWithCodeTemplate}>{t('editor.addCode')}</button>
            ) : null}
          </div>
        </details>

        <button
          className="btn btn-sm btn-ghost ed-hide-mobile"
          type="button"
          onClick={() => setShowPalette(true)}
          aria-label={t('editor.commandPaletteKbd')}
          title={t('editor.commandPaletteTitle')}
        >⌘K</button>

        <button className="btn btn-primary ed-export-btn" onClick={requestExport}>
          {busy ? t('editor.rendering') : t('cmd.exportVideo')}
        </button>

        <button className="ed-mobile-action btn btn-sm btn-ghost" aria-expanded={actionsOpen} aria-controls="studio-actions" onClick={() => setActionsOpen(!actionsOpen)}>{t('editor.actions')}</button>
        <div className="ed-top-actions" id="studio-actions" onClick={event => {
          if (event.target instanceof Element && event.target.closest('button')) setActionsOpen(false);
        }}>
          <label className="ed-mobile-action ed-field">{t('editor.artist')}
            <input className="ed-input" value={project.meta.artist} onChange={e => store.setMeta({ artist: e.target.value })} />
          </label>
          <button className="ed-mobile-action btn btn-sm btn-ghost" aria-pressed={store.showGuides} onClick={() => store.setShowGuides(!store.showGuides)}>{t('editor.safeAreas')}</button>
          <button className="ed-mobile-action btn btn-sm btn-ghost" aria-pressed={store.showStageGuides} onClick={() => store.setShowStageGuides(!store.showStageGuides)}>{t('editor.stagingGuides')}</button>
          <button className="ed-mobile-action btn btn-sm btn-ghost" aria-pressed={store.showHeat} onClick={() => store.setShowHeat(!store.showHeat)}>{t('editor.timingConfidence')}</button>
          <button className="ed-mobile-action btn btn-sm btn-ghost" onClick={() => tapActive ? store.stopTapSync() : store.startTapSync()}>{t('editor.tapSync')}</button>
          <button className="ed-mobile-action btn btn-sm btn-ghost" onClick={() => store.undo()} disabled={!store.canUndo()} title={store.undoLabel() ?? t('editor.nothingToUndo')}>{t('cmd.undo')}</button>
          <button className="ed-mobile-action btn btn-sm btn-ghost" onClick={() => store.redo()} disabled={!store.canRedo()} title={store.redoLabel() ?? t('editor.nothingToRedo')}>{t('cmd.redo')}</button>
          <button className="ed-mobile-action btn btn-sm btn-ghost" onClick={() => setShowShortcuts(true)}>{translate('shortcuts.aria')}</button>
          <button className="ed-mobile-action btn btn-sm btn-ghost" onClick={() => setShowPalette(true)}>{t('editor.menuCommandPalette')}</button>
        </div>
      </header>

      <ProductionWorkflow step={workflowStep} blocker={renderBlocker} trackLoading={relinkingAudio}
        hasPendingDraft={Boolean(composerDraft.trim()) || (codeSession?.draft !== undefined && codeSession.draft.appliedTo === undefined)}
        onNavigate={goToWorkflow} buildBlocked={buildBlocked} onBuild={openBuilder} />

      {/* ---------------- rail ---------------- */}
      <nav className="ed-rail" aria-label={t('editor.tools')}>
        <button className="ed-rail-btn" aria-label={t('editor.railScript')} aria-pressed={panel === 'lyrics'} title={t('editor.railScript')} onClick={() => openInspector('lyrics')}><RailIcon name="script" /></button>
        <button className="ed-rail-btn" aria-label={t('editor.railAssets')} aria-pressed={assetsOpen} title={t('editor.railAssets')} onClick={() => setAssetsOpen((open) => !open)}><RailIcon name="assets" /></button>
        {project.ui.mode !== 'beginner' ? (
          <button className="ed-rail-btn" aria-label={t('editor.railCode')} aria-pressed={panel === 'code'} title={t('editor.railCode')} onClick={() => openInspector('code')}><RailIcon name="code" /></button>
        ) : null}
        <button className="ed-rail-btn" aria-label={t('editor.railDesign')} aria-pressed={panel === 'design'} title={t('editor.railDesign')} onClick={() => openInspector('design')}><RailIcon name="design" /></button>
        <button className="ed-rail-btn" aria-label={t('editor.railExport')} aria-pressed={panel === 'export'} title={t('editor.railExport')} onClick={() => openInspector('export', 'editor-tabpanel')}><RailIcon name="export" /></button>
        {project.ui.mode !== 'beginner' ? (
          <>
            <span className="ed-rail-sep" />
            <button className="ed-rail-btn" aria-label={t('editor.railSafeAreas')} aria-pressed={store.showGuides} title={t('editor.railSafeAreas')} onClick={() => store.setShowGuides(!store.showGuides)}><RailIcon name="safe" /></button>
            <button className="ed-rail-btn" aria-label={t('editor.stagingGuides')} aria-pressed={store.showStageGuides} title={t('editor.railStagingTitle')} onClick={() => store.setShowStageGuides(!store.showStageGuides)}><RailIcon name="staging" /></button>
            <button className="ed-rail-btn" aria-label={t('editor.railConfidence')} aria-pressed={store.showHeat} title={t('editor.railConfidence')} onClick={() => store.setShowHeat(!store.showHeat)}><RailIcon name="confidence" /></button>
          </>
        ) : null}
        <span className="ed-rail-sep" />
        <button className="ed-rail-btn" aria-label={t('editor.tapSync')} aria-pressed={tapActive} title={t('editor.tapSync')} onClick={() => (tapActive ? store.stopTapSync() : store.startTapSync())}><RailIcon name="sync" /></button>
        <span className="ed-rail-sep" />
        <button className="ed-rail-btn" aria-label={translate('help.aria')} title={translate('help.railTitle')} onClick={() => setShowHelp(true)}><RailIcon name="help" /></button>
      </nav>

      {/* ---------------- assets & layers ---------------- */}
      <AssetsPanel
        open={assetsOpen}
        onClose={() => setAssetsOpen(false)}
        onImportSong={() => { showStage('create'); audioInputRef.current?.click(); }}
        onImportImage={() => imageInputRef.current?.click()}
        onAddAudioLayer={() => { openInspector('design'); audioCueInputRef.current?.click(); }}
        onOpenNarration={() => openInspector('lyrics', 'ed-narration')}
        onOpenLyrics={() => openInspector('lyrics', 'editor-tabpanel')}
      />

      {/* ---------------- stage ---------------- */}
      <main className="ed-stage" id="ed-stage" tabIndex={-1} aria-label={t('editor.previewTimeline')}>
        {store.audioMissing && project.audio ? (
          <div className="ed-empty" id="ed-relink" style={{ gridRow: '1 / 3', placeSelf: 'center' }} role="alert" tabIndex={-1}>
            <h2>{t('editor.relinkTitle')}</h2>
            <p>
              {t('editor.relinkBody', { name: project.audio.fileName })}
            </p>
            {relinkingAudio ? <p className="ed-hint" role="status">{t('editor.relinkVerifying')}</p> : null}
            {media.state === 'FAILED' && media.error ? (
              <div className="ed-banner" data-kind="error" style={{ textAlign: 'left', maxWidth: 460 }}>
                <h3>{media.error.title}</h3>
                <p>{media.error.detail}</p>
              </div>
            ) : null}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
              <button className="btn btn-primary" onClick={() => audioInputRef.current?.click()} disabled={relinkingAudio}>{relinkingAudio ? t('editor.relinking') : t('editor.relinkTitle')}</button>
              <button className="btn btn-ghost" onClick={() => lyricInputRef.current?.click()}>{t('editor.importLyrics')}</button>
              <button className="btn btn-ghost" onClick={() => projectInputRef.current?.click()}>{t('editor.menuOpenProject')}</button>
            </div>
          </div>
        ) : media.error || !hasTimelineContent ? (
          <div className="ed-start-wrap" style={{ gridRow: '1 / 3', placeSelf: 'center' }}>
            <StartScreen
              busy={!!store.projectTransfer}
              onStarter={startStarter}
              onContinue={() => void openProjects()}
              onExample={() => void tryDemo()}
              onOpenFile={() => projectInputRef.current?.click()}
            />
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
          <Preview onFrameReview={openFrameReview} reviewDisabled={relinkingAudio || busy} />
        )}
        {hasTimelineContent && !(store.audioMissing && project.audio) ? <Timeline /> : null}
      </main>

      {/* ---------------- panel ---------------- */}
      <aside className="ed-panel" aria-label={t('editor.inspector')}>
        <div className="ed-tabs">
          <div className="ed-tab-list" role="tablist" aria-label={t('editor.panels')}>
            {(project.ui.mode === 'beginner'
              ? (['lyrics', 'design', 'export'] as const)
              : (['lyrics', 'code', 'design', 'export'] as const)
            ).map((tab, index, tabs) => (
              <button
                key={tab}
                id={`editor-tab-${tab}`}
                className="ed-tab"
                type="button"
                role="tab"
                aria-selected={panel === tab}
                aria-controls="editor-tabpanel"
                tabIndex={panel === tab ? 0 : -1}
                onClick={() => openInspector(tab)}
                onKeyDown={(event) => {
                  let nextIndex: number | null = null;
                  if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
                  else if (event.key === 'ArrowLeft') nextIndex = (index + tabs.length - 1) % tabs.length;
                  else if (event.key === 'Home') nextIndex = 0;
                  else if (event.key === 'End') nextIndex = tabs.length - 1;
                  if (nextIndex === null) return;
                  event.preventDefault();
                  const next = tabs[nextIndex]!;
                  openInspector(next);
                  document.getElementById(`editor-tab-${next}`)?.focus();
                }}
              >
                {tab === 'lyrics' ? t('editor.script') : tab}
              </button>
            ))}
          </div>
          <button className="ed-panel-close" type="button" onClick={() => showStage(hasTimelineContent ? 'preview' : 'create', 'ed-stage')} aria-label={t('editor.closePanel')}>✕</button>
        </div>
        {selectionContext && !selectionContext.resolved ? (
          <div className="ed-context-bar" role="status">
            <span className="ed-context-text">
              <strong>{selectionContext.description}</strong>
              {selectionContext.label ? <span className="ed-context-label">“{selectionContext.label}”</span> : null}
            </span>
            <span className="ed-context-actions">
              <button className="btn btn-sm btn-primary" type="button" onClick={() => openInspector('lyrics', 'editor-tabpanel')}>
                {t('editor.editTextTiming')}
              </button>
              <button className="btn btn-sm btn-ghost" type="button" onClick={() => store.setSelection([])}>
                {t('editor.deselect')}
              </button>
            </span>
          </div>
        ) : null}
        <div id="editor-tabpanel" className="ed-panel-body" role="tabpanel" aria-labelledby={`editor-tab-${panel}`} tabIndex={0}>
          {panel === 'lyrics' ? <LyricsPanel draft={composerDraft} jump={visit} onDraftChange={value => setComposerDraftState({ projectId: project.id, value })} /> : null}
          {panel === 'code' ? <CodePanel key={project.id} draft={codeSession?.draft} liveSync={codeSession?.live ?? true}
            onDraftChange={draft => setCodeState(current => ({ projectId: project.id, draft, live: current?.projectId === project.id ? current.live : undefined }))}
            onLiveSyncChange={live => setCodeState(current => ({ projectId: project.id, live, draft: current?.projectId === project.id ? current.draft : undefined }))} /> : null}
          {panel === 'design' ? <DesignPanel onAddAudioCue={() => audioCueInputRef.current?.click()} /> : null}
          {panel === 'export' ? <ExportPanel blocker={renderBlocker} trackLoading={relinkingAudio} effectiveExport={exportSettings} errors={exportErrors} onFrameReview={openFrameReview} /> : null}
        </div>
      </aside>

      {/* ---------------- transport ---------------- */}
      <footer className="ed-transport">
        <button className="ed-transport-btn" onClick={() => seekTo(0)} title={t('editor.goToStart')} aria-label={t('editor.goToStart')}>⏮</button>
        <button className="ed-transport-btn" data-primary="true" onClick={() => void togglePlayback()} title={t('cmd.playPause')} aria-label={playing ? t('editor.pause') : t('editor.play')}>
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
          aria-label={t('editor.scrub')}
        />
        <span className="ed-transport-spacer" />
        <span className="mono" style={{ fontSize: 11, color: 'var(--text-faint)' }}>
          {media.state === 'READY'
            ? t('editor.audioReady')
            : media.state !== 'IDLE'
              ? media.state
              : project.voiceover
                ? t('editor.voiceoverReady')
                : project.lyrics.lines.length > 0
                  ? translate('editor.sceneCount', { n: project.lyrics.lines.length, s: project.lyrics.lines.length === 1 ? '' : 's' })
                  : t('editor.idle')}
        </span>
        {busy ? (
          <button className="btn btn-sm btn-ghost" onClick={() => cancelExport()}>{t('editor.cancelRender')}</button>
        ) : null}
      </footer>

      <nav className="ed-workspace-switch" aria-label={t('editor.mobileWorkspace')}>
        <button aria-pressed={!panelOpen} onClick={() => showStage(hasTimelineContent ? 'preview' : 'create')}>{t('editor.previewTimeline')}</button>
        <button aria-pressed={panelOpen} onClick={() => openInspector(panel)}>{t('editor.editProject')}</button>
      </nav>

      {/* ---------------- tap-sync ---------------- */}
      {tapActive ? (
        <div id="ed-tap-sync" className="ed-tap" role="region" aria-label={t('editor.tapSyncRegion')} tabIndex={-1}>
          <div className="ed-tap-head">
            <div>
              <strong>{t('editor.tapSync')}</strong>{' '}
              <span className="ed-hint">
                {t('editor.tapHint', { done: tap.taps.length, total: project.lyrics.lines.length })}
              </span>
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button className="btn btn-sm btn-ghost" onClick={() => void togglePlayback()}>{playing ? t('editor.pause') : t('editor.play')}</button>
              <button className="btn btn-sm btn-ghost" onClick={() => store.tapAt(compositionToLyricTime(useEditor.getState().project, useEditor.getState().playheadUs))}>{t('editor.markLine')}</button>
              <button className="btn btn-sm btn-ghost" onClick={() => store.tapUndo()} disabled={tap.taps.length === 0}>{t('editor.undoTap')}</button>
              <button className="btn btn-sm btn-ghost" onClick={() => store.tapReset()}>{t('editor.reset')}</button>
              <button className="btn btn-sm btn-primary" onClick={() => store.applyTapTimings()} disabled={tap.taps.length === 0}>{t('editor.applyTimings')}</button>
              <button className="btn btn-sm btn-ghost" onClick={() => store.stopTapSync()}>{translate('common.close')}</button>
            </div>
          </div>
          <div className="ed-tap-progress">
            <i style={{ width: `${Math.round(tapProgress(tap, project.lyrics.lines.length) * 100)}%` }} />
          </div>
        </div>
      ) : null}

      {/* ---------------- toasts ---------------- */}
      <div className="ed-toasts" role="status" aria-live="polite">
        {store.projectTransfer && <div className="ed-toast" data-kind="info">
          <strong>{store.projectTransfer.kind === 'import' ? t('editor.transferOpening') : t('editor.transferSaving')}</strong>
          <p>{store.projectTransfer.message}</p>
          <button className="btn btn-sm btn-ghost" type="button" onClick={cancelProjectTransfer}>{t('editor.cancelTransfer')}</button>
        </div>}
        {!showProjects ? saveActions : null}
        {activeProjectPeers > 0 ? (
          <div className="ed-toast" data-kind="warning" role="alert">
            <strong>{t('editor.peersTitle')}</strong>
            <p>{t('editor.peersBody', { n: activeProjectPeers, tabs: activeProjectPeers === 1 ? 'tab is' : 'tabs are' })}</p>
          </div>
        ) : null}
        {notices.map((notice) => {
          const canUndoNotice = Boolean(notice.undoCommand && useEditor.getState().history.past.at(-1) === notice.undoCommand);
          return (
            <div key={notice.id} className="ed-toast" data-kind={notice.kind}>
              <strong>{notice.title}</strong>
              {notice.detail ? <p>{notice.detail}</p> : null}
              {notice.undoCommand ? <button className="btn btn-sm btn-ghost" type="button" disabled={!canUndoNotice} onClick={() => { store.undoIfCurrentCommand(notice.undoCommand!); store.dismissNotice(notice.id); }}>{t('cmd.undo')}</button> : null}
              <button className="ed-icon-btn" style={{ justifySelf: 'end' }} onClick={() => store.dismissNotice(notice.id)} aria-label={t('editor.dismiss')}>✕</button>
            </div>
          );
        })}
      </div>

      {showFrameReview && frameReview && createPortal(
        <FrameReviewDialog project={project} output={exportSettings} initialTimeUs={frameReview.timeUs}
          canProof={canProof && !store.projectTransfer}
          onClose={() => setFrameReview(null)}
          onShowFrame={timeUs => {
            setFrameReview(null);
            seekTo(timeUs);
            showStage('preview', 'ed-stage');
          }}
          onProof={(plan, separateWav) => {
            setFrameReview(null);
            openInspector('export', 'editor-tabpanel');
            void runExport(plan, { kind: 'proof', separateWav });
          }} />,
        document.body
      )}

      {showDraftBuilder && <BuildDraftDialog key={project.id} project={project} audioMissing={store.audioMissing}
        initialSource={draftStart} textDraft={composerIsCode ? '' : composerDraft} codeDraft={pendingCode || (composerIsCode ? composerDraft : '')}
        onDismiss={() => setDraftProjectId(null)}
        onBuilt={source => {
          setDraftProjectId(null);
          if (source.kind !== 'current' && source.text === composerDraft && (source.kind !== 'song' || !source.fileName)) setComposerDraftState({ projectId: project.id, value: '' });
          if (source.kind === 'code' && source.text === pendingCode) setCodeState(state => state ? { ...state, draft: undefined } : state);
          const cut = useEditor.getState().project;
          openInspector('lyrics', isStoryboardSource(cut.lyrics.source) ? 'ed-scene-timing' : 'ed-word-timing', 'timing');
        }} />}

      {/* ---------------- shortcuts ---------------- */}
      {showHelp ? <HelpOverlay onClose={() => setShowHelp(false)} /> : null}

      {showShortcuts ? (
        <div className="ed-modal-backdrop" onClick={() => setShowShortcuts(false)}>
          <div ref={shortcutsDialogRef} className="ed-modal" role="dialog" aria-modal="true" aria-label={translate('shortcuts.aria')} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
            <h2>{translate('shortcuts.title')}</h2>
            <p className="ed-hint">{translate('shortcuts.hint')}</p>
            <table className="compare">
              <tbody>
                {SHORTCUTS.map(([key, description]) => (
                  <tr key={key}>
                    <td><span className="ed-tap-key">{key}</span></td>
                    <td>{translate(description)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button className="btn btn-sm btn-ghost" onClick={() => setShowShortcuts(false)}>{translate('common.close')}</button>
          </div>
        </div>
      ) : null}

      {/* ---------------- command palette ---------------- */}
      {showPalette ? <CommandPalette commands={paletteCommands} onClose={() => setShowPalette(false)} /> : null}

      {/* ---------------- guided tour (beginner mode, one-time per project) ---------------- */}
      {project.ui.mode === 'beginner' && !project.ui.tourCompleted && !store.projectTransfer ? (
        <GuidedTour onDone={() => store.completeTour()} />
      ) : null}

      {/* ---------------- projects ---------------- */}
      {showProjects ? (
        <div className="ed-modal-backdrop" onClick={() => setShowProjects(false)}>
          <div ref={projectsDialogRef} className="ed-modal" role="dialog" aria-modal="true" aria-label={translate('projects.aria')} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
            <h2>{translate('projects.title')}</h2>
            <p className="ed-hint">{translate('projects.sub')}</p>
            {saveActions ?? <button className="btn btn-sm btn-primary" type="button" onClick={() => void exportPortableProject()} disabled={!!store.projectTransfer}>{translate('projects.saveBackup')}</button>}
            <button className="btn btn-sm btn-ghost" type="button" onClick={async () => {
              const granted = await requestPersistentStorage();
              store.notify({ kind: 'info', title: granted ? translate('notice.persistentStorageGranted') : translate('notice.persistentStorageNotGranted'), detail: translate('notice.keepASeparateBackupEitherWay') });
            }}>{translate('projects.protect')}</button>
            <div style={{ display: 'grid', gap: 6, maxHeight: '40svh', overflowY: 'auto' }}>
              {projects.length === 0 ? <p className="ed-hint">{translate('projects.empty')}</p> : null}
              {projects.map((p) => (
                <div key={p.id} className="ed-row" style={{ padding: 8, border: '1px solid var(--line)', borderRadius: 4 }}>
                  <div style={{ minWidth: 0 }}>
                    <strong style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.title}</strong>
                    <span className="ed-hint">
                      {p.lineCount} scenes · {translate(p.hasAudio ? 'projects.metaAudio' : p.hasVoiceover ? 'projects.metaTts' : 'projects.metaScript')} · {new Date(p.updatedAt).toLocaleString()}
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button className="btn btn-sm btn-ghost" disabled={!!store.projectTransfer} onClick={async () => { if (await loadStoredProject(p.id)) { setPendingProjectDeleteId(null); setShowProjects(false); } }}>{translate('projects.open')}</button>
                    <button className="btn btn-sm btn-ghost" onClick={() => setPendingProjectDeleteId(current => current === p.id ? null : p.id)}>
                      {translate(pendingProjectDeleteId === p.id ? 'projects.cancelDelete' : 'projects.delete')}
                    </button>
                  </div>
                  {p.previousSavedAt ? <button className="btn btn-sm btn-ghost" type="button" style={{ gridColumn: '1 / -1', justifySelf: 'start' }}
                    title={translate('projects.savedAt', { date: new Date(p.previousSavedAt).toLocaleString() })} disabled={!!store.projectTransfer}
                    onClick={async () => { if (await openRecoveryCopy(p.id)) setShowProjects(false); }}>{translate('projects.previousRevision')}</button> : null}
                  {(() => {
                    const entries = revisionEntries(revisionLog, p.id);
                    if (!entries.length) return null;
                    return (
                      <details className="ed-revision-history" style={{ gridColumn: '1 / -1' }}>
                        <summary style={{ cursor: 'pointer', fontSize: 12, fontWeight: 600, color: '#94a3b8' }}>
                          {translate(entries.length === 1 ? 'projects.historyOne' : 'projects.historyMany', { n: entries.length })}
                        </summary>
                        <ul style={{ margin: '6px 0 0', paddingInlineStart: 18, listStyle: 'disc' }}>
                          {entries.map((entry, index) => (
                            <li key={`${entry.at}-${index}`} style={{ fontSize: 11, color: '#94a3b8', lineHeight: 1.7 }}>
                              {translate(entry.scenes === 1 ? 'projects.entryOne' : 'projects.entryMany', { date: new Date(entry.at).toLocaleString(), n: entry.scenes })}
                            </li>
                          ))}
                        </ul>
                        {p.previousSavedAt ? (
                          <p style={{ margin: '6px 0 0', fontSize: 11, color: '#94a3b8' }}>
                            {translate('projects.restoreHint', { date: new Date(p.previousSavedAt).toLocaleString() })}
                          </p>
                        ) : null}
                      </details>
                    );
                  })()}
                  {pendingProjectDeleteId === p.id ? (
                    <div className="ed-banner" data-kind="warning" role="alert" style={{ gridColumn: '1 / -1', textAlign: 'left' }}>
                      <strong>{translate('projects.deleteAsk', { title: p.title })}</strong>
                      <p>{translate('projects.deleteWarn')}</p>
                      <div className="ed-row">
                        <button className="btn btn-sm ed-btn-danger" type="button" onClick={async () => {
                          await removeStoredProject(p.id, p.revision);
                          setPendingProjectDeleteId(null);
                          try { setProjects(await listProjects()); }
                          catch (error) {
                            store.notify({ kind: 'error', title: translate('notice.couldNotRefreshProjects'), detail: error instanceof Error ? error.message : String(error) });
                          }
                        }}>
                          {translate('projects.deletePermanently')}
                        </button>
                        <button className="btn btn-sm btn-ghost" type="button" onClick={() => setPendingProjectDeleteId(null)}>{translate('projects.keep')}</button>
                      </div>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn btn-sm btn-primary" disabled={!!store.projectTransfer} onClick={() => void startBlankProject()}>{translate('projects.new')}</button>
              <button className="btn btn-sm btn-ghost" onClick={() => setShowProjects(false)}>{translate('common.close')}</button>
            </div>
          </div>
        </div>
      ) : null}

      {/* ---------------- replace-track re-match wizard ---------------- */}
      {showRematch ? (
        <RematchPrompt
          dialogRef={rematchDialogRef}
          onKeep={() => setShowRematch(false)}
          onRedistribute={() => {
            const { project: current } = useEditor.getState();
            const duration = current.audio?.durationUs ?? null;
            if (!duration) {
              store.notify({ kind: 'error', title: translate('notice.noTrackDurationAvailable'), detail: translate('notice.waitForTheImportToFinishThenTryAgain') });
              setShowRematch(false);
              return;
            }
            store.commit('Redistribute cues to the new track', proj => ({
              ...proj,
              lyrics: { ...proj.lyrics, lines: estimateLineTimings(proj.lyrics.lines, { durationUs: duration }) }
            }));
            store.notify({
              kind: 'success', title: translate('notice.cuesRedistributed'),
              detail: translate('notice.unlockedCuesWereReEstimatedAcrossTheNewTrackCo')
            });
            setShowRematch(false);
          }}
          onTranscribe={() => { setShowRematch(false); goToWorkflow('transcription'); }}
        />
      ) : null}

      {dragOver ? (
        <div className="ed-modal-backdrop" style={{ pointerEvents: 'none' }}>
          <div className="ed-modal" style={{ textAlign: 'center', pointerEvents: 'none' }}>
            <h2>{t('editor.dropImport')}</h2>
            <p className="ed-hint">{t('editor.dropBody')}</p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
