import { describe, expect, it, vi } from 'vitest';
import { loadEnv } from '../../src/common/env';
import { ApiException } from '../../src/common/errors';
import {
  assertApproverCanDecide,
  cleanApprovalComment,
  nextStatusAfterFinalApproval,
} from '../../src/modules/approvals/approval-rules';
import { EnvEmailAdapter, EnvSmsAdapter } from '../../src/modules/notifications/notification-providers';
import { escapeHtml, renderEmailTemplate, safeAppUrl } from '../../src/modules/notifications/notifications-templates';

const TEST_ENV = loadEnv({
  NODE_ENV: 'test',
  PORT: '4000',
  APP_URL: 'https://stage.sjbit.edu.in',
  API_URL: 'https://api.sjbit.edu.in',
  DATABASE_URL: 'postgres://localhost/test',
  REDIS_URL: 'redis://localhost:6379',
  ALLOWED_EMAIL_DOMAIN: 'sjbit.edu.in',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
  QR_SIGNING_SECRET: 'c'.repeat(32),
  DATA_ENCRYPTION_KEY: 'd'.repeat(32),
  AUTH_DEV_STUB: 'true',
  EMAIL_PROVIDER_API_KEY: 're_test_key_123',
  SMS_API_KEY: 'msg91_test_key',
});

describe('Phase 3 approval rules (pure guards & transitions)', () => {
  it('blocks self-approval even when requester holds ADMIN role', () => {
    expect(() =>
      assertApproverCanDecide({
        actorId: 'u1',
        actorRole: 'ADMIN',
        assignedApproverId: 'u1',
        bookingRequesterId: 'u1',
        bookingStatus: 'UNDER_REVIEW',
        stepDecision: 'PENDING',
        stepOrder: 1,
        currentPendingStepOrder: 1,
        decision: 'APPROVED',
        comment: 'Self override',
      }),
    ).toThrow(ApiException);
  });

  it('rejects wrong approver, out-of-order steps, decided steps, and missing comments', () => {
    // Wrong approver
    expect(() =>
      assertApproverCanDecide({
        actorId: 'u-other',
        actorRole: 'FACULTY',
        assignedApproverId: 'u-faculty',
        bookingRequesterId: 'u-student',
        bookingStatus: 'UNDER_REVIEW',
        stepDecision: 'PENDING',
        stepOrder: 1,
        currentPendingStepOrder: 1,
        decision: 'APPROVED',
      }),
    ).toThrow(ApiException);

    // Out-of-order step
    expect(() =>
      assertApproverCanDecide({
        actorId: 'u-hod',
        actorRole: 'HOD',
        assignedApproverId: 'u-hod',
        bookingRequesterId: 'u-student',
        bookingStatus: 'UNDER_REVIEW',
        stepDecision: 'PENDING',
        stepOrder: 2,
        currentPendingStepOrder: 1,
        decision: 'APPROVED',
      }),
    ).toThrow(ApiException);

    // Reject without comment refused
    expect(() =>
      assertApproverCanDecide({
        actorId: 'u-faculty',
        actorRole: 'FACULTY',
        assignedApproverId: 'u-faculty',
        bookingRequesterId: 'u-student',
        bookingStatus: 'UNDER_REVIEW',
        stepDecision: 'PENDING',
        stepOrder: 1,
        currentPendingStepOrder: 1,
        decision: 'REJECTED',
        comment: '   ',
      }),
    ).toThrow(ApiException);

    // Admin override requires documented reason
    expect(() =>
      assertApproverCanDecide({
        actorId: 'u-admin',
        actorRole: 'ADMIN',
        assignedApproverId: 'u-faculty',
        bookingRequesterId: 'u-student',
        bookingStatus: 'UNDER_REVIEW',
        stepDecision: 'PENDING',
        stepOrder: 1,
        currentPendingStepOrder: 1,
        decision: 'APPROVED',
      }),
    ).toThrow(ApiException);

    // Admin override WITH comment succeeds
    expect(() =>
      assertApproverCanDecide({
        actorId: 'u-admin',
        actorRole: 'ADMIN',
        assignedApproverId: 'u-faculty',
        bookingRequesterId: 'u-student',
        bookingStatus: 'UNDER_REVIEW',
        stepDecision: 'PENDING',
        stepOrder: 1,
        currentPendingStepOrder: 1,
        decision: 'APPROVED',
        comment: 'Faculty unavailable on leave',
      }),
    ).not.toThrow();
  });

  it('computes CONFIRMED for zero-tariff bookings and PAYMENT_PENDING when money is due', () => {
    expect(nextStatusAfterFinalApproval({ pricePaise: 0, depositPaise: 0 })).toBe('CONFIRMED');
    expect(nextStatusAfterFinalApproval({ pricePaise: 150_000, depositPaise: 0 })).toBe('PAYMENT_PENDING');
    expect(nextStatusAfterFinalApproval({ pricePaise: 0, depositPaise: 50_000 })).toBe('PAYMENT_PENDING');
    expect(cleanApprovalComment('  Needs <script>bad</script> letter  ')).toBe('Needs scriptbad/script letter');
  });
});

describe('Phase 3 email templates & provider adapters', () => {
  it('HTML-escapes user inputs, uses K3 banner when set or text header when absent, and avoids 1-click GET approve links', () => {
    const withK3 = renderEmailTemplate({
      template: 'booking.approval_needed',
      appUrl: 'https://stage.sjbit.edu.in/',
      headerImageUrl: 'https://cdn.example.test/K3.webp?v=2',
      reference: 'SJB-2610-001001',
      venueName: 'Main <script>alert(1)</script> Auditorium',
      bookingTitle: 'Annual "Tech" Fest & Expo',
      bookingId: 'bk-1',
      timeRangeIst: '15 Oct 2030, 09:00–11:00 IST',
      stepOrder: 1,
      totalSteps: 3,
      comment: 'See <b>note</b>',
    });

    expect(withK3.html).toContain('https://cdn.example.test/K3.webp?v=2');
    expect(withK3.html).not.toContain('<script>');
    expect(withK3.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(withK3.html).toContain('https://stage.sjbit.edu.in/approver?bookingId=bk-1');
    expect(withK3.html).toContain('Action requires signing in');

    const textHeaderFallback = renderEmailTemplate({
      template: 'booking.confirmed',
      appUrl: 'https://stage.sjbit.edu.in',
      headerImageUrl: null,
      reference: 'SJB-2610-001002',
      venueName: 'CSE Seminar Hall',
      bookingTitle: 'AI Workshop',
      bookingId: 'bk-2',
      timeRangeIst: '16 Oct 2030, 10:00–12:00 IST',
    });

    expect(textHeaderFallback.html).toContain('SJBIT Venue Stage');
    expect(textHeaderFallback.html).toContain('Download QR Pass');
    expect(textHeaderFallback.html).toContain('Download Invoice PDF');
    expect(escapeHtml(`"a" & 'b' <c>`)).toBe('&quot;a&quot; &amp; &#39;b&#39; &lt;c&gt;');
    expect(safeAppUrl('https://stage.sjbit.edu.in/', 'approver')).toBe('https://stage.sjbit.edu.in/approver');
  });

  it('selects Resend email adapter and MSG91 SMS adapter from env cleanly', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ id: 'msg-123' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const email = new EnvEmailAdapter(TEST_ENV);
    const emailOut = await email.sendEmail({
      to: 'user@sjbit.edu.in',
      subject: 'Test',
      html: '<p>Hi</p>',
      text: 'Hi',
    });
    expect(emailOut.provider).toBe('resend');
    expect(emailOut.externalId).toBe('msg-123');

    const sms = new EnvSmsAdapter(TEST_ENV);
    const smsOut = await sms.sendSms({ toPhone: '+919876543210', body: 'Test SMS' });
    expect(smsOut.provider).toBe('msg91');
    vi.unstubAllGlobals();
  });
});
