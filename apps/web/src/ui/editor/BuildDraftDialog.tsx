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

const SOURCES = [
  ['song', 'Song', 'Lyrics on a track'],
  ['script', 'Script', 'Prose to scenes'],
  ['code', 'Code / template', 'Defined scenes'],
  ['current', 'Current cut', 'Keep your edits']
] as const;

const STEPS: Record<DraftProgress['stage'], string> = {
  input: 'Source', timing: 'Timing', narration: 'Narration', layers: 'Layers', save: 'Save'
};

const AUDIO_ACCEPT = `audio/*,video/*,${AUDIO_EXTENSIONS.map(extension => `.${extension}`).join(',')}`;

function FileField({ label, file, accept, onChange }: {
  label: string; file: File | undefined; accept: string; onChange: (file: File | undefined) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return <div className="ed-draft-file">
    <label className="ed-field">{label}
      <input ref={input} className="ed-input" type="file" accept={accept} onChange={event => onChange(event.target.files?.[0])} />
    </label>
    {file && <button type="button" className="btn btn-sm btn-ghost" aria-label={`Clear ${label.toLowerCase()}`} onClick={() => {
      if (input.current) input.current.value = '';
      onChange(undefined);
    }}>Clear</button>}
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
          <span className="ed-draft-kicker mono">CREATE / LOCAL BUILD</span>
          <h2 id="ed-draft-title">Build draft</h2>
          <p className="ed-hint">Pick what sets the timing, add any layers, and get one editable cut. Review and export happen separately.</p>
        </div>
        <button className="ed-icon-btn" aria-label="Close draft builder" type="button" onClick={close} disabled={working}>✕</button>
      </header>
      <form onSubmit={event => void submit(event)} className="ed-draft-form">
        <fieldset disabled={working} className="ed-draft-source">
          <legend>Starting point</legend>
          <div className="ed-draft-choices">
            {SOURCES.filter(([kind]) => kind !== 'current' || hasCut).map(([kind, label, description]) => (
              <label key={kind} className="ed-draft-choice">
                <input type="radio" name="draft-source" checked={source === kind} onChange={() => { setSource(kind); setReplace(false); setError(''); }} />
                <span><strong>{label}</strong><small>{description}</small></span>
              </label>
            ))}
          </div>
          {source === 'song' && <>
            <FileField key="original-song" label="Original song" accept={AUDIO_ACCEPT} file={songFile} onChange={setSongFile} />
            <p className="ed-hint">{hasTrack ? `Leave blank to use “${project.audio?.fileName}”. A different file replaces the original track.` : 'Choose a track for playback, timing and energy analysis.'}</p>
            <FileField label="Lyric file (optional)" file={lyricsFile} onChange={setLyricsFile} accept={LYRIC_EXTENSIONS.map(extension => `.${extension}`).join(',')} />
            {!lyricsFile && <label className="ed-field">Lyrics text
              <textarea className="ed-textarea" value={lyrics} onChange={event => setLyrics(event.target.value)} maxLength={MAX_DRAFT_TEXT} placeholder="Paste lyrics, or leave blank for local transcription" />
            </label>}
            <label className="ed-check-row"><input type="checkbox" checked={transcribe} onChange={event => setTranscribe(event.target.checked)} />Use local transcription</label>
            <p className="ed-hint">{lyricsFile || lyrics.trim() ? 'With lyrics, Whisper tries to match unconfirmed lines without rewriting your words.' : 'Without lyrics, Whisper generates a timed starting point. Review the words and timings.'} Requires the bundled speech models.</p>
          </>}
          {source === 'script' && <label className="ed-field">Script text
            <textarea className="ed-textarea" maxLength={MAX_DRAFT_TEXT} value={script} onChange={event => setScript(event.target.value)} placeholder="Paste your script. Sentences become editable scenes." />
          </label>}
          {source === 'code' && <>
            <label className="ed-field">Load a template
              <select className="ed-select" value="" onChange={event => {
                const template = VIDEO_TEMPLATES.find(item => item.id === event.target.value);
                if (template) setCode(JSON.stringify(template.spec, null, 2));
              }}>
                <option value="">Choose a template or paste JSON</option>
                {VIDEO_TEMPLATES.map(template => <option key={template.id} value={template.id}>{template.name}</option>)}
              </select>
            </label>
            <label className="ed-field">Video spec JSON
              <textarea className="ed-textarea" maxLength={MAX_DRAFT_TEXT} value={code} onChange={event => setCode(event.target.value)} spellCheck={false} placeholder='{"scenes": [{"text": "My scene", "duration": 3}]}' />
            </label>
          </>}
          {(source === 'script' || source === 'code') && <>
            <label className="ed-check-row"><input type="checkbox" checked={narrate} onChange={event => setNarrate(event.target.checked)} />Generate narration locally</label>
            <p className="ed-hint">{source === 'script' ? 'Piper measures scene timing from speech.' : 'Piper speaks at your cue starts without retiming the scenes.'} Requires the bundled speech models. Leave off for no new narration.</p>
          </>}
          {(source === 'script' || source === 'code') && project.audio && <p className="ed-hint">The existing original track stays linked. To start without it, create a new project.</p>}
          {source === 'current' && <p className="ed-hint">Keep your words, cue times, original audio and narration. Choose at least one layer below.</p>}
        </fieldset>
        <fieldset disabled={working} className="ed-draft-layers">
          <legend>Optional layers</legend>
          <p className="ed-hint">Music is fitted to the cut on its own track. Artwork is the project background; scene overrides still take priority.</p>
          <div className="ed-draft-grid">
            <FileField label="Background music" file={musicFile} accept={AUDIO_ACCEPT} onChange={setMusicFile} />
            <FileField label="Background artwork" file={artworkFile} accept={`image/*,${IMAGE_EXTENSIONS.map(extension => `.${extension}`).join(',')}`} onChange={setArtworkFile} />
            <label className="ed-field">Scene direction
              <select className="ed-select" value={direction} onChange={event => setDirection(event.target.value as Treatment | '')}>
                <option value="">Keep source visuals</option>
                {Object.entries(treatments).map(([id, treatment]) => <option key={id} value={id}>{treatment.name}</option>)}
              </select>
            </label>
            <label className="ed-field">Saved style
              <select className="ed-select" value={style} onChange={event => setStyle(event.target.value)} disabled={!presets.length}>
                <option value="">{presets.length ? 'Keep source style' : 'No saved styles yet'}</option>
                {presets.map(item => <option key={item.name} value={item.name}>{item.name}</option>)}
              </select>
            </label>
          </div>
          {libraryError && <p className="ed-hint">The saved style library could not be read. Your presets were not changed.</p>}
        </fieldset>
        {needsReplace && <label className="ed-check-row ed-draft-confirm">
          <input type="checkbox" checked={replace} disabled={working} onChange={event => setReplace(event.target.checked)} />
          <span>Replace the current scenes and generated narration with this source. You can undo the whole build.</span>
        </label>}
        <footer className="ed-draft-footer">
          {progress && <div className="ed-draft-progress" role="status">
            <strong>{STEPS[progress.stage]}</strong><span>{progress.message}</span>
            {progress.fraction !== undefined && <progress aria-label={`${STEPS[progress.stage]} progress`} value={progress.fraction} max={1} />}
          </div>}
          {error && <p className="ed-generation-error" role="alert"><strong>Draft not applied.</strong> {error}</p>}
          {cancelled && <p className="ed-hint" role="status">Build cancelled. Your cut is unchanged.</p>}
          <div className="ed-draft-actions">
            {working ? <button ref={cancelButton} className="btn btn-ghost" type="button" onClick={close}>Cancel build</button>
              : <button className="btn btn-ghost" type="button" onClick={onDismiss}>Close</button>}
            <button className="btn btn-primary" type="submit" disabled={!ready || (needsReplace && !replace) || working}>{working ? 'Building…' : 'Build draft'}</button>
          </div>
        </footer>
      </form>
    </div>
  </div>;
}
