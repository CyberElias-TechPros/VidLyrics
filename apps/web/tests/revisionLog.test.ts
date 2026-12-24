import { describe, expect, it } from 'vitest';
import {
  appendRevisionEntry, readRevisionLog, revisionEntries, type RevisionLog
} from '../src/storage/revisionLog';

describe('revision log (Projects dialog history)', () => {
  it('reads nothing from absent or corrupt payloads', () => {
    expect(readRevisionLog(null)).toEqual({});
    expect(readRevisionLog('{oops')).toEqual({});
    expect(readRevisionLog('[1,2]')).toEqual({});
    expect(readRevisionLog('{"p":[{"at":"x","scenes":1}]}')).toEqual({ p: [] });
  });

  it('prepends newest first and caps each project at 20 saves', () => {
    let log: RevisionLog = {};
    for (let i = 0; i < 25; i++) {
      log = appendRevisionEntry(log, 'prj_1', { at: 1_000 + i * 10_000, scenes: i });
    }
    const entries = revisionEntries(log, 'prj_1');
    expect(entries).toHaveLength(20);
    expect(entries[0]).toEqual({ at: 1_000 + 24 * 10_000, scenes: 24 });
  });

  it('collapses rapid same-scene saves into one entry', () => {
    let log: RevisionLog = {};
    log = appendRevisionEntry(log, 'prj_1', { at: 1_000, scenes: 3 });
    log = appendRevisionEntry(log, 'prj_1', { at: 2_500, scenes: 3 }); // 1.5s later, unchanged
    expect(revisionEntries(log, 'prj_1')).toEqual([{ at: 2_500, scenes: 3 }]);
    log = appendRevisionEntry(log, 'prj_1', { at: 10_000, scenes: 4 }); // scene change → new row
    expect(revisionEntries(log, 'prj_1')).toHaveLength(2);
  });

  it('keeps projects independent and tolerates unknown ids', () => {
    const log = appendRevisionEntry({}, 'a', { at: 5, scenes: 1 });
    expect(revisionEntries(log, 'b')).toEqual([]);
    expect(revisionEntries(log, 'a')).toHaveLength(1);
  });
});
