import type { Locator, Page } from '@playwright/test';

/**
 * The redesigned Create screen shows every starter as a card that is always
 * visible, so expanding "other ways to start" is no longer needed. The helper
 * stays as a no-op so existing specs keep reading in order.
 */
export async function showOtherStarters(_page: Page): Promise<void> {
  // Cards are always visible after the redesign.
}

/**
 * Route legacy starter labels onto the card grid. Specs keep referring to the
 * old button names ("Script to video", "Video as code", …) while the DOM uses
 * stable `data-starter` hooks.
 */
const STARTER_LABELS: Record<string, string> = {
  'Import a song': 'music',
  'Script to video': 'script',
  'Start a storyboard': 'storyboard',
  'Video as code': 'code'
};

/** Locate a start-screen card by its legacy label, or fall back to a button role. */
export function studioButton(page: Page, name: string): Locator {
  const starter = STARTER_LABELS[name];
  return starter
    ? page.locator(`.ed-start-card[data-starter="${starter}"]`)
    : page.getByRole('button', { name, exact: true });
}

/** Open the header Project menu (a <details> popover) if it is closed. */
export async function openProjectMenu(page: Page): Promise<void> {
  const menu = page.locator('.ed-project-menu');
  if (!await menu.evaluate((node) => (node as HTMLDetailsElement).open)) {
    await menu.locator('summary').click();
  }
}
