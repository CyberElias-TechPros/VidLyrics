import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTabCoordinator, type TabLock, type TabMessage } from '../src/storage/tabLock';

class FakeBroadcastChannel {
  static rooms = new Map<string, Set<FakeBroadcastChannel>>();
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  private room: Set<FakeBroadcastChannel>;

  constructor(name: string) {
    this.room = FakeBroadcastChannel.rooms.get(name) ?? new Set();
    this.room.add(this);
    FakeBroadcastChannel.rooms.set(name, this.room);
  }

  postMessage(message: TabMessage): void {
    for (const peer of this.room) {
      if (peer !== this) peer.onmessage?.({ data: message } as MessageEvent<unknown>);
    }
  }

  close(): void {
    this.room.delete(this);
  }

  static reset(): void {
    this.rooms.clear();
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  FakeBroadcastChannel.reset();
});

describe('project tab coordination', () => {
  it('detects existing tabs, elects one primary and clears peers on close', () => {
    vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel);
    const firstUpdates: TabLock[] = [];
    const secondUpdates: TabLock[] = [];
    const first = createTabCoordinator('project-a', lock => firstUpdates.push(lock));
    const second = createTabCoordinator('project-a', lock => secondUpdates.push(lock));

    const firstLock = firstUpdates.at(-1);
    const secondLock = secondUpdates.at(-1);
    expect(firstLock?.peers).toHaveLength(1);
    expect(secondLock?.peers).toHaveLength(1);
    expect(Number(Boolean(firstLock?.isPrimary)) + Number(Boolean(secondLock?.isPrimary))).toBe(1);

    second.close();
    expect(firstUpdates.at(-1)?.peers).toHaveLength(0);
    expect(firstUpdates.at(-1)?.isPrimary).toBe(true);
    first.close();
  });

  it('does not report tabs opened for another project', () => {
    vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel);
    const updates: TabLock[] = [];
    const first = createTabCoordinator('project-a', lock => updates.push(lock));
    const second = createTabCoordinator('project-b', () => undefined);
    expect(updates.at(-1)?.peers).toHaveLength(0);
    first.close();
    second.close();
  });
});
