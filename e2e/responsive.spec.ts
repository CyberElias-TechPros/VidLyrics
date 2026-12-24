import { expect, test, type Page } from '@playwright/test';

/**
 * Responsive device matrix (readiness follow-up F-1).
 *
 * Pixel-snapshot regression needs committed baselines (a follow-up); this
 * spec covers the structural half at 320–1440px: no horizontal overflow,
 * every starter visible with a ≥44px touch target, and the desktop 2×2 /
 * phone-stacked starter grid behaving exactly as designed.
 */

const VIEWPORTS = [
  { name: 'small phone', width: 320, height: 568, stacked: true },
  { name: 'phone', width: 375, height: 667, stacked: true },
  { name: 'large phone', width: 540, height: 800, stacked: true },
  { name: 'tablet', width: 768, height: 1024, stacked: false },
  { name: 'laptop', width: 1024, height: 768, stacked: false },
  { name: 'desktop', width: 1440, height: 900, stacked: false }
] as const;

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth
  );
  expect(overflow, 'horizontal overflow (scrollWidth - innerWidth)').toBeLessThanOrEqual(1);
}

for (const viewport of VIEWPORTS) {
  test(`start screen fits ${viewport.name} (${viewport.width}px)`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto('/app');
    await expect(page.getByRole('heading', { name: 'What would you like to create?', exact: true })).toBeVisible();

    const cards = page.locator('.ed-start-card');
    await expect(cards).toHaveCount(4);
    for (let index = 0; index < 4; index += 1) {
      await expect(cards.nth(index)).toBeVisible();
    }
    await expectNoHorizontalOverflow(page);

    // Touch-target floor from the redesign: every starter clears 44px.
    const heights = await cards.evaluateAll((nodes) =>
      nodes.map((node) => node.getBoundingClientRect().height)
    );
    for (const height of heights) {
      expect(height, 'starter touch target').toBeGreaterThanOrEqual(44);
    }

    // Grid behaviour: 2×2 above 540px, single stacked column at ≤540px.
    const boxes = await cards.evaluateAll((nodes) =>
      nodes.map((node) => {
        const rect = node.getBoundingClientRect();
        return { x: rect.x, y: rect.y };
      })
    );
    if (viewport.stacked) {
      expect(boxes[1]!.y, 'second card below the first').toBeGreaterThan(boxes[0]!.y);
      expect(boxes[3]!.y, 'fourth card below the third').toBeGreaterThan(boxes[2]!.y);
    } else {
      expect(Math.abs(boxes[1]!.y - boxes[0]!.y), 'row 1 aligned').toBeLessThan(1);
      expect(boxes[1]!.x, 'row 1 side by side').toBeGreaterThan(boxes[0]!.x);
      expect(Math.abs(boxes[3]!.y - boxes[2]!.y), 'row 2 aligned').toBeLessThan(1);
      expect(boxes[2]!.y, 'row 2 below row 1').toBeGreaterThan(boxes[0]!.y);
    }
  });
}

test('editor workspace fits a 320px viewport without horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/app');
  await page.locator('.ed-start-card[data-starter="script"]').click();
  await expect(page.getByText('Script video started')).toBeVisible();
  await expectNoHorizontalOverflow(page);
});
