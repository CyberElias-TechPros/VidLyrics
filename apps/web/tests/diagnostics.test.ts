import { describe, expect, it } from 'vitest';
import { buildDiagnostics, serialiseDiagnostics, type DiagnosticsInput } from '../src/ui/editor/diagnostics';

const base: DiagnosticsInput = {
  appVersion: '1.0.0',
  projectFormatVersion: 11,
  videoSpecVersion: 5,
  userAgent: 'TestBrowser/1.0',
  viewport: { width: 1440, height: 900 },
  interfaceMode: 'pro',
  saveStatus: 'Saved locally',
  sceneCount: 4,
  audioLinked: true,
  audioMissing: false,
  transcriptionState: 'IDLE',
  voiceoverState: 'IDLE',
  renderState: 'IDLE',
  capabilities: { webCodecs: true, webgl2: true, hardwareConcurrency: 8 },
  storage: { usageBytes: 1024, quotaBytes: 4096 },
  locale: 'en-NG',
  timezone: 'Africa/Lagos'
};

describe('buildDiagnostics', () => {
  it('includes environment, capability and status facts', () => {
    const report = buildDiagnostics(base);
    expect(report.kind).toBe('vidlyrics.diagnostics');
    expect(report.app.projectFormatVersion).toBe(11);
    expect(report.environment.viewport).toEqual({ width: 1440, height: 900 });
    expect(report.environment.timezone).toBe('Africa/Lagos');
    expect(report.studio).toMatchObject({ interfaceMode: 'pro', sceneCount: 4, audioLinked: true });
    expect(report.capabilities.webCodecs).toBe(true);
    expect(report.storage?.quotaBytes).toBe(4096);
    expect(report.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('never contains project content, titles or typed text', () => {
    const report = buildDiagnostics({ ...base });
    const json = serialiseDiagnostics(report);
    // The input carries no content fields at all; assert the shape stays lean.
    expect(json).not.toMatch(/"title"|"lyrics"|"text"|"fileName"|"artist"/);
    expect(Object.keys(report.studio).sort()).toEqual([
      'audioLinked', 'audioMissing', 'interfaceMode', 'renderState', 'saveStatus',
      'sceneCount', 'transcriptionState', 'voiceoverState'
    ]);
  });

  it('serialises to parseable JSON with a trailing newline', () => {
    const text = serialiseDiagnostics(buildDiagnostics(base));
    expect(text.endsWith('\n')).toBe(true);
    expect(JSON.parse(text).app.version).toBe('1.0.0');
  });

  it('handles missing storage estimates', () => {
    const report = buildDiagnostics({ ...base, storage: null });
    expect(report.storage).toBeNull();
    expect(() => serialiseDiagnostics(report)).not.toThrow();
  });
});
