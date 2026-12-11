import type { Page } from '@playwright/test';

export async function showOtherStarters(page: Page) {
  const details = page.locator('.ed-start-other');
  if (!await details.evaluate(node => (node as HTMLDetailsElement).open)) await details.locator('summary').click();
}
