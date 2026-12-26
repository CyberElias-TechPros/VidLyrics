import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { HelpOverlay } from '../src/ui/editor/HelpOverlay';
import { setLocale } from '../src/core/i18n/i18n';

/**
 * Help & Explainer overlay smoke tests.
 *
 * The overlay is the "explanations everywhere" surface: it must render
 * plain-language guidance for every studio tool, so a user always knows what
 * to do next. These run in the node environment (no DOM) and assert the
 * accessible structure and copy the e2e suite relies on.
 */

const render = () =>
  renderToStaticMarkup(
    createElement(
      MemoryRouter,
      null,
      createElement(HelpOverlay, { onClose: () => undefined })
    )
  );

describe('HelpOverlay', () => {
  it('renders as an accessible dialog with the explainer heading', () => {
    setLocale('en');
    const html = render();
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-label="Help and explainer"');
    expect(html).toContain('What does everything do?');
  });

  it('explains every studio tool with what, use and next-step copy', () => {
    setLocale('en');
    const html = render();
    // Each explainer item renders its title, the "what it is" copy, and the
    // when-to-use / next-step guidance. Seven tools.
    for (const title of [
      'Script panel',
      'Assets panel',
      'Code panel',
      'Design panel',
      'Export panel',
      'Tap-sync tool',
      'Workflow steps'
    ]) {
      expect(html).toContain(title);
    }
    expect(html).toContain('When to use:');
    expect(html).toContain('Next step:');
    expect(html.match(/ed-help-item"/g)).toHaveLength(7);
  });

  it('links to the full guide and offers a Got-it action', () => {
    setLocale('en');
    const html = render();
    expect(html).toContain('complete guide');
    expect(html).toContain('Open full guide');
    expect(html).toContain('Got it');
  });

  it('translates the full overlay into French', () => {
    setLocale('fr');
    const html = render();
    expect(html).toContain('Que fait chaque outil ?');
    expect(html).toContain('Panneau Design');
    expect(html).toContain('À utiliser lorsque :');
    expect(html).toContain('Prochaine étape :');
  });
});
