import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

/**
 * Automated accessibility pass (readiness follow-up F-5).
 *
 * Runs axe-core (WCAG 2.0/2.1 A+AA tags) against the three surfaces a user
 * meets first: the Create screen, the editor workspace and the command
 * palette. Only critical/serious violations fail the build; moderate/minor
 * findings are printed for triage so the gate stays honest without blocking
 * on cosmetic noise. A manual assistive-technology pass remains a human task
 * (tracked in docs/product-gaps.md).
 */

async function scan(page: Page, context: string): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();

  const blocking = results.violations.filter(
    (violation) => violation.impact === 'critical' || violation.impact === 'serious'
  );
  const advisory = results.violations.filter(
    (violation) => violation.impact !== 'critical' && violation.impact !== 'serious'
  );
  for (const violation of advisory) {
    console.log(`[axe advisory:${context}] ${violation.impact} ${violation.id}: ${violation.help}`);
  }

  const summary = blocking
    .map((violation) => {
      const nodes = violation.nodes
        .map((node) => `      - ${node.target.join(' ')} :: ${node.failureSummary?.replace(/\n/g, ' ') ?? ''}`)
        .join('\n');
      return `  ${violation.id} (${violation.impact}) ×${violation.nodes.length}: ${violation.help}\n${nodes}`;
    })
    .join('\n');
  expect(summary, `${context}: critical/serious axe violations`).toBe('');
}

test('Create screen passes axe (WCAG A/AA)', async ({ page }) => {
  await page.goto('/app');
  await expect(page.getByRole('heading', { name: 'What would you like to create?', exact: true })).toBeVisible();
  await scan(page, 'create screen');
});

test('Editor workspace passes axe (WCAG A/AA)', async ({ page }) => {
  await page.goto('/app');
  await page.locator('.ed-start-card[data-starter="script"]').click();
  await expect(page.getByText('Script video started')).toBeVisible();
  await scan(page, 'editor');
});

test('Command palette passes axe (WCAG A/AA)', async ({ page }) => {
  await page.goto('/app');
  await page.locator('.ed-start-card[data-starter="script"]').click();
  await expect(page.getByText('Script video started')).toBeVisible();
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(palette).toBeVisible();
  await scan(page, 'command palette');
});
