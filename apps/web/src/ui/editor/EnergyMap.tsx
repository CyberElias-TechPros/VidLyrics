import { useMemo, useState } from 'react';
import { useEditor } from '../../state/store';
import { suggestEnergyMap } from '../../core/audio/energyMap';
import { formatTimecode } from '../../core/time';
import { seekTo } from '../../media/session';
import type { EnergyMarker } from '../../core/types';
import { translate } from '../../core/i18n/i18n';

export function EnergyMap() {
  const audio=useEditor(s=>s.project.audio), env=useEditor(s=>s.spectrum), commit=useEditor(s=>s.commit);
  const suggested=useMemo(()=>audio && env ? suggestEnergyMap(env,audio.durationUs) : [],[env,audio?.durationUs]);
  const [time,setTime]=useState('0'), [level,setLevel]=useState<EnergyMarker['level']>('steady'), [error,setError]=useState('');
  if (!audio) return null;
  const markers=audio.energyMap ?? suggested;
  function save(next: EnergyMarker[]) {
    commit('Edit track energy map',p=>!p.audio || p.audio.contentHash!==audio?.contentHash ? p : {...p,audio:{...p.audio,energyMap:next}});
    setError('');
  }
  return <details className="ed-panel-section"><summary>{translate('energy.trackMap')}</summary>
    <p className="ed-hint">{translate(audio.energyMap ? 'energy.acceptedSections' : 'energy.suggestedSections')} {translate('energy.mapHint')}</p>
    <div className="ed-generated-lines">{markers.map(m=><div className="ed-row" key={m.start}><button className="btn btn-sm btn-ghost" onClick={()=>{seekTo(m.start);setTime(String(m.start/1e6));setLevel(m.level);}}>{formatTimecode(m.start)} · {m.level}</button><button className="btn btn-sm btn-ghost" aria-label={translate('energy.removeAria', { time: formatTimecode(m.start) })} onClick={()=>save(markers.filter(x=>x.start!==m.start))}>{translate('energy.remove')}</button></div>)}</div>
    {!audio.energyMap && suggested.length>0 && <button className="btn btn-sm btn-primary" onClick={()=>save(suggested)}>{translate('energy.accept')}</button>}
    <label className="ed-field">{translate('energy.markerTime')}<input className="ed-input" type="number" step="any" min="0" value={time} onChange={e=>setTime(e.target.value)} /></label>
    <label className="ed-field">{translate('energy.level')}<select className="ed-select" value={level} onChange={e=>setLevel(e.target.value as EnergyMarker['level'])}><option>{translate('energy.quiet')}</option><option>{translate('energy.steady')}</option><option>{translate('energy.lift')}</option></select></label>
    <button className="btn btn-sm btn-ghost" onClick={()=>{const start=Math.round(Number(time)*1e6);const rest=markers.filter(m=>m.start!==start);if(!time.trim() || !Number.isSafeInteger(start) || start<0 || start>=audio.durationUs || rest.length>=1000){setError(translate('energy.errorTime'));return;}save([...rest,{start,level}].sort((a,b)=>a.start-b.start));}}>{translate('energy.setMarker')}</button>
    {error && <span role="alert">{error}</span>}
  </details>;
}
