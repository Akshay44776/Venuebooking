/** Phase 6: dashboard, reports, audit log, configuration, feedback. */
import { z } from 'zod';
import { DateOnly, Email, Id, Instant, PageQuery, Paise } from './common';

export const ReportQuery = z.strictObject({ from: DateOnly, to: DateOnly, venueId: Id.optional(), format: z.enum(['json', 'csv']).default('json') });
export const DashboardResponse = z.object({ pendingApprovals: z.int(), todaysBookings: z.int(), revenueThisMonthPaise: Paise, failedJobs: z.int() });
export const UtilisationReport = z.object({ rows: z.array(z.object({ venueId: Id, venueName: z.string(), bookedMinutes: z.int(), openMinutes: z.int() })) });
export const RevenueReport = z.object({ rows: z.array(z.object({ month: z.string(), capturedPaise: Paise, refundedPaise: Paise })) });
export const AuditQuery = PageQuery.extend({ entityType: z.string().max(60).optional(), entityId: z.string().max(80).optional(), actorId: Id.optional() });
export const AuditEntry = z.object({
  id: z.string(), actorId: Id.nullable(), action: z.string(), entityType: z.string(), entityId: z.string(),
  before: z.unknown(), after: z.unknown(), createdAt: Instant,
});
export const FailedJob = z.object({ id: z.string(), queue: z.string(), name: z.string(), reason: z.string(), attempts: z.int(), failedAt: Instant });

export const ExternalApproverBody = z.strictObject({ email: Email, venueId: Id.nullable(), expiresAt: Instant });
export const ExternalApprover = ExternalApproverBody.extend({ id: Id });

export const PricingRuleBody = z.strictObject({
  venueId: Id,
  appliesTo: z.enum(['INTERNAL', 'EXTERNAL']),
  dayType: z.enum(['ANY', 'WEEKDAY', 'WEEKEND', 'HOLIDAY']),
  unit: z.enum(['HOUR', 'SESSION']),
  amountPaise: Paise,
  addonCode: z.string().max(60).nullable(),
  validFrom: DateOnly,
  validTo: DateOnly.nullable(),
});
export const PricingRule = PricingRuleBody.extend({ id: Id });

export const BlackoutBody = z.strictObject({ venueId: Id.nullable(), startsAt: Instant, endsAt: Instant, reason: z.string().max(300) });
export const Blackout = BlackoutBody.extend({ id: Id });

export const SettingBody = z.strictObject({ key: z.string().regex(/^[a-z0-9_.-]+$/).max(100), value: z.json() });
export const SettingValueBody = z.strictObject({ value: z.json() });
export const KeyParams = z.strictObject({ key: z.string().max(100) });
export const Setting = z.object({ key: z.string(), value: z.unknown(), updatedAt: Instant });

export const FeedbackBody = z.strictObject({ bookingId: Id, rating: z.int().min(1).max(5), comment: z.string().max(2000).optional() });
export const DamageReportBody = z.strictObject({ bookingId: Id, description: z.string().min(3).max(4000), photoKeys: z.array(z.string().max(500)).max(10).default([]) });
export const Created = z.object({ id: Id });
