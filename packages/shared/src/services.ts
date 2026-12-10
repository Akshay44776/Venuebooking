/**
 * Interfaces between phases. Phase 0 ships mock implementations in apps/api/src/common/mocks;
 * the owning phase replaces the provider bound to each token.
 */
import type { NotificationChannel, PaymentKind, PaymentStatus } from './enums';
import type { DomainEventType } from './events';
import type { PriceEstimate } from './schemas/booking';

export interface PricingService {
  estimate(input: { venueId: string; start: string; end: string; addons?: { code: string; quantity: number }[] }): Promise<PriceEstimate>;
}

export interface NotificationService {
  send(input: { userId: string; channel: NotificationChannel; template: string; payload: Record<string, unknown> }): Promise<void>;
}

export interface StorageService {
  presignUpload(input: { bucket: 'private' | 'public'; key: string; mime: string; maxBytes: number }): Promise<{ uploadUrl: string; fields: Record<string, string>; expiresAt: string }>;
  signedReadUrl(key: string, ttlSeconds: number): Promise<string>;
  publicUrl(key: string, version?: string | number): string;
  remove(bucket: 'private' | 'public', key: string): Promise<void>;
}

export interface PaymentStatusReader {
  forBooking(bookingId: string): Promise<{ kind: PaymentKind; status: PaymentStatus; amountPaise: number }[]>;
}

/** Nest injection tokens. */
export const PRICING_SERVICE = 'PricingService';
export const NOTIFICATION_SERVICE = 'NotificationService';
export const STORAGE_SERVICE = 'StorageService';
export const PAYMENT_STATUS_READER = 'PaymentStatusReader';

/** BullMQ queue names. Job processors live in apps/api/src/jobs/<name> (owned by phases). */
export const QUEUES = {
  domainEvents: 'domain-events',
  expiry: 'expiry',
  antivirus: 'antivirus',
  notifications: 'notifications',
  reminders: 'reminders',
  reconciliation: 'reconciliation',
  pdf: 'pdf',
  attendance: 'attendance',
  approvals: 'approvals',
  payments: 'payments',
  waitlist: 'waitlist',
} as const;
export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

/** The outbox relay copies each event to every queue listed, so consumers never compete for it. */
export const EVENT_ROUTES: Record<DomainEventType, readonly QueueName[]> = {
  'booking.submitted': ['notifications', 'approvals'],
  'booking.approval_needed': ['notifications'],
  'booking.approved': ['notifications', 'payments'],
  'booking.rejected': ['notifications'],
  'booking.changes_requested': ['notifications'],
  'booking.confirmed': ['notifications', 'pdf'],
  'booking.cancelled': ['notifications', 'payments'],
  'booking.expired': ['notifications'],
  'payment.captured': ['notifications', 'pdf'],
  'payment.failed': ['notifications'],
  'refund.processed': ['notifications'],
  'slot.released': ['waitlist'],
};
