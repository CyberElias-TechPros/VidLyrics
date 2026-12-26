import { useEffect, useMemo, useRef, useState } from 'react';
import { useEditor } from '../../state/store';
import { parseVideoSpecJson, type SpecIssue } from '../../core/spec/schema';
import { projectToVideoSpec, readProjectVoicePrefs, serialiseVideoSpec } from '../../core/spec/compiler';
import { buildAiSpecPrompt, SCENE_SNIPPETS, VIDEO_TEMPLATES, type VideoTemplate } from '../../core/spec/templates';
import { deleteCustomTemplate, listCustomTemplates, saveCustomTemplate, type StoredCustomTemplate } from '../../core/spec/customTemplates';
import { directSpec } from '../../core/spec/director';
import {
  cancelVoiceoverGeneration,
  exportVideoSpecFile,
  generateVoiceover,
  importVideoSpecText,
  persist,
  projectTimelineDurationUs,
  seekTo
} from '../../media/session';
import { formatClock, usFromMs } from '../../core/time';
import { bundledVoice, DEFAULT_VOICE_B } from '../../core/audio/voices';
import { translate } from '../../core/i18n/i18n';

function isGenerationBusy(state: string): boolean {
  return ['PREPARING', 'DOWNLOADING', 'LOADING', 'RUNNING', 'SAVING'].includes(state);
}

export interface CodeDraft {
  value: string;
  /** Preserve applied formatting only while the visual project still matches it. */
  appliedTo?: string;
}

/**
 * Video-as-Code inspector panel.
 *
 * Lets users author, tweak and version-control complete multi-scene videos as
 * declarative JSON (`vidlyrics.spec` v2; v1 remains compatible). Syncs bidirectionally with the visual
 * editor: code edits update the preview canvas and timeline in real time, and
 * timeline drags, theme edits or local TTS runs keep the JSON current.
 */
export function CodePanel({ draft, onDraftChange, liveSync, onLiveSyncChange }: {
  draft?: CodeDraft;
  onDraftChange: (draft: CodeDraft | undefined) => void;
  liveSync: boolean;
  onLiveSyncChange: (live: boolean) => void;
}) {
  const project = useEditor((s) => s.project);
  const voiceoverJob = useEditor((s) => s.voiceoverJob);
  const transcriptionState = useEditor((s) => s.transcription.state);
  const store = useEditor();

  const canonicalJson = useMemo(() => serialiseVideoSpec(project), [project]);
  const pendingDraft = draft !== undefined && draft.appliedTo === undefined;
  const code = draft && (pendingDraft || draft.appliedTo === canonicalJson) ? draft.value : canonicalJson;
  const [issues, setIssues] = useState<SpecIssue[]>(() => pendingDraft ? parseVideoSpecJson(code).issues : []);
  const [templatesOpen, setTemplatesOpen] = useState(project.lyrics.lines.length === 0);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [saveBadge, setSaveBadge] = useState('');
  const [saveBlurb, setSaveBlurb] = useState('');
  const [customTemplates, setCustomTemplates] = useState<StoredCustomTemplate[]>(() => listCustomTemplates());

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(
    () => () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    },
    []
  );

  const compileAndApply = (source: string, options: { coalesce?: boolean; notifyOnSuccess?: boolean } = {}): boolean => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = null;
    if (source === serialiseVideoSpec(useEditor.getState().project)) {
      onDraftChange(undefined);
      setIssues([]);
      return true;
    }
    const parsed = parseVideoSpecJson(source);
    if (!parsed.ok || !parsed.spec) {
      setIssues(parsed.issues);
      return false;
    }
    setIssues([]);
    store.applyVideoSpec(parsed.spec, {
      label: 'Edit video spec',
      coalesceKey: options.coalesce ? 'code-edit' : undefined
    });
    onDraftChange({ value: source, appliedTo: serialiseVideoSpec(useEditor.getState().project) });
    if (options.notifyOnSuccess) {
      store.notify({
        kind: 'success',
        title: translate('notice.specCompiled'),
        detail: translate(parsed.spec.scenes.length === 1 ? 'notice.scenesActiveOne' : 'notice.scenesActiveMany', { n: parsed.spec.scenes.length })
      });
    }
    return true;
  };

  const onCodeChange = (next: string) => {
    onDraftChange({ value: next });
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (!liveSync) {
      const check = parseVideoSpecJson(next);
      setIssues(check.ok ? [] : check.issues);
      return;
    }
    debounceRef.current = setTimeout(() => {
      compileAndApply(next, { coalesce: true });
    }, 260);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      if (debounceRef.current) clearTimeout(debounceRef.current);
      compileAndApply(code, { notifyOnSuccess: true });
      return;
    }
    if (event.key === 'Tab') {
      event.preventDefault();
      const el = event.currentTarget;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const updated = `${code.slice(0, start)}  ${code.slice(end)}`;
      onCodeChange(updated);
      requestAnimationFrame(() => {
        el.selectionStart = start + 2;
        el.selectionEnd = start + 2;
      });
    }
  };

  const loadTemplate = (template: VideoTemplate) => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    store.applyVideoSpec(template.spec, {
      label: `Load template: ${template.name}`,
      resetPlayhead: true
    });
    onDraftChange(undefined);
    setIssues([]);
    setTemplatesOpen(false);
    void persist();
      store.notify({
        kind: 'success',
        title: translate('notice.templateLoaded', { name: template.name }),
        detail: translate('notice.templateAnimated', { n: template.spec.scenes.length })
      });
  };

  const refreshCustomTemplates = () => setCustomTemplates(listCustomTemplates());

  const openSaveTemplate = () => {
    setSaveName(project.meta.title || 'My Template');
    setSaveBadge('');
    setSaveBlurb('');
    setSaveOpen(true);
  };

  const submitSaveTemplate = () => {
    const result = saveCustomTemplate({
      name: saveName,
      badge: saveBadge,
      blurb: saveBlurb,
      // Save the current applied spec, not an unapplied draft.
      spec: projectToVideoSpec(useEditor.getState().project)
    });
    if (result.ok && result.template) {
      refreshCustomTemplates();
      setSaveOpen(false);
      store.notify({
        kind: 'success',
        title: translate('notice.customTemplateSaved', { name: result.template.name }),
        detail: translate('notice.customTemplateSavedDetail')
      });
    } else {
      store.notify({
        kind: 'error',
        title: translate('notice.customTemplateSaveFailed'),
        detail: result.error ?? translate('notice.customTemplateSaveFailed')
      });
    }
  };

  const removeCustomTemplate = (template: StoredCustomTemplate) => {
    deleteCustomTemplate(template.id);
    refreshCustomTemplates();
    store.notify({
      kind: 'info',
      title: translate('notice.customTemplateDeleted', { name: template.name }),
      detail: translate('notice.customTemplateDeletedDetail')
    });
  };

  const appendSnippet = (index: number) => {
    const snippet = SCENE_SNIPPETS[index];
    if (!snippet) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const currentSpec = projectToVideoSpec(useEditor.getState().project);
    const created = snippet.create();
    currentSpec.scenes.push(created);
    store.applyVideoSpec(currentSpec, { label: `Add ${snippet.layout} scene` });
    const updated = useEditor.getState().project;
    const addedLine = updated.lyrics.lines[updated.lyrics.lines.length - 1];
    if (addedLine) {
      const introUs = updated.design.intro.enabled ? updated.design.intro.durationUs : 0;
      store.setSelection([addedLine.id]);
      seekTo(introUs + addedLine.start + Math.min(usFromMs(600), Math.round((addedLine.end - addedLine.start) * 0.4)));
    }
    onDraftChange(undefined);
    setIssues([]);
  };

  const formatCode = () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const parsed = parseVideoSpecJson(code);
    if (!parsed.spec) {
      setIssues(parsed.issues);
      return;
    }
    const formatted = `${JSON.stringify(parsed.spec, null, 2)}\n`;
    compileAndApply(formatted, { coalesce: true });
  };

  const syncSpeechFromSpec = () => {
    const voicePrefs = readProjectVoicePrefs(project);
    const voiceId = bundledVoice(voicePrefs?.voiceId);
    const voiceIdB = bundledVoice(voicePrefs?.voiceIdB, DEFAULT_VOICE_B);
    void generateVoiceover(voiceId, {
      mode: 'sequential',
      pauseMs: voicePrefs?.pauseMs ?? 300,
      voiceIdB
    });
  };

  const runDirector = () => {
    try {
      const { spec, analysis } = directSpec(project);
      store.applyVideoSpec(spec, { label: 'AI director (local rules)' });
      store.notify({
        kind: 'success',
        title: translate('notice.directedWithLocalRules'),
        detail: analysis.reasons.join(' · ')
      });
      if (debounceRef.current) clearTimeout(debounceRef.current);
      onDraftChange(undefined);
      setIssues([]);
    } catch (error) {
      store.notify({
        kind: 'error',
        title: translate('notice.directorFailed'),
        detail: error instanceof Error ? error.message : String(error)
      });
    }
  };

  const copyAiPrompt = async () => {
    const prompt = buildAiSpecPrompt();
    try {
      await navigator.clipboard.writeText(prompt);
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 2200);
      store.notify({
        kind: 'success',
        title: translate('notice.aiSpecPromptCopied'),
        detail: translate('notice.pasteIntoAnyAiCodingAssistantWithYourScriptThe')
      });
    } catch {
      store.notify({
        kind: 'warning',
        title: translate('notice.clipboardBlocked'),
        detail: translate('notice.useExportSpecToInspectTheJsonFormatDirectly')
      });
    }
  };

  const onSpecFile = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    const text = await file.text();
    if (importVideoSpecText(text, `Import ${file.name}`)) {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      onDraftChange(undefined);
      setIssues([]);
    }
  };

  const voiceBusy = isGenerationBusy(voiceoverJob.state);
  const anyGenBusy = voiceBusy || isGenerationBusy(transcriptionState);
  const sceneCount = project.lyrics.lines.length;
  const durationLabel = formatClock(projectTimelineDurationUs(project));
  const statusKind = issues.length > 0 ? 'error' : pendingDraft ? 'warn' : 'ok';

  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        className="sr-only"
        onChange={(e) => {
          void onSpecFile(e.target.files);
          e.currentTarget.value = '';
        }}
      />

      <div className="ed-panel-section">
        <div className="ed-row">
          <span className="ed-panel-label">Video as Code</span>
          <span className="ed-code-status mono" data-status={statusKind} role="status">
            {issues.length > 0
              ? `${issues.length} issue${issues.length === 1 ? '' : 's'}`
              : statusKind === 'warn'
                ? 'Unapplied'
                : `${sceneCount} scene${sceneCount === 1 ? '' : 's'} · ${durationLabel}`}
          </span>
        </div>
        <p className="ed-hint">
          Define scenes, layouts, charts, code cards, transitions and voices in declarative JSON. Renders locally to MP4 — no cloud or watermarks.
        </p>
        <div className="ed-row" style={{ flexWrap: 'wrap', gap: 6 }}>
          <button
            className="btn btn-sm btn-ghost"
            aria-expanded={templatesOpen}
            onClick={() => setTemplatesOpen((v) => !v)}
          >
            {templatesOpen ? 'Hide templates' : 'Starter templates'}
          </button>
          <button className="btn btn-sm btn-ghost" onClick={() => void copyAiPrompt()}>
            {copiedPrompt ? 'Copied prompt' : 'Copy AI prompt'}
          </button>
          <button
            className="btn btn-sm btn-ghost"
            title={translate('code.restyleTitle')}
            onClick={runDirector}
          >
            ✨ Auto-direct
          </button>
        </div>
      </div>

      {templatesOpen ? (
        <div className="ed-panel-section">
          <div className="ed-row" style={{ justifyContent: 'space-between' }}>
            <span className="ed-panel-label">Starter templates</span>
            <button type="button" className="btn btn-sm btn-ghost" onClick={openSaveTemplate}>
              {translate('code.saveAsTemplate')}
            </button>
          </div>
          <div className="ed-template-list">
            {VIDEO_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                className="ed-template-card"
                onClick={() => loadTemplate(tpl)}
              >
                <div className="ed-row">
                  <strong>{tpl.name}</strong>
                  <span className="ed-template-badge mono">{tpl.badge}</span>
                </div>
                <span className="ed-hint">{tpl.blurb}</span>
              </button>
            ))}
          </div>

          {customTemplates.length > 0 ? (
            <>
              <span className="ed-panel-label" style={{ marginTop: 'var(--sp-4)' }}>{translate('code.myTemplates')}</span>
              <div className="ed-template-list">
                {customTemplates.map((tpl) => (
                  <div className="ed-template-card" key={tpl.id} style={{ display: 'grid', gap: 4 }}>
                    <button
                      type="button"
                      className="ed-template-card-load"
                      onClick={() => loadTemplate(tpl)}
                      style={{ textAlign: 'start', background: 'transparent', border: 'none', padding: 0, cursor: 'pointer', color: 'inherit' }}
                    >
                      <div className="ed-row">
                        <strong>{tpl.name}</strong>
                        <span className="ed-template-badge mono">{tpl.badge}</span>
                      </div>
                      <span className="ed-hint">{tpl.blurb}</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost ed-template-delete"
                      onClick={() => removeCustomTemplate(tpl)}
                    >
                      {translate('code.deleteTemplate')}
                    </button>
                  </div>
                ))}
              </div>
            </>
          ) : null}
        </div>
      ) : null}

      {saveOpen ? (
        <div className="ed-modal-backdrop" onClick={() => setSaveOpen(false)}>
          <div className="ed-modal" role="dialog" aria-modal="true" aria-label={translate('code.saveAsTemplateAria')} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
            <h2>{translate('code.saveAsTemplateTitle')}</h2>
            <p className="ed-hint">{translate('code.saveAsTemplateHint')}</p>
            <label className="ed-field-label">{translate('code.templateName')}</label>
            <input
              className="ed-input"
              value={saveName}
              onChange={(e) => setSaveName(e.target.value)}
              autoFocus
            />
            <label className="ed-field-label" style={{ marginTop: 'var(--sp-3)' }}>{translate('code.templateBadge')}</label>
            <input
              className="ed-input"
              value={saveBadge}
              onChange={(e) => setSaveBadge(e.target.value)}
              placeholder={translate('code.templateBadgePlaceholder')}
            />
            <label className="ed-field-label" style={{ marginTop: 'var(--sp-3)' }}>{translate('code.templateBlurb')}</label>
            <textarea
              className="ed-input"
              value={saveBlurb}
              onChange={(e) => setSaveBlurb(e.target.value)}
              rows={2}
              placeholder={translate('code.templateBlurbPlaceholder')}
            />
            <div className="ed-help-actions" style={{ marginTop: 'var(--sp-4)' }}>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setSaveOpen(false)}>{translate('common.cancel')}</button>
              <button type="button" className="btn btn-sm btn-primary" onClick={submitSaveTemplate}>{translate('code.saveTemplate')}</button>
            </div>
          </div>
        </div>
      ) : null}

      <div className="ed-panel-section">
        <span className="ed-panel-label">Insert scene block</span>
        <div className="ed-snippet-bar">
          {SCENE_SNIPPETS.map((snippet, idx) => (
            <button
              key={snippet.layout}
              type="button"
              className="btn btn-sm btn-ghost ed-snippet-btn"
              onClick={() => appendSnippet(idx)}
            >
              {snippet.label}
            </button>
          ))}
        </div>
      </div>

      <div className="ed-panel-section">
        <div className="ed-row">
          <label className="ed-panel-label" htmlFor="ed-spec-editor">
            vidlyrics.spec.json
          </label>
          <label className="ed-check-inline">
            <input
              type="checkbox"
              checked={liveSync}
              onChange={(e) => {
                const enabled = e.target.checked;
                if (debounceRef.current) clearTimeout(debounceRef.current);
                onLiveSyncChange(enabled);
                if (enabled && pendingDraft) compileAndApply(code, { coalesce: true });
              }}
            />
            <span>Live</span>
          </label>
        </div>

        <textarea
          id="ed-spec-editor"
          className="ed-code-editor mono"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          value={code}
          onChange={(e) => onCodeChange(e.target.value)}
          onKeyDown={onKeyDown}
          aria-label={translate('code.specAria')}
          aria-invalid={issues.length > 0}
        />

        {issues.length > 0 ? (
          <div className="ed-code-issues" role="alert">
            {issues.slice(0, 4).map((issue, idx) => (
              <div key={`${issue.path}-${idx}`} className="ed-code-issue">
                <span className="mono">
                  {issue.path}
                  {issue.line ? `:${issue.line}` : ''}
                </span>{' '}
                {issue.message}
              </div>
            ))}
          </div>
        ) : null}

        <div className="ed-row" style={{ flexWrap: 'wrap', gap: 6 }}>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => compileAndApply(code, { notifyOnSuccess: true })}
            title={translate('code.compileTitle')}
          >
            Apply spec
          </button>
          {pendingDraft ? <button type="button" className="btn btn-sm btn-ghost" onClick={() => {
            if (debounceRef.current) clearTimeout(debounceRef.current);
            onDraftChange(undefined);
            setIssues([]);
          }}>{translate('code.discardDraft')}</button> : null}
          <button type="button" className="btn btn-sm btn-ghost" onClick={formatCode}>
            Format
          </button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => fileInputRef.current?.click()}>
            Import
          </button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={exportVideoSpecFile} disabled={sceneCount === 0}>
            Export .json
          </button>
        </div>
      </div>

      <div className="ed-panel-section ed-generation-section">
        <span className="ed-panel-label">Local TTS audio sync</span>
        <p className="ed-hint">
          Synthesizes each scene with the bundled Piper voice in <code className="mono">voice.voiceId</code> (plus <code className="mono">voiceIdB</code> for speaker B) and sets exact audio-matched scene durations.
        </p>
        <div className="ed-banner-actions">
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={sceneCount === 0 || anyGenBusy || pendingDraft}
            onClick={syncSpeechFromSpec}
          >
            {voiceBusy ? 'Synthesizing…' : 'Auto-time with local TTS'}
          </button>
          {voiceBusy ? (
            <button type="button" className="btn btn-sm btn-ghost" onClick={cancelVoiceoverGeneration}>
              Cancel
            </button>
          ) : null}
        </div>
        {pendingDraft ? <p className="ed-hint">Apply the draft before generating speech from it. Preview and export use the last applied scenes.</p> : null}
        {voiceBusy ? (
          <div className="ed-job-status" role="status" aria-live="polite">
            <div className="ed-row">
              <span>{voiceoverJob.message || 'Preparing speech…'}</span>
              <span>{Math.round(voiceoverJob.progress * 100)}%</span>
            </div>
            <div className="ed-progress">
              <i style={{ width: `${Math.max(0, Math.min(100, voiceoverJob.progress * 100))}%` }} />
            </div>
          </div>
        ) : null}
        {voiceoverJob.error ? (
          <p className="ed-generation-error" role="alert">
            {voiceoverJob.error}
          </p>
        ) : null}
      </div>
    </>
  );
}
