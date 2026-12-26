import { useRef, useState } from 'react';
import { applyPreset, exportShareFile, mergePresetImport, parseShareFile, presetStorageKey, readPresets, savePreset, type StylePreset } from '../../core/design/savedPresets';
import { remixProject } from '../../core/project/remix';
import { useEditor } from '../../state/store';
import { translate } from '../../core/i18n/i18n';

export function StyleLibrary() {
  const design = useEditor(s => s.project.design), commit = useEditor(s => s.commit);
  const [name, setName] = useState(''), [selected, select] = useState('');
  const [error, setError] = useState('');
  const [items, setItems] = useState<StylePreset[]>([]);
  const [remixNonce, setRemixNonce] = useState(1);
  const importRef = useRef<HTMLInputElement | null>(null);
  function refresh() {
    try { setItems(readPresets(localStorage.getItem(presetStorageKey))); setError(''); }
    catch { setError(translate('styles.readError')); }
  }
  function change(edit: (list: StylePreset[]) => StylePreset[]) {
    try {
      const next = edit(readPresets(localStorage.getItem(presetStorageKey)));
      localStorage.setItem(presetStorageKey, JSON.stringify({ version: 1, presets: next }));
      setItems(next); setError(''); return true;
    } catch(e) { setError(e instanceof Error ? e.message : 'Could not save the style library.'); return false; }
  }
  const active = items.find(p => p.name === selected);
  return <details className="ed-panel-section" onToggle={e => { if (e.currentTarget.open) refresh(); }}>
    <summary>My style presets</summary>
    <p className="ed-hint">Reuse typography, karaoke, motion and accent across projects on this device. Artwork, scene overrides and canvas size stay unchanged.</p>
    <label className="ed-field">{translate('styles.styleName')}<input className="ed-input" maxLength={60} value={name} onChange={e=>setName(e.target.value)} /></label>
    <button className="btn btn-sm btn-ghost" disabled={!name.trim()} onClick={()=>{ if(change(list=>savePreset(list,name,design))) { select(name.trim()); setName(''); } }}>Save current style</button>
    {items.length>0 && <><label className="ed-field">{translate('styles.savedStyle')}<select className="ed-select" value={active?.name ?? ''} onChange={e=>select(e.target.value)}><option value="">{translate('styles.chooseStyle')}</option>{items.map(p=><option key={p.name}>{p.name}</option>)}</select></label>
    {active && <><p className="ed-hint">{active.style.typography.fontStack} · {active.style.karaoke.mode} karaoke · {active.style.motion.enter} entry</p>
    <button className="btn btn-sm btn-primary" onClick={()=>commit(`Apply style: ${active.name}`,p=>({...p,design:applyPreset(p.design,active)}))}>Apply to project</button>
    <button className="btn btn-sm btn-ghost" onClick={()=>{ if(change(list=>list.filter(p=>p.name!==selected))) select(''); }}>Delete saved style</button>
    <button
      className="btn btn-sm btn-ghost"
      onClick={() => {
        try {
          const file = exportShareFile(readPresets(localStorage.getItem(presetStorageKey)), active.name);
          const url = URL.createObjectURL(new Blob([file], { type: 'application/json' }));
          const link = document.createElement('a');
          link.href = url;
          link.download = `vidlyrics-style-${active.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase() || 'preset'}.json`;
          link.click();
          URL.revokeObjectURL(url);
        } catch (e) { setError(e instanceof Error ? e.message : 'Could not export that style.'); }
      }}
    >{translate('styles.shareFile')}</button></>}</>}
    <button className="btn btn-sm btn-ghost" onClick={() => importRef.current?.click()}>Import preset file</button>
    <input
      ref={importRef}
      type="file"
      accept="application/json,.json"
      className="sr-only"
      aria-label={translate('styles.choosePresetAria')}
      onChange={async (event) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file) return;
        try {
          const incoming = parseShareFile(await file.text());
          if (!incoming.length) throw new Error('That file has no presets.');
          const { merged, renamed } = mergePresetImport(readPresets(localStorage.getItem(presetStorageKey)), incoming);
          if (!change(() => merged)) return;
          useEditor.getState().notify({
            kind: 'success',
            title: translate(incoming.length === 1 ? 'notice.stylesImportedOne' : 'notice.stylesImportedMany', { n: incoming.length }),
            detail: renamed ? translate('notice.renamedKept', { name: renamed }) : translate('notice.savedToDevice')
          });
        } catch (e) {
          setError(e instanceof Error ? e.message : 'That file is not a valid style export.');
        }
      }}
    />
    <hr />
    <p className="ed-hint">
      Remix re-seeds the palette, typography, motion intensity and effect parameters from a visible seed — the same
      seed always produces the same result, and Undo restores the previous style.
    </p>
    <div className="ed-row">
      <span className="ed-hint mono">Seed {remixNonce}</span>
      <button
        type="button"
        className="btn btn-sm btn-ghost"
        onClick={() => {
          const next = remixNonce + 1;
          setRemixNonce(next);
          commit(`Remix style (seed ${next})`, (p) => remixProject(p, next));
        }}
      >
        Remix
      </button>
    </div>
    {error && <p role="alert" className="ed-generation-error">{error}</p>}
  </details>;
}
