import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const MOCK_INBOX_ITEM = {
  id: '00000000-0000-4000-8000-000000000501',
  stepOrder: 1,
  totalSteps: 3,
  venueName: 'Kalpana Chawla Auditorium',
  requesterName: 'Kiran Student',
  requestedAt: '2030-10-01T08:00:00.000Z',
  booking: {
    id: '00000000-0000-4000-8000-000000000601',
    reference: 'SJB-3010-001050',
    venueId: '00000000-0000-4000-8000-000000000101',
    requesterId: '00000000-0000-4000-8000-000000000001',
    sponsorId: '00000000-0000-4000-8000-000000000002',
    clubId: null,
    title: 'Department Robotics Summit',
    description: 'Inter-college robotics demo day and guest keynote.',
    organiser: 'Robotics Club',
    eventType: 'Competition',
    expectedAttendance: 250,
    status: 'UNDER_REVIEW',
    time: { start: '2030-10-20T04:30:00.000Z', end: '2030-10-20T07:30:00.000Z' },
    seriesId: null,
    pricePaise: 0,
    depositPaise: 0,
    holdExpiresAt: null,
    createdAt: '2030-10-01T08:00:00.000Z',
    updatedAt: '2030-10-01T08:00:00.000Z',
  },
};

function setupMockRoutes(page: import('@playwright/test').Page) {
  let decided = false;
  return Promise.all([
    page.route('**/api/v1/site-assets', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ assets: {} }) }),
    ),
    page.route('**/api/v1/notifications?*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [
            {
              id: '00000000-0000-4000-8000-000000000701',
              channel: 'IN_APP',
              template: 'booking.approval_needed',
              payload: {},
              createdAt: '2030-10-01T08:00:00.000Z',
              readAt: null,
            },
          ],
          nextCursor: null,
        }),
      }),
    ),
    page.route('**/api/v1/approvals/inbox?*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: decided ? [] : [MOCK_INBOX_ITEM], nextCursor: null }),
      }),
    ),
    page.route('**/api/v1/approvals/*/decision', (route) => {
      decided = true;
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
    }),
  ]);
}

test.describe('Phase 3 Approver Inbox & Notification Bell E2E', () => {
  test('renders ApprovalDeck on /approver, supports Undo (Z) & Send now, and passes axe-core WCAG 2.2 AA', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await setupMockRoutes(page);

    await page.goto('/approver');
    await expect(page.getByRole('heading', { name: 'Approver Inbox' })).toBeVisible();
    await expect(page.getByText('Department Robotics Summit')).toBeVisible();
    await expect(page.getByTestId('notification-unread-badge')).toHaveText('1');

    const a11y = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag22aa']).analyze();
    expect(a11y.violations).toEqual([]);

    // Queue decision, test Undo (Z), then re-approve and Send now
    await page.getByRole('button', { name: /Approve \(A\)/i }).click();
    await expect(page.getByRole('button', { name: /Undo \(Z\)/i })).toBeVisible();
    await page.getByRole('button', { name: /Undo \(Z\)/i }).click();
    await expect(page.getByText('Department Robotics Summit')).toBeVisible();

    await page.getByRole('button', { name: /Approve \(A\)/i }).click();
    await page.getByRole('button', { name: /Send now/i }).click();
    await expect(page.getByText('All caught up')).toBeVisible();
  });

  test('renders mobile viewport (390x844) without horizontal overflow', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await setupMockRoutes(page);

    await page.goto('/approver');
    await expect(page.getByText('Department Robotics Summit')).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    expect(overflow).toBe(false);
  });
});
