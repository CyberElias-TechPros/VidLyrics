/**
 * One-click support diagnostics (Phase 5).
 *
 * Collects environment, capability and status facts only — never project
 * content, lyrics, file names or text the user typed — so the report can be
 * pasted into a bug report without a privacy review. The builder is pure and
 * takes injected inputs, which is exactly how the "no content" guarantee stays
 * unit-testable.
 */

export interface DiagnosticsInput {
  appVersion: string;
  projectFormatVersion: number;
  videoSpecVersion: number;
  userAgent: string;
  viewport: { width: number; height: number };
  interfaceMode: 'beginner' | 'pro' | 'advanced';
  saveStatus: string;
  sceneCount: number;
  audioLinked: boolean;
  audioMissing: boolean;
  transcriptionState: string;
  voiceoverState: string;
  renderState: string;
  capabilities: Record<string, boolean | number | string | null>;
  storage: { usageBytes: number | null; quotaBytes: number | null } | null;
  locale: string;
  timezone: string;
}

export interface DiagnosticsReport {
  generatedAt: string;
  kind: 'vidlyrics.diagnostics';
  app: { version: string; projectFormatVersion: number; videoSpecVersion: number };
  environment: {
    userAgent: string;
    viewport: { width: number; height: number };
    locale: string;
    timezone: string;
    secureContext: boolean;
  };
  studio: {
    interfaceMode: 'beginner' | 'pro' | 'advanced';
    saveStatus: string;
    sceneCount: number;
    audioLinked: boolean;
    audioMissing: boolean;
    transcriptionState: string;
    voiceoverState: string;
    renderState: string;
  };
  capabilities: Record<string, boolean | number | string | null>;
  storage: { usageBytes: number | null; quotaBytes: number | null } | null;
}

export function buildDiagnostics(input: DiagnosticsInput): DiagnosticsReport {
  return {
    generatedAt: new Date().toISOString(),
    kind: 'vidlyrics.diagnostics',
    app: {
      version: input.appVersion,
      projectFormatVersion: input.projectFormatVersion,
      videoSpecVersion: input.videoSpecVersion
    },
    environment: {
      userAgent: input.userAgent,
      viewport: input.viewport,
      locale: input.locale,
      timezone: input.timezone,
      secureContext: typeof window !== 'undefined' ? window.isSecureContext : false
    },
    studio: {
      interfaceMode: input.interfaceMode,
      saveStatus: input.saveStatus,
      sceneCount: input.sceneCount,
      audioLinked: input.audioLinked,
      audioMissing: input.audioMissing,
      transcriptionState: input.transcriptionState,
      voiceoverState: input.voiceoverState,
      renderState: input.renderState
    },
    capabilities: input.capabilities,
    storage: input.storage
  };
}

export function serialiseDiagnostics(report: DiagnosticsReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}
