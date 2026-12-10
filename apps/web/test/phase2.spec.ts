import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const MOCK_VENUE = {
  id: '00000000-0000-4000-8000-000000000101',
  slug: 'kalpana-chawla-auditorium',
  name: 'Kalpana Chawla Auditorium',
  type: 'AUDITORIUM',
  capacity: 600,
  coverUrl: null,
  coverAlt: null,
  amenities: ['Stage Lighting', 'Projector'],
  basePricePaise: 250000,
};

const MOCK_DETAIL = {
  ...MOCK_VENUE,
  description: 'Primary campus auditorium.',
  rules: 'No food inside.',
  floorPlan: [],
  ownerDepartmentId: null,
  owningInstitutions: ['SJBIT'],
  depositPaise: 100000,
  depositBeforeApproval: false,
  openTime: '08:00',
  closeTime: '12:00',
  bufferMinutes: 0,
  minMinutes: 30,
  maxMinutes: 480,
  advanceDays: 90,
  isActive: true,
  media: [],
};

function setupMockRoutes(page: import('@playwright/test').Page) {
  return Promise.all([
    page.route('**/api/v1/site-assets', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ assets: {} }) }),
    ),
    page.route('**/api/v1/me', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: '00000000-0000-4000-8000-000000000001',
          email: 'student@sjbit.edu.in',
          name: 'Kiran Student',
          role: 'STUDENT',
          twoFaEnabled: false,
          institution: 'SJBIT',
          departmentId: null,
        }),
      }),
    ),
    page.route('**/api/v1/venues?*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [MOCK_VENUE], nextCursor: null }),
      }),
    ),
    page.route('**/api/v1/venues/kalpana-chawla-auditorium', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MOCK_DETAIL) }),
    ),
    page.route('**/api/v1/venues/*/availability?*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          venueId: MOCK_VENUE.id,
          from: new Date().toISOString(),
          to: new Date(Date.now() + 86_400_000).toISOString(),
          bufferMinutes: 0,
          busy: [],
        }),
      }),
    ),
    page.route('**/api/v1/events?*', (route) =>
      route.fulfill({ status: 200, contentType: 'text/event-stream', body: 'event: ping\ndata: {}\n\n' }),
    ),
    page.route('**/api/v1/pricing/estimate?*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          lines: [{ label: 'Venue tariff (1 hr)', amountPaise: 250000 }],
          totalPaise: 250000,
          depositPaise: 100000,
          depositBeforeApproval: false,
        }),
      }),
    ),
    page.route('**/api/v1/bookings/hold', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { Date: new Date().toUTCString() },
        body: JSON.stringify({
          holdId: '00000000-0000-4000-8000-000000000901',
          bookingId: '00000000-0000-4000-8000-000000000901',
          holdExpiresAt: new Date(Date.now() + 600_000).toISOString(),
        }),
      }),
    ),
    page.route('**/api/v1/bookings', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: '00000000-0000-4000-8000-000000000901',
          reference: 'SJBIT-2030-0001',
          venueId: MOCK_VENUE.id,
          requesterId: '00000000-0000-4000-8000-000000000001',
          status: 'SUBMITTED',
          title: 'Annual Tech Symposium',
          time: { start: new Date(Date.now() + 86_400_000).toISOString(), end: new Date(Date.now() + 90_000_000).toISOString() },
          pricePaise: 250000,
          depositPaise: 100000,
          holdExpiresAt: null,
          createdAt: new Date().toISOString(),
        }),
      }),
    ),
  ]);
}

test.describe('Phase 2 Booking Engine E2E & WCAG 2.2 AA', () => {
  test('completes 4-step booking wizard on desktop (1280x800) cleanly with axe-core check', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await setupMockRoutes(page);

    await page.goto('/book?venue=kalpana-chawla-auditorium');
    await expect(page.getByRole('heading', { name: /Reserve a Campus Venue/i })).toBeVisible();

    // Select first free slot
    await page.getByRole('button', { name: /08:00 – 08:30/i }).click();
    await page.getByRole('button', { name: /Lock 10-minute hold & continue/i }).click();

    // Step 2: Hold timer is running, fill event details including faculty sponsor (required for STUDENT)
    await expect(page.getByText(/Slot held for you/i)).toBeVisible();
    await page.getByLabel(/Event Title/i).fill('Annual Tech Symposium');
    await page.getByLabel(/Faculty Sponsor ID/i).fill('00000000-0000-4000-8000-000000000202');
    await page.getByRole('button', { name: /Review booking & tariff/i }).click();

    // Step 3: Tariff preview visible, submit booking
    await expect(page.getByText(/Venue tariff/i)).toBeVisible();

    const a11yStep3 = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag22aa']).analyze();
    expect(a11yStep3.violations).toEqual([]);

    await page.getByRole('button', { name: /^Submit Booking$/i }).click();

    // Step 4: Submitted confirmation reference
    await expect(page.getByText('SJBIT-2030-0001')).toBeVisible();
  });

  test('renders mobile viewport (390x844) without horizontal overflow', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await setupMockRoutes(page);

    await page.goto('/book?venue=kalpana-chawla-auditorium');
    await expect(page.getByRole('heading', { name: /Reserve a Campus Venue/i })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    expect(overflow).toBe(false);
  });
});
