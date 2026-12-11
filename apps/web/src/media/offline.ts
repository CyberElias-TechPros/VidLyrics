export type OfflineShellStatus = 'ready' | 'not-ready' | 'unavailable';

/** A service worker API or a controller alone does not prove a cold reload. */
export async function readOfflineShellStatus(): Promise<OfflineShellStatus> {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator) || !window.isSecureContext) return 'unavailable';
  const controller = navigator.serviceWorker.controller;
  if (!controller) return 'not-ready';
  return new Promise(resolve => {
    const channel = new MessageChannel();
    const finish = (status: OfflineShellStatus) => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(status);
    };
    const timer = setTimeout(() => finish('not-ready'), 2000);
    channel.port1.onmessage = event => finish(event.data?.ready === true ? 'ready' : 'not-ready');
    try { controller.postMessage({ type: 'VIDLYRICS_CHECK_SHELL' }, [channel.port2]); }
    catch { finish('not-ready'); }
  });
}
