// Shared enums. These mirror the Postgres enum types in apps/api/prisma/migrations/0001_init.
// A test in apps/api/test/db keeps the two in sync: change both or neither.

export const USER_ROLES = [
  'STUDENT', 'CLUB_LEAD', 'FACULTY', 'HOD', 'VENUE_MANAGER', 'ADMIN', 'SUPER_ADMIN',
] as const;
export type UserRole = (typeof USER_ROLES)[number];

/** Roles an ADMIN assigns; nobody can self-select these. */
export const STAFF_ROLES = ['FACULTY', 'HOD', 'VENUE_MANAGER', 'ADMIN', 'SUPER_ADMIN'] as const satisfies readonly UserRole[];

export const VENUE_TYPES = [
  'AUDITORIUM', 'SEMINAR_HALL', 'SPORTS_HALL', 'MEETING_ROOM', 'LAB', 'OUTDOOR', 'OTHER',
] as const;
export type VenueType = (typeof VENUE_TYPES)[number];

/** Venue type -> placeholder asset slot (see slots registry). */
export const VENUE_TYPE_PLACEHOLDER_SLOT: Record<VenueType, string> = {
  AUDITORIUM: 'J5-auditorium',
  SEMINAR_HALL: 'J5-seminar',
  SPORTS_HALL: 'J5-sports',
  MEETING_ROOM: 'J5-board',
  LAB: 'J5-lab',
  OUTDOOR: 'J5-grounds',
  OTHER: 'J5-generic',
};

export const BOOKING_STATUSES = [
  'DRAFT', 'HELD', 'SUBMITTED', 'UNDER_REVIEW', 'CHANGES_REQUESTED', 'APPROVED', 'PAYMENT_PENDING',
  'CONFIRMED', 'COMPLETED', 'REJECTED', 'EXPIRED', 'CANCELLED', 'NO_SHOW',
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

/**
 * A slot is blocked while the booking is in one of these statuses. This list is used by the
 * Postgres EXCLUDE constraint `bookings_no_overlap` (migration 0002) - keep them identical.
 */
export const BLOCKING_STATUSES = [
  'HELD', 'SUBMITTED', 'UNDER_REVIEW', 'CHANGES_REQUESTED', 'APPROVED', 'PAYMENT_PENDING', 'CONFIRMED',
] as const satisfies readonly BookingStatus[];

export const isBlockingStatus = (s: BookingStatus): boolean =>
  (BLOCKING_STATUSES as readonly string[]).includes(s);

export const MEDIA_KINDS = ['PHOTO', 'PANORAMA', 'MODEL'] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];

export const APPROVAL_DECISIONS = ['PENDING', 'APPROVED', 'REJECTED', 'CHANGES'] as const;
export type ApprovalDecision = (typeof APPROVAL_DECISIONS)[number];

export const PAYMENT_KINDS = ['FEE', 'DEPOSIT'] as const;
export type PaymentKind = (typeof PAYMENT_KINDS)[number];

export const PAYMENT_STATUSES = [
  'CREATED', 'AUTHORIZED', 'CAPTURED', 'FAILED', 'PARTIALLY_REFUNDED', 'REFUNDED',
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const SCAN_STATUSES = ['PENDING', 'CLEAN', 'INFECTED', 'FAILED'] as const;
export type ScanStatus = (typeof SCAN_STATUSES)[number];

export const NOTIFICATION_CHANNELS = ['EMAIL', 'SMS', 'PUSH', 'IN_APP'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];
