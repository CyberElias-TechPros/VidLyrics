/**
 * Cross-tab project presence detection.
 *
 * IndexedDB uses last-writer-wins semantics. This coordinator never sends
 * project content; it broadcasts only opaque project/tab IDs and timestamps so
 * the editor can warn before concurrent edits overwrite one another.
 */

export type TabEventType = 'opened' | 'heartbeat' | 'closed';

export interface TabMessage {
  type: TabEventType;
  projectId: string;
  tabId: string;
  /** Last-seen time, refreshed by heartbeats and used to prune crashed tabs. */
  at: number;
  /** Stable session start time used for deterministic primary-tab election. */
  openedAt: number;
}

export interface TabLock {
  tabId: string;
  /** Other tabs currently editing this project, most recent first. */
  peers: TabMessage[];
  /** Exactly one live tab wins the deterministic oldest-session election. */
  isPrimary: boolean;
}

function validTabMessage(value: unknown, projectId: string): value is TabMessage {
  if (!value || typeof value !== 'object') return false;
  const message = value as Partial<TabMessage>;
  return message.projectId === projectId
    && typeof message.tabId === 'string'
    && message.tabId.length > 0
    && (message.type === 'opened' || message.type === 'heartbeat' || message.type === 'closed')
    && Number.isFinite(message.at)
    && Number.isFinite(message.openedAt);
}

export function createTabCoordinator(projectId: string, onPeer: (lock: TabLock) => void) {
  const openedAt = Date.now();
  const tabId = `tab_${openedAt.toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const seen = new Map<string, TabMessage>();
  let primary = true;
  let closed = false;
  const storageKey = `vidlyrics:tab:${projectId}`;

  const publish = () => {
    const peers = [...seen.values()].filter(peer => peer.tabId !== tabId).sort((a, b) => b.at - a.at);
    const candidates = [{ tabId, openedAt }, ...peers]
      .sort((a, b) => a.openedAt - b.openedAt || a.tabId.localeCompare(b.tabId));
    primary = candidates[0]?.tabId === tabId;
    onPeer({ tabId, peers, isPrimary: primary });
  };

  let channel: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel(`vidlyrics:${projectId}`);
    channel.onmessage = (event: MessageEvent<unknown>) => receive(event.data);
  }

  function receive(value: unknown): void {
    if (!validTabMessage(value, projectId) || value.tabId === tabId) return;
    if (value.type === 'closed') seen.delete(value.tabId);
    else seen.set(value.tabId, value);
    publish();
    // BroadcastChannel does not replay earlier messages to new tabs. Reply to
    // an open announcement so the newcomer learns about already-open editors.
    if (value.type === 'opened') send('heartbeat');
  }

  function send(type: TabEventType): void {
    if (closed) return;
    const message: TabMessage = { type, projectId, tabId, at: Date.now(), openedAt };
    try { channel?.postMessage(message); } catch { /* storage fallback below */ }
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(storageKey, JSON.stringify(message));
    } catch {
      // Storage can be disabled or full; BroadcastChannel may still work.
    }
  }

  const heartbeat = setInterval(() => send('heartbeat'), 5000);
  const prune = setInterval(() => {
    const cutoff = Date.now() - 15_000;
    let changed = false;
    for (const [id, message] of seen) {
      if (message.at < cutoff) {
        seen.delete(id);
        changed = true;
      }
    }
    if (changed) publish();
  }, 5000);

  const storageHandler = (event: StorageEvent) => {
    if (event.key !== storageKey || !event.newValue) return;
    try { receive(JSON.parse(event.newValue) as unknown); } catch { /* ignore malformed cross-tab payloads */ }
  };
  if (typeof window !== 'undefined') window.addEventListener('storage', storageHandler);

  publish();
  send('opened');

  return {
    tabId,
    getLock(): TabLock {
      const peers = [...seen.values()].filter(peer => peer.tabId !== tabId).sort((a, b) => b.at - a.at);
      return { tabId, peers, isPrimary: primary };
    },
    close() {
      if (closed) return;
      send('closed');
      closed = true;
      clearInterval(heartbeat);
      clearInterval(prune);
      if (typeof window !== 'undefined') window.removeEventListener('storage', storageHandler);
      channel?.close();
    }
  };
}
