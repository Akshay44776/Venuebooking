import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const MOCK_BOOKING = {
  id: '00000000-0000-4000-8000-000000000601',
  reference: 'SJB-3010-001050',
  venueId: '00000000-0000-4000-8000-000000000101',
  requesterId: '00000000-0000-4000-8000-000000000001',
  sponsorId: null,
  clubId: null,
  title: 'Annual Convocation Pass',
  description: null,
  organiser: 'Cultural Committee',
  eventType: 'Convocation',
  expectedAttendance: 500,
  status: 'CONFIRMED',
  time: { start: '2030-10-20T04:30:00.000Z', end: '2030-10-20T07:30:00.000Z' },
  seriesId: null,
  pricePaise: 250000,
  depositPaise: 50000,
  holdExpiresAt: null,
  createdAt: '2030-10-01T08:00:00.000Z',
  updatedAt: '2030-10-01T08:00:00.000Z',
};

function setupMockRoutes(page: import('@playwright/test').Page) {
  return Promise.all([
    page.route('**/api/v1/site-assets', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ assets: {} }) }),
    ),
    page.route('**/api/v1/bookings?*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [MOCK_BOOKING], nextCursor: null }),
      }),
    ),
    page.route('**/api/v1/bookings/*/cancel-preview', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          allowed: true,
          refundPaise: 250000,
          depositRefundPaise: 50000,
          policyNote: 'Full refund (>= 48h).',
        }),
      }),
    ),
    page.route('**/api/v1/checkin/scan', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ result: 'ADMITTED', bookingReference: 'SJB-3010-001050' }),
      }),
    ),
  ]);
}

test.describe('Phase 4 My Bookings, GoldenTicket & Gate Check-in E2E', () => {
  test('renders My Bookings, flips GoldenTicket QR, scans at Check-in, and passes axe-core WCAG 2.2 AA', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await setupMockRoutes(page);

    await page.goto('/my-bookings');
    await expect(page.getByText('Annual Convocation Pass')).toBeVisible();
    await page.getByRole('button', { name: /View QR Ticket/i }).click();
    await expect(page.getByTestId('qr-plain-tile')).toBeAttached();

    const a11yBookings = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag22aa']).analyze();
    expect(a11yBookings.violations).toEqual([]);

    await page.goto('/checkin');
    await expect(page.getByRole('heading', { name: 'QR Gate Scanner' })).toBeVisible();
    await page.getByLabel(/Paste QR Token String/i).fill('SJB1.validtokenpayload.signature');
    await page.getByRole('button', { name: /Verify Check-in/i }).click();
    await expect(page.getByText('ADMITTED')).toBeVisible();

    const a11yCheckin = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag22aa']).analyze();
    expect(a11yCheckin.violations).toEqual([]);
  });

  test('renders /my-bookings cleanly on mobile (390x844) without overflow', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await setupMockRoutes(page);

    await page.goto('/my-bookings');
    await expect(page.getByText('Annual Convocation Pass')).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    expect(overflow).toBe(false);
  });
});
