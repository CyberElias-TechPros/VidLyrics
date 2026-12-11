import { useEffect, useState } from 'react';
import { PIPER_VOICES } from '../../core/audio/voices';
import { installedSpeechModels } from '../../media/modelBundle';
import { readOfflineShellStatus, type OfflineShellStatus } from '../../media/offline';

export function OfflineStatus({ showModels = false }: { showModels?: boolean }) {
  const [shell, setShell] = useState<OfflineShellStatus | null>(null);
  const [models, setModels] = useState<Awaited<ReturnType<typeof installedSpeechModels>> | null>(null);
  useEffect(() => {
    let live = true, generation = 0;
    const update = () => {
      const request = ++generation;
      void readOfflineShellStatus().then(result => { if (live && request === generation) setShell(result); });
      if (showModels) void installedSpeechModels(PIPER_VOICES.map(voice => voice.id)).then(result => {
        if (live && request === generation) setModels(result);
      });
    };
    update();
    const sw = navigator.serviceWorker;
    sw?.addEventListener('controllerchange', update);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    document.addEventListener('visibilitychange', update);
    const timer = setInterval(() => { if (document.visibilityState === 'visible') update(); }, 12_000);
    return () => {
      live = false;
      clearInterval(timer);
      sw?.removeEventListener('controllerchange', update);
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, [showModels]);
  const installed = (models?.whisper.length ?? 0) + (models?.voices.length ?? 0);
  return <div className="ed-offline-info">
    <p className="ed-hint" role="status">{shell === 'ready' ? 'Editor ready offline' : shell === 'not-ready' ? 'Editor not ready offline yet' : shell === 'unavailable' ? 'Offline reload unavailable in this build or context' : 'Checking offline editor…'}</p>
    {showModels ? <>
      <p className="ed-hint" role="status">{models === null ? 'Checking downloaded speech models…' : installed ? `Speech model downloaded · ${installed} available locally` : 'No speech models downloaded'}</p>
      {models && installed > 0 ? <ul>
        {models.whisper.map(id => <li key={id}>Whisper {id === 'tiny' ? 'Tiny' : 'Base'}</li>)}
        {models.voices.map(id => <li key={id}>{PIPER_VOICES.find(voice => voice.id === id)?.label ?? id}</li>)}
      </ul> : null}
      <p className="ed-hint">Speech weights are separate from the editor. Use each model once online to prepare its runtime, including after an app update.</p>
    </> : null}
  </div>;
}
