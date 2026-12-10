/** Phase 3 (approvals, notifications) and Phase 4 (payments, tickets, check-in). */
import { z } from 'zod';
import { BOOKING_STATUSES, NOTIFICATION_CHANNELS, PAYMENT_KINDS, PAYMENT_STATUSES } from '../enums';
import { Id, Instant, PageQuery, Paise } from './common';
import { BookingSchema } from './booking';

export const ApprovalItem = z.object({
  id: Id, stepOrder: z.int(), totalSteps: z.int(), booking: BookingSchema, venueName: z.string(),
  requesterName: z.string(), requestedAt: Instant,
});
export const InboxQuery = PageQuery;
export const DecisionBody = z
  .strictObject({ decision: z.enum(['APPROVED', 'REJECTED', 'CHANGES']), comment: z.string().max(2000).optional() })
  .refine((b) => b.decision === 'APPROVED' || !!b.comment?.trim(), { message: 'comment is required', path: ['comment'] });

export const NotificationSchema = z.object({
  id: Id, channel: z.enum(NOTIFICATION_CHANNELS), template: z.string(), payload: z.record(z.string(), z.unknown()),
  createdAt: Instant, readAt: Instant.nullable(),
});
export const PushSubscribeBody = z.strictObject({ endpoint: z.url().max(1000), keys: z.strictObject({ p256dh: z.string(), auth: z.string() }) });

/** Amount is decided by the server from the booking. */
export const PaymentOrderBody = z.strictObject({ bookingId: Id, kind: z.enum(PAYMENT_KINDS) });
export const PaymentOrderResponse = z.object({ orderId: z.string(), amountPaise: Paise, currency: z.literal('INR'), keyId: z.string() });
export const PaymentVerifyBody = z.strictObject({ razorpayOrderId: z.string(), razorpayPaymentId: z.string(), razorpaySignature: z.string() });
export const PaymentVerifyResponse = z.object({ status: z.enum(PAYMENT_STATUSES), bookingStatus: z.enum(BOOKING_STATUSES) });
/** Signature is verified on the RAW body before this shape is parsed. */
export const RazorpayWebhookBody = z.looseObject({ event: z.string(), payload: z.record(z.string(), z.unknown()) });

export const CancelPreview = z.object({ allowed: z.boolean(), refundPaise: Paise, depositRefundPaise: Paise, policyNote: z.string() });
export const CancelBody = z.strictObject({ reason: z.string().max(1000) });
export const NoShowBody = z.strictObject({ note: z.string().max(1000).optional() });
export const ScanBody = z.strictObject({ token: z.string().min(10).max(2000) });
export const ScanResponse = z.object({ result: z.enum(['ADMITTED', 'ALREADY_CHECKED_IN', 'INVALID', 'WRONG_TIME']), bookingReference: z.string().nullable() });
export const RefundBody = z.strictObject({ paymentId: Id, amountPaise: z.int().positive(), reason: z.string().min(3).max(500) });
export const RefundResponse = z.object({ id: Id, status: z.enum(['PENDING', 'PROCESSED', 'FAILED']) });
