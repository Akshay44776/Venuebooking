import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { loadEnv } from '../../src/common/env';
import { generateInvoicePdfBytes, generateTicketPdfBytes } from '../../src/jobs/pdf/pdf.service';
import {
  computeCancellationRefund,
  formatInvoiceNumber,
  verifyRazorpayCheckoutSignature,
  verifyRazorpayWebhookSignature,
} from '../../src/modules/payments/payment-rules';
import { EnvRazorpayGateway } from '../../src/modules/payments/razorpay.gateway';
import {
  buildIcsContent,
  createSignedQrToken,
  verifySignedQrToken,
} from '../../src/modules/tickets/tickets-rules';

describe('Phase 4 payment rules, HMAC signatures & ticket generators', () => {
  it('verifies checkout and raw-body webhook HMAC SHA-256 signatures in constant time', () => {
    const keySecret = 'rzp_test_secret_123';
    const orderId = 'order_Test123';
    const paymentId = 'pay_Test456';
    const sig = createHmac('sha256', keySecret).update(`${orderId}|${paymentId}`).digest('hex');

    expect(verifyRazorpayCheckoutSignature({ orderId, paymentId, signature: sig, keySecret })).toBe(true);
    expect(verifyRazorpayCheckoutSignature({ orderId, paymentId, signature: '0'.repeat(64), keySecret })).toBe(false);

    const webhookSecret = 'whsec_test_789';
    const raw = Buffer.from('{"event":"payment.captured"}', 'utf8');
    const whSig = createHmac('sha256', webhookSecret).update(raw).digest('hex');
    expect(verifyRazorpayWebhookSignature({ rawBody: raw, signature: whSig, webhookSecret })).toBe(true);
    expect(verifyRazorpayWebhookSignature({ rawBody: Buffer.from('{"event":"tampered"}'), signature: whSig, webhookSecret })).toBe(false);
  });

  it('refuses live Razorpay keys in non-production environments', () => {
    const liveEnv = loadEnv({
      NODE_ENV: 'development',
      PORT: '4000',
      APP_URL: 'http://localhost:3000',
      API_URL: 'http://localhost:4000',
      DATABASE_URL: 'postgres://localhost/test',
      REDIS_URL: 'redis://localhost:6379',
      ALLOWED_EMAIL_DOMAIN: 'sjbit.edu.in',
      JWT_ACCESS_SECRET: 'a'.repeat(32),
      JWT_REFRESH_SECRET: 'b'.repeat(32),
      QR_SIGNING_SECRET: 'c'.repeat(32),
      DATA_ENCRYPTION_KEY: 'd'.repeat(32),
      AUTH_DEV_STUB: 'true',
      RAZORPAY_KEY_ID: 'rzp_live_forbidden123',
      RAZORPAY_KEY_SECRET: 'secret',
    });
    expect(() => new EnvRazorpayGateway(liveEnv)).toThrow(/Refusing live Razorpay key/);
  });

  it('computes cancellation refund windows & separates security deposits', () => {
    const now = Date.UTC(2030, 5, 1, 10, 0, 0);

    // 72h out -> full fee + full deposit
    const full = computeCancellationRefund(
      {
        bookingStatus: 'CONFIRMED',
        startIso: new Date(now + 72 * 3_600_000).toISOString(),
        feeCapturedPaise: 200_000,
        feeRefundedPaise: 0,
        depositCapturedPaise: 50_000,
        depositRefundedPaise: 0,
      },
      now,
    );
    expect(full.allowed).toBe(true);
    expect(full.refundPaise).toBe(200_000);
    expect(full.depositRefundPaise).toBe(50_000);

    // 24h out (between 12h and 48h) -> 50% fee + 100% deposit
    const partial = computeCancellationRefund(
      {
        bookingStatus: 'CONFIRMED',
        startIso: new Date(now + 24 * 3_600_000).toISOString(),
        feeCapturedPaise: 200_000,
        feeRefundedPaise: 0,
        depositCapturedPaise: 50_000,
        depositRefundedPaise: 0,
      },
      now,
    );
    expect(partial.allowed).toBe(true);
    expect(partial.refundPaise).toBe(100_000);
    expect(partial.depositRefundPaise).toBe(50_000);

    // 4h out (< 12h) -> 0 fee refund + 100% deposit returned separately
    const none = computeCancellationRefund(
      {
        bookingStatus: 'CONFIRMED',
        startIso: new Date(now + 4 * 3_600_000).toISOString(),
        feeCapturedPaise: 200_000,
        feeRefundedPaise: 0,
        depositCapturedPaise: 50_000,
        depositRefundedPaise: 0,
      },
      now,
    );
    expect(none.allowed).toBe(true);
    expect(none.refundPaise).toBe(0);
    expect(none.depositRefundPaise).toBe(50_000);

    // Past start -> disallowed
    expect(
      computeCancellationRefund(
        {
          bookingStatus: 'CONFIRMED',
          startIso: new Date(now - 60_000).toISOString(),
          feeCapturedPaise: 200_000,
          feeRefundedPaise: 0,
          depositCapturedPaise: 0,
          depositRefundedPaise: 0,
        },
        now,
      ).allowed,
    ).toBe(false);

    expect(formatInvoiceNumber(42, new Date('2030-10-01T00:00:00.000Z'))).toBe('INV-3010-000042');
  });

  it('signs/verifies PII-free QR tokens and builds valid PDF ticket, PDF invoice, and ICS bytes', async () => {
    const token = createSignedQrToken(
      {
        bookingId: 'bk-1',
        venueId: 'vn-1',
        reference: 'SJB-3010-001001',
        startIso: '2030-10-15T04:30:00.000Z',
        endIso: '2030-10-15T06:30:00.000Z',
      },
      'qr_secret_12345',
    );
    expect(token).not.toContain('@');
    expect(verifySignedQrToken(token, 'qr_secret_12345')?.ref).toBe('SJB-3010-001001');
    expect(verifySignedQrToken(`${token}x`, 'qr_secret_12345')).toBeNull();

    const ticketPdf = await generateTicketPdfBytes({
      reference: 'SJB-3010-001001',
      title: 'Tech Fest',
      venueName: 'Main Auditorium',
      startIso: '2030-10-15T04:30:00.000Z',
      endIso: '2030-10-15T06:30:00.000Z',
      qrToken: token,
    });
    expect(ticketPdf.subarray(0, 5).toString('utf8')).toBe('%PDF-');

    const invoicePdf = await generateInvoicePdfBytes({
      invoiceNumber: 'INV-3010-000001',
      reference: 'SJB-3010-001001',
      title: 'Tech Fest',
      venueName: 'Main Auditorium',
      startIso: '2030-10-15T04:30:00.000Z',
      endIso: '2030-10-15T06:30:00.000Z',
      totalPaise: 250_000,
      paidPaise: 250_000,
      gstPercent: 18,
      gstin: '29AAATS0000A1Z5',
      groupCount: 1,
    });
    expect(invoicePdf.subarray(0, 5).toString('utf8')).toBe('%PDF-');

    const ics = buildIcsContent({
      bookingId: 'bk-1',
      reference: 'SJB-3010-001001',
      title: 'Tech Fest',
      venueName: 'Main Auditorium',
      startIso: '2030-10-15T04:30:00.000Z',
      endIso: '2030-10-15T06:30:00.000Z',
    });
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('SJB-3010-001001');
  });
});
