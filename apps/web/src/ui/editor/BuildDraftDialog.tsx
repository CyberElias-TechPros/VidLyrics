import { useEffect, useRef, useState, type FormEvent } from 'react';
import { presetStorageKey, readPresets } from '../../core/design/savedPresets';
import { treatments, type Treatment } from '../../core/director/plan';
import { MAX_DRAFT_TEXT, type DraftSource } from '../../core/project/draft';
import { VIDEO_TEMPLATES } from '../../core/spec/templates';
import type { Project } from '../../core/types';
import { AUDIO_EXTENSIONS, IMAGE_EXTENSIONS, LYRIC_EXTENSIONS } from '../../core/validation/files';
import type { DraftProgress, DraftRequest } from '../../media/draft';
import { buildProductionDraft } from '../../media/session';
import { useDialogFocus } from './dialogFocus';
import { translate, type MessageKey } from '../../core/i18n/i18n';
import { useT } from '../useT';

const SOURCES = [
  ['song', 'draft.source.song', 'draft.source.songDesc'],
  ['script', 'draft.source.script', 'draft.source.scriptDesc'],
  ['code', 'draft.source.code', 'draft.source.codeDesc'],
  ['current', 'draft.source.current', 'draft.source.currentDesc']
] as const satisfies readonly (readonly [string, MessageKey, MessageKey])[];

const STEPS: Record<DraftProgress['stage'], MessageKey> = {
  input: 'draft.step.source', timing: 'draft.step.timing', narration: 'draft.step.narration', layers: 'draft.step.layers', save: 'draft.step.save'
};

const AUDIO_ACCEPT = `audio/*,video/*,${AUDIO_EXTENSIONS.map(extension => `.${extension}`).join(',')}`;

function FileField({ label, file, accept, onChange }: {
  label: string; file: File | undefined; accept: string; onChange: (file: File | undefined) => void;
}) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  return <div className="ed-draft-file">
    <label className="ed-field">{label}
      <input ref={input} className="ed-input" type="file" accept={accept} onChange={event => onChange(event.target.files?.[0])} />
    </label>
    {file && <button type="button" className="btn btn-sm btn-ghost" aria-label={t('draft.clearAria', { label: label.toLowerCase() })} onClick={() => {
      if (input.current) input.current.value = '';
      onChange(undefined);
    }}>{t('draft.clear')}</button>}
    {/* Controlled file state survives switching between starting points. */}
    {file && <span className="ed-draft-file-name ed-hint" title={file.name}>{file.name}</span>}
  </div>;
}

export function BuildDraftDialog({ project, audioMissing, initialSource, textDraft, codeDraft, onDismiss, onBuilt }: {
  project: Project;
  audioMissing: boolean;
  initialSource: DraftSource['kind'];
  textDraft: string;
  codeDraft: string;
  onDismiss: () => void;
  onBuilt: (source: DraftSource) => void;
}) {
  const t = useT();
  const [source, setSource] = useState(initialSource);
  const [script, setScript] = useState(textDraft);
  const [code, setCode] = useState(codeDraft);
  const [lyrics, setLyrics] = useState(textDraft);
  const [lyricsFile, setLyricsFile] = useState<File>();
  const [songFile, setSongFile] = useState<File>();
  const [musicFile, setMusicFile] = useState<File>();
  const [artworkFile, setArtworkFile] = useState<File>();
  const [transcribe, setTranscribe] = useState(false);
  const [narrate, setNarrate] = useState(false);
  const [replace, setReplace] = useState(false);
  const [direction, setDirection] = useState<Treatment | ''>('');
  const [style, setStyle] = useState('');
  const [{ presets, libraryError }] = useState(() => {
    try { return { presets: readPresets(localStorage.getItem(presetStorageKey)), libraryError: false }; }
    catch { return { presets: [], libraryError: true }; }
  });
  const [progress, setProgress] = useState<DraftProgress | null>(null);
  const [error, setError] = useState('');
  const [cancelled, setCancelled] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const working = progress !== null;
  const close = () => { if (controller.current) controller.current.abort(); else onDismiss(); };
  const dialog = useDialogFocus(true, close);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => { if (working) cancelButton.current?.focus(); }, [working]);

  const hasCut = project.lyrics.lines.length > 0;
  const needsReplace = hasCut && source !== 'current';
  const hasTrack = !!project.audio && !audioMissing;
  const ready = source === 'song' ? (hasTrack || !!songFile) && (!!lyricsFile || !!lyrics.trim() || transcribe)
    : source === 'script' ? Boolean(script.trim())
      : source === 'code' ? Boolean(code.trim())
        : hasCut && Boolean(style || direction || musicFile || artworkFile);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || (needsReplace && !replace) || controller.current) return;
    const selected: DraftSource = source === 'song' ? { kind: source, text: lyrics, fileName: lyricsFile?.name, transcribe }
      : source === 'script' ? { kind: source, text: script, narrate }
        : source === 'code' ? { kind: source, text: code, narrate }
          : { kind: 'current' };
    const request: DraftRequest = {
      source: selected, songFile: source === 'song' ? songFile : undefined, lyricsFile: source === 'song' ? lyricsFile : undefined,
      musicFile, artworkFile, direction: direction || undefined, style: presets.find(item => item.name === style)
    };
    const active = new AbortController();
    controller.current = active;
    setError('');
    setCancelled(false);
    setProgress({ stage: 'input', message: 'Preparing the selected source…' });
    try {
      await buildProductionDraft(request, { signal: active.signal, report: setProgress });
      if (!active.signal.aborted) onBuilt(selected);
    } catch (failure) {
      if (active.signal.aborted || (failure instanceof DOMException && failure.name === 'AbortError')) setCancelled(true);
      else setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      controller.current = null;
      setProgress(null);
    }
  }

  return <div className="ed-modal-backdrop ed-draft-backdrop">
    <div ref={dialog} className="ed-modal ed-draft-modal" role="dialog" aria-modal="true" aria-labelledby="ed-draft-title" tabIndex={-1}>
      <header className="ed-draft-header">
        <div>
          <span className="ed-draft-kicker mono">{t('draft.kicker')}</span>
          <h2 id="ed-draft-title">{t('draft.title')}</h2>
          <p className="ed-hint">{t('draft.intro')}</p>
        </div>
        <button className="ed-icon-btn" aria-label={t('draft.closeAria')} type="button" onClick={close} disabled={working}>✕</button>
      </header>
      <form onSubmit={event => void submit(event)} className="ed-draft-form">
        <fieldset disabled={working} className="ed-draft-source">
          <legend>{t('draft.startingPoint')}</legend>
          <div className="ed-draft-choices">
            {SOURCES.filter(([kind]) => kind !== 'current' || hasCut).map(([kind, labelKey, descriptionKey]) => (
              <label key={kind} className="ed-draft-choice">
                <input type="radio" name="draft-source" checked={source === kind} onChange={() => { setSource(kind); setReplace(false); setError(''); }} />
                <span><strong>{t(labelKey)}</strong><small>{t(descriptionKey)}</small></span>
              </label>
            ))}
          </div>
          {source === 'song' && <>
            <FileField key="original-song" label={t('draft.originalSong')} accept={AUDIO_ACCEPT} file={songFile} onChange={setSongFile} />
            <p className="ed-hint">{hasTrack ? t('draft.leaveBlank', { file: project.audio?.fileName ?? '' }) : t('draft.chooseTrack')}</p>
            <FileField label={t('draft.lyricFile')} file={lyricsFile} onChange={setLyricsFile} accept={LYRIC_EXTENSIONS.map(extension => `.${extension}`).join(',')} />
            {!lyricsFile && <label className="ed-field">{t('draft.lyricsText')}
              <textarea className="ed-textarea" value={lyrics} onChange={event => setLyrics(event.target.value)} maxLength={MAX_DRAFT_TEXT} placeholder={t('draft.lyricsPlaceholder')} />
            </label>}
            <label className="ed-check-row"><input type="checkbox" checked={transcribe} onChange={event => setTranscribe(event.target.checked)} />{t('draft.useTranscription')}</label>
            <p className="ed-hint">{t(lyricsFile || lyrics.trim() ? 'draft.whisperMatch' : 'draft.whisperFresh')} {t('draft.requiresModels')}</p>
          </>}
          {source === 'script' && <label className="ed-field">{t('draft.scriptText')}
            <textarea className="ed-textarea" maxLength={MAX_DRAFT_TEXT} value={script} onChange={event => setScript(event.target.value)} placeholder={t('draft.scriptPlaceholder')} />
          </label>}
          {source === 'code' && <>
            <label className="ed-field">{t('draft.loadTemplate')}
              <select className="ed-select" value="" onChange={event => {
                const template = VIDEO_TEMPLATES.find(item => item.id === event.target.value);
                if (template) setCode(JSON.stringify(template.spec, null, 2));
              }}>
                <option value="">{t('draft.chooseTemplate')}</option>
                {VIDEO_TEMPLATES.map(template => <option key={template.id} value={template.id}>{template.name}</option>)}
              </select>
            </label>
            <label className="ed-field">{t('draft.specJson')}
              <textarea className="ed-textarea" maxLength={MAX_DRAFT_TEXT} value={code} onChange={event => setCode(event.target.value)} spellCheck={false} placeholder='{"scenes": [{"text": "My scene", "duration": 3}]}' />
            </label>
          </>}
          {(source === 'script' || source === 'code') && <>
            <label className="ed-check-row"><input type="checkbox" checked={narrate} onChange={event => setNarrate(event.target.checked)} />{t('draft.narrateLocal')}</label>
            <p className="ed-hint">{t(source === 'script' ? 'draft.piperScript' : 'draft.piperCode')} {t('draft.modelsLeaveOff')}</p>
          </>}
          {(source === 'script' || source === 'code') && project.audio && <p className="ed-hint">{t('draft.trackStays')}</p>}
          {source === 'current' && <p className="ed-hint">{t('draft.keepCut')}</p>}
        </fieldset>
        <fieldset disabled={working} className="ed-draft-layers">
          <legend>{t('draft.optionalLayers')}</legend>
          <p className="ed-hint">{t('draft.layersHint')}</p>
          <div className="ed-draft-grid">
            <FileField label={t('draft.bgMusic')} file={musicFile} accept={AUDIO_ACCEPT} onChange={setMusicFile} />
            <FileField label={t('draft.bgArt')} file={artworkFile} accept={`image/*,${IMAGE_EXTENSIONS.map(extension => `.${extension}`).join(',')}`} onChange={setArtworkFile} />
            <label className="ed-field">{t('draft.sceneDirection')}
              <select className="ed-select" value={direction} onChange={event => setDirection(event.target.value as Treatment | '')}>
                <option value="">{t('draft.keepVisuals')}</option>
                {Object.entries(treatments).map(([id, treatment]) => <option key={id} value={id}>{treatment.name}</option>)}
              </select>
            </label>
            <label className="ed-field">{t('draft.savedStyle')}
              <select className="ed-select" value={style} onChange={event => setStyle(event.target.value)} disabled={!presets.length}>
                <option value="">{t(presets.length ? 'draft.keepStyle' : 'draft.noStyles')}</option>
                {presets.map(item => <option key={item.name} value={item.name}>{item.name}</option>)}
              </select>
            </label>
          </div>
          {libraryError && <p className="ed-hint">{t('draft.libraryError')}</p>}
        </fieldset>
        {needsReplace && <label className="ed-check-row ed-draft-confirm">
          <input type="checkbox" checked={replace} disabled={working} onChange={event => setReplace(event.target.checked)} />
          <span>{t('draft.replaceWarn')}</span>
        </label>}
        <footer className="ed-draft-footer">
          {progress && <div className="ed-draft-progress" role="status">
            <strong>{t(STEPS[progress.stage])}</strong><span>{progress.message}</span>
            {progress.fraction !== undefined && <progress aria-label={t('draft.progressAria', { stage: t(STEPS[progress.stage]) })} value={progress.fraction} max={1} />}
          </div>}
          {error && <p className="ed-generation-error" role="alert"><strong>{t('draft.notApplied')}</strong> {error}</p>}
          {cancelled && <p className="ed-hint" role="status">{t('draft.cancelled')}</p>}
          <div className="ed-draft-actions">
            {working ? <button ref={cancelButton} className="btn btn-ghost" type="button" onClick={close}>{t('draft.cancel')}</button>
              : <button className="btn btn-ghost" type="button" onClick={onDismiss}>{t('common.close')}</button>}
            <button className="btn btn-primary" type="submit" disabled={!ready || (needsReplace && !replace) || working}>{t(working ? 'draft.building' : 'draft.build')}</button>
          </div>
        </footer>
      </form>
    </div>
  </div>;
}
