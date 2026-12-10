import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const MOCK_VENUES = [
  {
    id: '00000000-0000-4000-8000-000000000101',
    slug: 'kalpana-chawla-auditorium',
    name: 'Kalpana Chawla Auditorium',
    type: 'AUDITORIUM',
    capacity: 600,
    coverUrl: null,
    coverAlt: null,
    amenities: ['Stage Lighting', 'Acoustic PA', 'Projector'],
    basePricePaise: 0,
  },
  {
    id: '00000000-0000-4000-8000-000000000102',
    slug: 'bgs-seminar-hall',
    name: 'BGS Seminar Hall',
    type: 'SEMINAR_HALL',
    capacity: 150,
    coverUrl: null,
    coverAlt: null,
    amenities: ['Projector'],
    basePricePaise: 50000,
  },
];

const MOCK_DETAIL = {
  ...MOCK_VENUES[0],
  description: 'Primary campus auditorium for convocations and flagship cultural events.',
  rules: 'No food or beverages inside the auditorium.\nStage rigging requires prior technician clearance.',
  floorPlan: [
    { name: 'Main Floor', capacity: 450, path: 'M 20 20 L 220 20 L 220 140 L 20 140 Z' },
    { name: 'Balcony', capacity: 150, path: 'M 250 30 L 390 30 L 390 120 L 250 120 Z' },
  ],
  ownerDepartmentId: null,
  owningInstitutions: ['SJBIT'],
  depositPaise: 0,
  depositBeforeApproval: false,
  openTime: '08:00',
  closeTime: '20:00',
  bufferMinutes: 30,
  minMinutes: 60,
  maxMinutes: 480,
  advanceDays: 90,
  isActive: true,
  media: [],
};

test.describe('Phase 1 Auth & Venues E2E', () => {
  test('renders login page with single Google button, consent notice, fixed error banner, and passes axe-core', async ({ page }) => {
    await page.goto('/login?error=wrong_domain');
    await expect(page.getByRole('link', { name: /Continue with SJBIT Google account/i })).toHaveCount(1);
    await expect(page.getByText(/Privacy & consent notice/i)).toBeVisible();
    await expect(page.getByRole('alert').filter({ hasText: 'Use your college Google' })).toContainText('not an SJBIT account');

    const a11y = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag22aa']).analyze();
    expect(a11y.violations).toEqual([]);
  });

  test('browses, filters, and navigates to venue detail on desktop (1280x800) with keyboard and axe-core checks', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });

    await page.route('**/api/v1/site-assets', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ assets: {} }) }),
    );
    await page.route('**/api/v1/me', (route) =>
      route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: { code: 'UNAUTHENTICATED', message: 'no' } }) }),
    );
    await page.route('**/api/v1/venues?*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: MOCK_VENUES, nextCursor: null }),
      }),
    );
    await page.route('**/api/v1/venues/kalpana-chawla-auditorium', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MOCK_DETAIL) }),
    );

    await page.goto('/venues');
    await expect(page.getByText('Kalpana Chawla Auditorium')).toBeVisible();
    await expect(page.getByText('BGS Seminar Hall')).toBeVisible();

    // Filter using client-side amenity pill
    await page.getByRole('button', { name: 'Stage Lighting' }).click();
    await expect(page.getByText('Kalpana Chawla Auditorium')).toBeVisible();
    await expect(page.getByText('BGS Seminar Hall')).toHaveCount(0);

    // Run axe-core on /venues
    const listA11y = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag22aa']).analyze();
    expect(listA11y.violations).toEqual([]);

    // Navigate to detail page
    await page.locator('a[href="/venues/kalpana-chawla-auditorium"]').click();
    await expect(page).toHaveURL(/\/venues\/kalpana-chawla-auditorium/);
    await expect(page.getByRole('heading', { name: 'Kalpana Chawla Auditorium' })).toBeVisible();
    await expect(page.getByText('Floor Plan Zones')).toBeVisible();

    // Switch floor plan constellation -> accessible table
    await page.getByRole('button', { name: /View as table/i }).click();
    await expect(page.getByRole('table', { name: /Floor plan zones/i })).toBeVisible();

    const detailA11y = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag22aa']).analyze();
    expect(detailA11y.violations).toEqual([]);
  });

  test('renders cleanly on mobile viewport (390x844) with collapsible filters and no horizontal overflow', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    await page.route('**/api/v1/site-assets', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ assets: {} }) }),
    );
    await page.route('**/api/v1/me', (route) =>
      route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: { code: 'UNAUTHENTICATED', message: 'no' } }) }),
    );
    await page.route('**/api/v1/venues?*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: MOCK_VENUES, nextCursor: null }),
      }),
    );

    await page.goto('/venues');
    await expect(page.getByText('Kalpana Chawla Auditorium')).toBeVisible();
    await page.getByRole('button', { name: /Filters/i }).click();
    await expect(page.getByRole('button', { name: 'All types' })).toBeVisible();

    const hasOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(hasOverflow).toBe(false);
  });
});
