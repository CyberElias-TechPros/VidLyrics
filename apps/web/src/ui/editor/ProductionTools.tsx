import { lyricCompositionTime } from '../../core/project/clock';
import { useMemo, useState } from 'react';
import { useEditor } from '../../state/store';
import { applyShots, chosenCandidate, markCandidate, planShots, setPick, withMark, treatments, type Treatment } from '../../core/director/plan';
import { confirmWord, pendingWords } from '../../core/timing/review';
import { shiftLineRange, snapLineRange, stretchLineRange } from '../../core/timing/bulk';
import { seekTo } from '../../media/session';
import type { CandidateStatus, Line, Word } from '../../core/types';
import { translate } from '../../core/i18n/i18n';

export function SceneDirector() {
  const project = useEditor(s => s.project), env = useEditor(s => s.spectrum);
  const commit = useEditor(s => s.commit), notify = useEditor(s => s.notify);
  const setStoryboardMark = useEditor(s => s.setStoryboardMark);
  const [family, setFamily] = useState<Treatment>('sanctuary');
  const [still, setStill] = useState(false), [scope, setScope] = useState('');
  const shots = useMemo(
    () => planShots(project, env, family, still).map(s => withMark(s, project.ui.storyboard?.[s.id])),
    [project, env, family, still]
  );
  const selected = shots.find(s => s.id === scope);
  const shown = selected ? [selected] : shots;
  const cycle = (status: CandidateStatus): CandidateStatus =>
    status === 'draft' ? 'usable' : status === 'usable' ? 'rejected' : 'draft';
  const saveMark = (id: string, pick: number, status: CandidateStatus[]) => setStoryboardMark(id, { pick, status });
  if (!shots.length) return null;
  return <section className="ed-panel-section ed-generation-section" aria-label="Scene director">
    <strong>Scene director</strong><p className="ed-hint">Local, rule-based storyboard. Each scene plans three candidates: mark them draft, usable or rejected, choose the one to use, then apply without replacing words, timings, narration or artwork.</p>
    <label className="ed-field">{translate('tools.visualTreatment')}<select className="ed-select" value={family} onChange={e => setFamily(e.target.value as Treatment)}>{Object.entries(treatments).map(([key,t]) => <option key={key} value={key}>{t.name}</option>)}</select></label>
    <label className="ed-field">{translate('tools.applyTo')}<select className="ed-select" value={selected?.id ?? ''} onChange={e => setScope(e.target.value)}><option value="">{translate('tools.allScenes')}</option>{shots.map((s,i) => <option key={s.id} value={s.id}>{i+1}. {s.text.slice(0,60)}</option>)}</select></label>
    <label><input type="checkbox" checked={still} onChange={e => setStill(e.target.checked)} /> Still background and no scene transitions</label>
    <div className="ed-generated-lines">{shown.slice(0,8).map(s => {
      const chosen = chosenCandidate(s);
      const chosenIndex = s.candidates.indexOf(chosen);
      return <div key={s.id}>
        <b>{s.text.slice(0,60)}</b>
        <p className="ed-hint">{s.reason} · {s.visual.background?.kind} / {s.visual.enter} · cut uses #{chosenIndex + 1} ({chosen.status})</p>
        <div className="ed-generation-controls">{s.candidates.map((c, i) => <span key={i}>
          <button className="btn btn-sm btn-ghost" onClick={() => saveMark(s.id, s.pick, s.candidates.map((x, j) => j === i ? cycle(x.status) : x.status))}>{i + 1}. {c.status}</button>
          <button className="btn btn-sm btn-ghost" disabled={c.status === 'rejected' || s.pick === i} onClick={() => { const next = setPick(s, i); saveMark(s.id, next.pick, next.candidates.map(x => x.status)); }}>{s.pick === i ? 'In cut' : 'Use'}</button>
        </span>)}</div>
      </div>;
    })}{shown.length > 8 && <small>+ {shown.length - 8} more. Choose one scene above to inspect it.</small>}</div>
    <button className="btn btn-sm btn-primary" onClick={() => { commit('Apply scene direction', p => applyShots(p, shown)); notify({kind:'success', title:translate('notice.sceneDirectionApplied'), detail: translate('notice.renderScenes', { n: shown.length })}); }}>Apply scene direction</button>
  </section>;
}

function WordForm({ line, word }: { line: Line; word: Word }) {
  const [a,setA] = useState(String(word.start / 1e6)), [b,setB] = useState(String(word.end / 1e6));
  const [error,setError] = useState('');
  const commit = useEditor(s => s.commit);
  function save() {
    try {
      if (!a.trim() || !b.trim()) throw new Error('Enter both times in seconds.');
      const updated = confirmWord(line, word.id, Math.round(Number(a)*1e6), Math.round(Number(b)*1e6));
      commit('Confirm word timing', p => ({ ...p, lyrics: { ...p.lyrics, lines: p.lyrics.lines.map(l => l.id === line.id ? updated : l) } }));
    } catch (e) { setError((e as Error).message); }
  }
  return <><b>{word.text}</b><span className="ed-hint">{line.text}</span>
    <div className="ed-generation-controls">{[a,b].map((value,i) => <label key={i} className="ed-field">{i ? 'Word end' : 'Word start'} (s)<input className="ed-input" type="number" step="any" min="0" value={value} onChange={e => (i ? setB : setA)(e.target.value)} /></label>)}</div>
    {error && <span role="alert">{error}</span>}<button className="btn btn-sm btn-primary" onClick={save}>Confirm word timing</button></>;
}

/** Region operations over a From/To line range (product gap: bulk timing tools). */
function BulkTiming({ lines }: { lines: Line[] }) {
  const commit = useEditor(s => s.commit), notify = useEditor(s => s.notify);
  const [from, setFrom] = useState(0);
  const [to, setTo] = useState(0);
  const [shiftMs, setShiftMs] = useState('100');
  const [scalePct, setScalePct] = useState('110');
  const [snapOn, setSnapOn] = useState(false);
  const [bpm, setBpm] = useState('120');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const last = Math.max(0, lines.length - 1);
  const fromIdx = Math.min(from, last), toIdx = Math.min(to, last);
  const parse = (raw: string, label: string, min: number, max: number): number => {
    const value = Number(raw);
    if (!raw.trim() || !Number.isFinite(value) || value < min || value > max) {
      throw new Error(`${label} must be between ${min} and ${max}.`);
    }
    return value;
  };
  const run = (label: string, edit: () => ReturnType<typeof shiftLineRange>) => {
    try {
      const result = edit();
      if (result.changed) {
        commit(label, p => ({ ...p, lyrics: { ...p.lyrics, lines: result.lines } }));
        notify({ kind: 'success', title: label, detail: result.message });
      }
      setStatus(result.message);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStatus('');
    }
  };
  const optionLabel = (l: Line, i: number) => `${i + 1}. ${l.text.slice(0, 40) || '(empty line)'}`;
  return <div className="ed-bulk-timing" style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid rgba(148,163,184,0.2)' }}>
    <strong>Bulk timing</strong>
    <span className="ed-hint"> Shift, stretch or snap a range of lines in one undoable step. Locked lines are never changed — keep them outside the range.</span>
    <div className="ed-generation-controls">
      <label className="ed-field">{translate('tools.fromLine')}<select className="ed-select" value={String(fromIdx)} onChange={e => setFrom(Number(e.target.value))}>
        {lines.map((l, i) => <option key={l.id} value={String(i)}>{optionLabel(l, i)}</option>)}
      </select></label>
      <label className="ed-field">{translate('tools.toLine')}<select className="ed-select" value={String(toIdx)} onChange={e => setTo(Number(e.target.value))}>
        {lines.map((l, i) => <option key={l.id} value={String(i)}>{optionLabel(l, i)}</option>)}
      </select></label>
    </div>
    <div className="ed-generation-controls">
      <label className="ed-field">{translate('tools.shiftMs')}<input className="ed-input" type="number" step="50" min="-5000" max="5000" value={shiftMs} onChange={e => setShiftMs(e.target.value)} /></label>
      <button className="btn btn-sm btn-ghost" onClick={() => run('Shift word timings', () => {
        const delta = parse(shiftMs, 'Shift', -5000, 5000);
        return shiftLineRange(lines, fromIdx, toIdx, delta);
      })}>{translate('tools.shiftSelection')}</button>
      <label className="ed-field">{translate('tools.stretchPct')}<input className="ed-input" type="number" step="5" min="50" max="200" value={scalePct} onChange={e => setScalePct(e.target.value)} /></label>
      <button className="btn btn-sm btn-ghost" onClick={() => run('Stretch timing region', () => {
        const scale = parse(scalePct, 'Stretch', 50, 200) / 100;
        return stretchLineRange(lines, fromIdx, toIdx, scale);
      })}>{translate('tools.stretchSelection')}</button>
    </div>
    <div className="ed-generation-controls">
      <label><input type="checkbox" checked={snapOn} onChange={e => setSnapOn(e.target.checked)} /> Snap to beat grid</label>
      <label className="ed-field">{translate('tools.bpm')}<input className="ed-input" type="number" min="60" max="200" step="1" value={bpm} disabled={!snapOn} onChange={e => setBpm(e.target.value)} /></label>
      <button className="btn btn-sm btn-ghost" disabled={!snapOn} onClick={() => run('Snap timings to beat grid', () => {
        const value = parse(bpm, 'BPM', 60, 200);
        return snapLineRange(lines, fromIdx, toIdx, value);
      })}>{translate('tools.snapSelection')}</button>
    </div>
    {error && <span role="alert">{error}</span>}
    <span role="status" className="ed-hint">{status}</span>
  </div>;
}

export function TimingReview() {
  const p = useEditor(s => s.project), select = useEditor(s => s.setSelection);
  const pending = useMemo(() => pendingWords(p.lyrics.lines), [p.lyrics.lines]);
  const [id,setId] = useState('');
  const target = pending.find(t => t.word.id === id);
  if (!p.lyrics.lines.length) return null;
  const review = () => {
    const i = pending.findIndex(t => t.word.id === id), t = pending[(i + 1) % pending.length];
    if (!t) return;
    setId(t.word.id); select([t.line.id]);
    seekTo(Math.max(0, lyricCompositionTime(p, t.word.start) - 160_000));
  };
  return <section id="ed-word-timing" tabIndex={-1} className="ed-panel-section ed-generation-section" aria-label="Word timing review"><strong>Word timing review</strong>
    <span className="ed-hint">{pending.length} estimated or low-confidence words. Review against the track before export.</span>
    <button className="btn btn-sm btn-ghost" disabled={!pending.length} onClick={review}>{target ? 'Next uncertain word' : 'Review uncertain timings'}</button>
    {target && <WordForm key={`${target.word.id}:${target.word.start}:${target.word.end}`} {...target} />}
    <BulkTiming lines={p.lyrics.lines} />
  </section>;
}
