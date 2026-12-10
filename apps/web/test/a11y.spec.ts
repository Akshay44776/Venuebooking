import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const ROUTES = ['/', '/venues', '/login', '/book', '/my-bookings', '/approver', '/admin'];

for (const theme of ['dark', 'light'] as const) {
  for (const route of ROUTES) {
    test(`axe-core WCAG 2.2 AA check: ${route} (${theme})`, async ({ context, page }) => {
      await context.addCookies([
        { name: 'sjbit_theme', value: theme, url: 'http://localhost:3000' },
      ]);
      await page.goto(route);
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag22aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    });
  }
}
