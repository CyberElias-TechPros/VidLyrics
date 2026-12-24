import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StartScreen } from '../src/ui/editor/StartScreen';
import { GuidedTour } from '../src/ui/editor/GuidedTour';
import { RematchPrompt } from '../src/ui/editor/RematchPrompt';
import { CommandPalette } from '../src/ui/editor/CommandPalette';
import { searchCommands, type CommandDef } from '../src/ui/editor/commandRegistry';
import { setLocale } from '../src/core/i18n/i18n';
import { ProductionWorkflow } from '../src/ui/editor/ProductionWorkflow';

/**
 * Server-render smoke tests for the redesigned studio surfaces. They run in
 * the node environment (no DOM) and exist to catch broken markup, missing
 * props and regressions in the accessible structure the e2e suite relies on.
 */

describe('StartScreen', () => {
  const render = () => renderToStaticMarkup(createElement(StartScreen, {
    onStarter: () => undefined,
    onContinue: () => undefined,
    onExample: () => undefined,
    onOpenFile: () => undefined
  }));

  it('renders the decision-light heading and guidance', () => {
    const html = render();
    expect(html).toContain('What would you like to create?');
    expect(html).toContain('id="ed-start"');
    expect(html).toContain('rendering happen on this device');
  });

  it('renders exactly the four starters as cards with stable hooks', () => {
    const html = render();
    for (const id of ['music', 'script', 'storyboard', 'code']) {
      expect(html).toContain(`data-starter="${id}"`);
    }
    expect(html.match(/ed-start-card"/g)).toHaveLength(4);
    expect(html).toContain('Music video');
    expect(html).toContain('Script video');
    expect(html).toContain('Storyboard');
    expect(html).toContain('Video as Code');
  });

  it('shows an example-input hint on every starter card', () => {
    const html = render();
    expect(html.match(/ed-start-card-hint"/g)).toHaveLength(4);
    expect(html).toContain('[Verse] / [Chorus]');
    expect(html).toContain('The door creaked open');
    expect(html).toContain('city skyline at dusk');
    expect(html).toContain('&quot;scenes&quot;'); // renderToStaticMarkup escapes text quotes
  });

  it('renders the project-level secondary actions', () => {
    const html = render();
    expect(html).toContain('Continue a project');
    expect(html).toContain('Try a song demo');
    expect(html).toContain('Open project file');
  });

  it('disables starters while a transfer is running', () => {
    const html = renderToStaticMarkup(createElement(StartScreen, {
      onStarter: () => undefined,
      onContinue: () => undefined,
      onExample: () => undefined,
      onOpenFile: () => undefined,
      busy: true
    }));
    expect(html).toContain('disabled=""');
  });

  it('renders French copy once the locale switches, and restores English after', () => {
    try {
      setLocale('fr');
      const html = render();
      expect(html).toContain('Que souhaitez-vous créer ?');
      expect(html).toContain('Importer une chanson');
      expect(html).toContain('aria-label="Langue"');
      expect(html).not.toContain('What would you like to create?');
    } finally {
      setLocale('en');
    }
    expect(render()).toContain('What would you like to create?');
  });
});

describe('GuidedTour', () => {
  const render = () => renderToStaticMarkup(createElement(GuidedTour, { onDone: () => undefined }));

  it('opens on step 1 of 4 with next and skip controls', () => {
    const html = render();
    expect(html).toContain('Step 1 of 4');
    expect(html).toContain('Add your content');
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-label="Guided tour"');
    expect(html).toContain('>Next<');
    expect(html).toContain('Skip tour');
    expect(html).not.toContain('Finish'); // finish only appears on the last step
  });
});

describe('CommandPalette', () => {
  const commands: CommandDef[] = [
    { id: 'export.open', group: 'Export', title: 'Export video', hint: 'Render MP4', run: () => undefined },
    { id: 'timing.tap', group: 'Timing', title: 'Tap-sync lines', run: () => undefined }
  ];

  it('renders ranked commands grouped by their category', () => {
    const html = renderToStaticMarkup(createElement(CommandPalette, { commands, onClose: () => undefined }));
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-label="Command palette"');
    expect(html).toContain('Export video');
    expect(html).toContain('Tap-sync lines');
    expect(html).toContain('>Export<');
    expect(html).toContain('>Timing<');
    expect(html).toContain('role="listbox"');
    expect(html).toContain('role="option"');
  });

  it('keeps the input labelled for screen readers', () => {
    const html = renderToStaticMarkup(createElement(CommandPalette, { commands, onClose: () => undefined }));
    expect(html).toContain('for="ed-palette-input"');
    expect(html).toContain('id="ed-palette-input"');
  });
});

describe('palette command list (integration)', () => {
  it('excludes disabled commands from search results', () => {
    const list: CommandDef[] = [
      { id: 'a', group: 'View', title: 'Switch to Pro', enabled: () => false, run: () => undefined },
      { id: 'b', group: 'View', title: 'Switch to Beginner', run: () => undefined }
    ];
    expect(searchCommands(list, 'switch').map((c) => c.id)).toEqual(['b']);
  });
});

describe('RematchPrompt', () => {
  const render = () => renderToStaticMarkup(createElement(RematchPrompt, {
    onKeep: () => undefined,
    onRedistribute: () => undefined,
    onTranscribe: () => undefined
  }));
  it('renders a labelled dialog with all three re-match choices', () => {
    const html = render();
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-label="Re-match cues"');
    expect(html).toContain('Redistribute cues');
    expect(html).toContain('Re-transcribe new track');
    expect(html).toContain('Keep current timing');
  });
  it('explains that keeping timing is safe and any re-match is undoable', () => {
    const html = render();
    expect(html).toContain('keep everything as it is');
    expect(html).toContain('can be undone');
  });
});

describe('ProductionWorkflow (i18n batch 2)', () => {
  const render = () => renderToStaticMarkup(createElement(ProductionWorkflow, {
    step: 'create',
    blocker: null,
    trackLoading: false,
    hasPendingDraft: false,
    onNavigate: () => undefined,
    onBuild: () => undefined,
    buildBlocked: false
  }));

  it('renders the English guide and step names the e2e suite pins', () => {
    try {
      setLocale('en');
      const html = render();
      expect(html).toContain('aria-label="Production workflow"');
      expect(html).toContain('Step 1: Create');
      expect(html).toContain('Step 5: Export');
      expect(html).toContain('Start with a song, a script, a storyboard, or a code template.');
      expect(html).toContain('Build draft');
    } finally {
      setLocale('en');
    }
  });

  it('renders French copy after a locale switch', () => {
    try {
      setLocale('fr');
      const html = render();
      expect(html).toContain('Étape 1 : Création');
      expect(html).toContain('Étape 5 : Export');
      expect(html).toContain('Commencez par une chanson, un script, un storyboard ou un modèle de code.');
      expect(html).toContain('Générer le brouillon');
    } finally {
      setLocale('en');
    }
  });
});
