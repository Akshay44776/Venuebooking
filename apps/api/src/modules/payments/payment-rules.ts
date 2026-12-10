import { createHmac, timingSafeEqual } from 'node:crypto';
import type { BookingStatus } from '@sjbit/shared';

export interface CancellationPolicyConfig {
  fullRefundHours: number;
  partialRefundHours: number;
  partialRefundPercent: number;
}

export const DEFAULT_CANCELLATION_POLICY: CancellationPolicyConfig = {
  // Placeholder SJBIT thresholds [CONFIRM] before live production launch.
  fullRefundHours: 48,
  partialRefundHours: 12,
  partialRefundPercent: 50,
};

export interface RefundPreviewResult {
  allowed: boolean;
  refundPaise: number;
  depositRefundPaise: number;
  policyNote: string;
}

function safeHexEqual(actualHex: string, expectedHex: string): boolean {
  if (!actualHex || !expectedHex || actualHex.length !== expectedHex.length) return false;
  try {
    const a = Buffer.from(actualHex.toLowerCase(), 'utf8');
    const b = Buffer.from(expectedHex.toLowerCase(), 'utf8');
    return a.length === b.length && timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

/** Verifies Razorpay Checkout signature: HMAC-SHA256("${orderId}|${paymentId}", keySecret). */
export function verifyRazorpayCheckoutSignature(input: {
  orderId: string;
  paymentId: string;
  signature: string;
  keySecret: string;
}): boolean {
  if (!input.keySecret || !input.signature) return false;
  const expected = createHmac('sha256', input.keySecret)
    .update(`${input.orderId}|${input.paymentId}`)
    .digest('hex');
  return safeHexEqual(input.signature, expected);
}

/** Verifies Razorpay Webhook signature on exact raw request bytes. */
export function verifyRazorpayWebhookSignature(input: {
  rawBody: Buffer | string;
  signature: string;
  webhookSecret: string;
}): boolean {
  if (!input.webhookSecret || !input.signature) return false;
  const payload = typeof input.rawBody === 'string' ? Buffer.from(input.rawBody, 'utf8') : input.rawBody;
  if (payload.length === 0) return false;
  const expected = createHmac('sha256', input.webhookSecret).update(payload).digest('hex');
  return safeHexEqual(input.signature, expected);
}

const CANCELLABLE_STATUSES = new Set<BookingStatus>([
  'SUBMITTED',
  'UNDER_REVIEW',
  'CHANGES_REQUESTED',
  'APPROVED',
  'PAYMENT_PENDING',
  'CONFIRMED',
]);

/**
 * Pure server-side cancellation & refund policy engine (integer paise).
 * Security deposit is accounted separately and refunded in full unless booking already rejected/forfeited cleanly.
 */
export function computeCancellationRefund(
  input: {
    bookingStatus: BookingStatus;
    startIso: string;
    feeCapturedPaise: number;
    feeRefundedPaise: number;
    depositCapturedPaise: number;
    depositRefundedPaise: number;
    policy?: CancellationPolicyConfig;
  },
  nowMs = Date.now(),
): RefundPreviewResult {
  if (!CANCELLABLE_STATUSES.has(input.bookingStatus)) {
    return {
      allowed: false,
      refundPaise: 0,
      depositRefundPaise: 0,
      policyNote: `Bookings in ${input.bookingStatus} state cannot be cancelled.`,
    };
  }

  const startMs = Date.parse(input.startIso);
  const hoursUntilStart = Number.isFinite(startMs) ? (startMs - nowMs) / 3_600_000 : 0;
  if (hoursUntilStart <= 0) {
    return {
      allowed: false,
      refundPaise: 0,
      depositRefundPaise: 0,
      policyNote: 'Events that have already started cannot be cancelled online.',
    };
  }

  const policy = input.policy ?? DEFAULT_CANCELLATION_POLICY;
  const remainingFee = Math.max(0, input.feeCapturedPaise - input.feeRefundedPaise);
  const remainingDeposit = Math.max(0, input.depositCapturedPaise - input.depositRefundedPaise);

  if (hoursUntilStart >= policy.fullRefundHours) {
    return {
      allowed: true,
      refundPaise: remainingFee,
      depositRefundPaise: remainingDeposit,
      policyNote: `Full refund (>= ${policy.fullRefundHours}h before event start) [CONFIRM].`,
    };
  }

  if (hoursUntilStart >= policy.partialRefundHours) {
    const partialFee = Math.floor((remainingFee * policy.partialRefundPercent) / 100);
    return {
      allowed: true,
      refundPaise: partialFee,
      depositRefundPaise: remainingDeposit,
      policyNote: `${policy.partialRefundPercent}% fee refund (${policy.partialRefundHours}h–${policy.fullRefundHours}h window; deposit refunded separately) [CONFIRM].`,
    };
  }

  return {
    allowed: true,
    refundPaise: 0,
    depositRefundPaise: remainingDeposit,
    policyNote: `No hire-fee refund (< ${policy.partialRefundHours}h before start; refundable deposit returned separately) [CONFIRM].`,
  };
}

/** Formats sequential integer into an audit-friendly invoice number e.g. INV-2610-000042. */
export function formatInvoiceNumber(seqValue: number, nowDate = new Date()): string {
  const yy = String(nowDate.getUTCFullYear()).slice(-2);
  const mm = String(nowDate.getUTCMonth() + 1).padStart(2, '0');
  return `INV-${yy}${mm}-${String(Math.max(1, seqValue)).padStart(6, '0')}`;
}
