/**
 * THE endpoint contract. The API stubs, the OpenAPI document and the typed web client are all
 * derived from this one object, and tests check that the API serves exactly these routes.
 * All paths are under /api/v1. All writes accept an Idempotency-Key header.
 */
import { z } from 'zod';
import { USER_ROLES, type UserRole } from './enums';
import * as A from './schemas/admin';
import * as B from './schemas/booking';
import * as C from './schemas/catalog';
import { Binary, IdParams, Ok, PageQuery, page } from './schemas/common';
import * as W from './schemas/workflow';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export interface EndpointDef {
  method: HttpMethod;
  path: string;
  /** Phase that implements it. */
  owner: 1 | 2 | 3 | 4 | 6;
  access: 'public' | readonly UserRole[];
  /** Record-level rule the handler MUST enforce in addition to the role guard. */
  ownership?: string;
  params?: z.ZodType;
  query?: z.ZodType;
  body?: z.ZodType;
  response: z.ZodType;
}

const ANY = USER_ROLES;
const ADMINS = ['ADMIN', 'SUPER_ADMIN'] as const;
const APPROVERS = ['FACULTY', 'HOD', 'VENUE_MANAGER', 'ADMIN', 'SUPER_ADMIN'] as const;
const GATE = ['VENUE_MANAGER', 'ADMIN', 'SUPER_ADMIN'] as const;
const OWN = 'requester, sponsor, an approver of the venue, or an admin';

const ep = <const E extends EndpointDef>(e: E): E => e;

export const ENDPOINTS = {
  // ---- Phase 1
  'siteAssets.manifest': ep({ method: 'GET', path: '/site-assets', owner: 1, access: 'public', response: C.SiteAssetManifest }),
  'media.presign': ep({ method: 'POST', path: '/admin/media/presign', owner: 1, access: ADMINS, body: C.MediaPresignBody, response: C.PresignResponse }),
  'media.finalize': ep({ method: 'POST', path: '/admin/media/finalize', owner: 1, access: ADMINS, body: C.MediaFinalizeBody, response: C.MediaFinalizeResponse }),
  'siteAssets.put': ep({ method: 'PUT', path: '/admin/site-assets/:slot', owner: 1, access: ADMINS, params: C.SlotParams, body: C.SiteAssetPutBody, response: C.SiteAssetEntry }),
  'siteAssets.delete': ep({ method: 'DELETE', path: '/admin/site-assets/:slot', owner: 1, access: ADMINS, params: C.SlotParams, response: Ok }),
  'venueMedia.create': ep({ method: 'POST', path: '/admin/venues/:id/media', owner: 1, access: ADMINS, params: IdParams, body: C.VenueMediaCreateBody, response: C.VenueMediaSchema }),
  'venueMedia.update': ep({ method: 'PATCH', path: '/admin/venues/:id/media', owner: 1, access: ADMINS, params: IdParams, body: C.VenueMediaUpdateBody, response: C.VenueMediaSchema }),
  'venueMedia.delete': ep({ method: 'DELETE', path: '/admin/venues/:id/media', owner: 1, access: ADMINS, params: IdParams, query: C.VenueMediaDeleteQuery, response: Ok }),
  'auth.googleStart': ep({ method: 'GET', path: '/auth/google/start', owner: 1, access: 'public', query: C.OAuthStartQuery, response: Binary }),
  'auth.googleCallback': ep({ method: 'GET', path: '/auth/google/callback', owner: 1, access: 'public', query: C.OAuthCallbackQuery, response: Binary }),
  'auth.refresh': ep({ method: 'POST', path: '/auth/refresh', owner: 1, access: 'public', ownership: 'valid refresh cookie', response: Ok }),
  'auth.logout': ep({ method: 'POST', path: '/auth/logout', owner: 1, access: ANY, response: Ok }),
  'auth.twoFactorSetup': ep({ method: 'POST', path: '/auth/2fa/setup', owner: 1, access: ANY, response: C.TwoFactorSetupResponse }),
  'auth.twoFactorVerify': ep({ method: 'POST', path: '/auth/2fa/verify', owner: 1, access: ANY, body: C.TwoFactorVerifyBody, response: Ok }),
  'me.get': ep({ method: 'GET', path: '/me', owner: 1, access: ANY, response: C.UserSchema }),
  'venues.list': ep({ method: 'GET', path: '/venues', owner: 1, access: 'public', query: C.VenueListQuery, response: page(C.VenueSummary) }),
  'venues.get': ep({ method: 'GET', path: '/venues/:slug', owner: 1, access: 'public', params: C.SlugParams, response: C.VenueDetail }),
  'adminVenues.create': ep({ method: 'POST', path: '/admin/venues', owner: 1, access: ADMINS, body: C.VenueCreateBody, response: C.VenueDetail }),
  'adminVenues.update': ep({ method: 'PATCH', path: '/admin/venues/:id', owner: 1, access: ADMINS, params: IdParams, body: C.VenueUpdateBody, response: C.VenueDetail }),
  'adminVenues.delete': ep({ method: 'DELETE', path: '/admin/venues/:id', owner: 1, access: ADMINS, params: IdParams, response: Ok }),
  'adminUsers.list': ep({ method: 'GET', path: '/admin/users', owner: 1, access: ADMINS, query: C.UserListQuery, response: page(C.UserSchema) }),
  'adminUsers.update': ep({ method: 'PATCH', path: '/admin/users/:id', owner: 1, access: ADMINS, params: IdParams, body: C.UserUpdateBody, response: C.UserSchema }),

  // ---- Phase 2
  'availability.get': ep({ method: 'GET', path: '/venues/:id/availability', owner: 2, access: ANY, params: IdParams, query: B.AvailabilityQuery, response: B.AvailabilityResponse }),
  'pricing.estimate': ep({ method: 'GET', path: '/pricing/estimate', owner: 2, access: ANY, query: B.PricingQuery, response: B.PriceEstimate }),
  'events.stream': ep({ method: 'GET', path: '/events', owner: 2, access: ANY, response: B.SlotStreamEvent }),
  'bookings.list': ep({ method: 'GET', path: '/bookings', owner: 2, access: ANY, ownership: 'only own bookings unless admin', query: B.BookingListQuery, response: page(B.BookingSchema) }),
  'bookings.get': ep({ method: 'GET', path: '/bookings/:id', owner: 2, access: ANY, ownership: OWN, params: IdParams, response: B.BookingSchema }),
  'bookings.hold': ep({ method: 'POST', path: '/bookings/hold', owner: 2, access: ANY, body: B.HoldBody, response: B.HoldResponse }),
  'bookings.create': ep({ method: 'POST', path: '/bookings', owner: 2, access: ANY, ownership: 'holder of the hold', body: B.BookingCreateBody, response: B.BookingSchema }),
  'bookings.update': ep({ method: 'PATCH', path: '/bookings/:id', owner: 2, access: ANY, ownership: 'requester', params: IdParams, body: B.BookingUpdateBody, response: B.BookingSchema }),
  'bookings.reschedule': ep({ method: 'POST', path: '/bookings/:id/reschedule', owner: 2, access: ANY, ownership: 'requester', params: IdParams, body: B.RescheduleBody, response: B.BookingSchema }),
  'documents.presign': ep({ method: 'POST', path: '/bookings/:id/documents/presign', owner: 2, access: ANY, ownership: 'requester', params: IdParams, body: B.DocumentPresignBody, response: C.PresignResponse }),
  'bookings.releaseHold': ep({ method: 'DELETE', path: '/bookings/hold/:id', owner: 2, access: ANY, ownership: 'holder of the hold', params: IdParams, response: Ok }),
  'waitlist.join': ep({ method: 'POST', path: '/waitlist', owner: 2, access: ANY, body: B.WaitlistBody, response: B.WaitlistEntry }),
  'waitlist.leave': ep({ method: 'DELETE', path: '/waitlist/:id', owner: 2, access: ANY, ownership: 'own entry', params: IdParams, response: Ok }),

  // ---- Phase 3
  'approvals.inbox': ep({ method: 'GET', path: '/approvals/inbox', owner: 3, access: APPROVERS, ownership: 'only steps assigned to the caller', query: W.InboxQuery, response: page(W.ApprovalItem) }),
  'approvals.decide': ep({ method: 'POST', path: '/approvals/:id/decision', owner: 3, access: APPROVERS, ownership: 'assigned approver; never the requester', params: IdParams, body: W.DecisionBody, response: Ok }),
  'notifications.list': ep({ method: 'GET', path: '/notifications', owner: 3, access: ANY, ownership: 'own only', query: PageQuery, response: page(W.NotificationSchema) }),
  'notifications.read': ep({ method: 'POST', path: '/notifications/:id/read', owner: 3, access: ANY, ownership: 'own only', params: IdParams, response: Ok }),
  'push.subscribe': ep({ method: 'POST', path: '/push/subscribe', owner: 3, access: ANY, body: W.PushSubscribeBody, response: Ok }),

  // ---- Phase 4
  'bookings.cancelPreview': ep({ method: 'GET', path: '/bookings/:id/cancel-preview', owner: 4, access: ANY, ownership: 'requester or admin', params: IdParams, response: W.CancelPreview }),
  'bookings.cancel': ep({ method: 'POST', path: '/bookings/:id/cancel', owner: 4, access: ANY, ownership: 'requester or admin', params: IdParams, body: W.CancelBody, response: Ok }),
  'bookings.noShow': ep({ method: 'POST', path: '/bookings/:id/no-show', owner: 4, access: GATE, ownership: 'manager of the venue or admin', params: IdParams, body: W.NoShowBody, response: Ok }),
  'payments.order': ep({ method: 'POST', path: '/payments/order', owner: 4, access: ANY, ownership: 'requester', body: W.PaymentOrderBody, response: W.PaymentOrderResponse }),
  'payments.verify': ep({ method: 'POST', path: '/payments/verify', owner: 4, access: ANY, ownership: 'requester', body: W.PaymentVerifyBody, response: W.PaymentVerifyResponse }),
  'webhooks.razorpay': ep({ method: 'POST', path: '/webhooks/razorpay', owner: 4, access: 'public', ownership: 'valid X-Razorpay-Signature', body: W.RazorpayWebhookBody, response: Ok }),
  'checkin.scan': ep({ method: 'POST', path: '/checkin/scan', owner: 4, access: GATE, ownership: 'manager of the venue or admin', body: W.ScanBody, response: W.ScanResponse }),
  'refunds.create': ep({ method: 'POST', path: '/admin/refunds', owner: 4, access: ADMINS, body: W.RefundBody, response: W.RefundResponse }),
  'tickets.pdf': ep({ method: 'GET', path: '/bookings/:id/ticket.pdf', owner: 4, access: ANY, ownership: 'requester or admin', params: IdParams, response: Binary }),
  'tickets.invoice': ep({ method: 'GET', path: '/bookings/:id/invoice.pdf', owner: 4, access: ANY, ownership: 'requester or admin', params: IdParams, response: Binary }),
  'tickets.ics': ep({ method: 'GET', path: '/bookings/:id/ics', owner: 4, access: ANY, ownership: OWN, params: IdParams, response: Binary }),

  // ---- Phase 6
  'admin.dashboard': ep({ method: 'GET', path: '/admin/dashboard', owner: 6, access: ADMINS, response: A.DashboardResponse }),
  'reports.utilisation': ep({ method: 'GET', path: '/admin/reports/utilisation', owner: 6, access: ADMINS, query: A.ReportQuery, response: A.UtilisationReport }),
  'reports.revenue': ep({ method: 'GET', path: '/admin/reports/revenue', owner: 6, access: ADMINS, query: A.ReportQuery, response: A.RevenueReport }),
  'admin.auditLog': ep({ method: 'GET', path: '/admin/audit-log', owner: 6, access: ADMINS, query: A.AuditQuery, response: page(A.AuditEntry) }),
  'admin.failedJobs': ep({ method: 'GET', path: '/admin/failed-jobs', owner: 6, access: ADMINS, query: PageQuery, response: page(A.FailedJob) }),
  'externalApprovers.list': ep({ method: 'GET', path: '/admin/external-approvers', owner: 6, access: ADMINS, query: PageQuery, response: page(A.ExternalApprover) }),
  'externalApprovers.create': ep({ method: 'POST', path: '/admin/external-approvers', owner: 6, access: ADMINS, body: A.ExternalApproverBody, response: A.ExternalApprover }),
  'externalApprovers.update': ep({ method: 'PATCH', path: '/admin/external-approvers/:id', owner: 6, access: ADMINS, params: IdParams, body: A.ExternalApproverBody.partial(), response: A.ExternalApprover }),
  'externalApprovers.delete': ep({ method: 'DELETE', path: '/admin/external-approvers/:id', owner: 6, access: ADMINS, params: IdParams, response: Ok }),
  'pricingRules.list': ep({ method: 'GET', path: '/admin/pricing', owner: 6, access: ADMINS, query: PageQuery, response: page(A.PricingRule) }),
  'pricingRules.create': ep({ method: 'POST', path: '/admin/pricing', owner: 6, access: ADMINS, body: A.PricingRuleBody, response: A.PricingRule }),
  'pricingRules.update': ep({ method: 'PATCH', path: '/admin/pricing/:id', owner: 6, access: ADMINS, params: IdParams, body: A.PricingRuleBody.partial(), response: A.PricingRule }),
  'pricingRules.delete': ep({ method: 'DELETE', path: '/admin/pricing/:id', owner: 6, access: ADMINS, params: IdParams, response: Ok }),
  'blackouts.list': ep({ method: 'GET', path: '/admin/blackouts', owner: 6, access: ADMINS, query: PageQuery, response: page(A.Blackout) }),
  'blackouts.create': ep({ method: 'POST', path: '/admin/blackouts', owner: 6, access: ADMINS, body: A.BlackoutBody, response: A.Blackout }),
  'blackouts.update': ep({ method: 'PATCH', path: '/admin/blackouts/:id', owner: 6, access: ADMINS, params: IdParams, body: A.BlackoutBody.partial(), response: A.Blackout }),
  'blackouts.delete': ep({ method: 'DELETE', path: '/admin/blackouts/:id', owner: 6, access: ADMINS, params: IdParams, response: Ok }),
  'settings.list': ep({ method: 'GET', path: '/admin/settings', owner: 6, access: ADMINS, query: PageQuery, response: page(A.Setting) }),
  'settings.create': ep({ method: 'POST', path: '/admin/settings', owner: 6, access: ADMINS, body: A.SettingBody, response: A.Setting }),
  'settings.update': ep({ method: 'PATCH', path: '/admin/settings/:key', owner: 6, access: ADMINS, params: A.KeyParams, body: A.SettingValueBody, response: A.Setting }),
  'settings.delete': ep({ method: 'DELETE', path: '/admin/settings/:key', owner: 6, access: ADMINS, params: A.KeyParams, response: Ok }),
  'feedback.create': ep({ method: 'POST', path: '/feedback', owner: 6, access: ANY, ownership: 'requester of a completed booking', body: A.FeedbackBody, response: A.Created }),
  'damageReports.create': ep({ method: 'POST', path: '/damage-reports', owner: 6, access: GATE, ownership: 'manager of the venue or admin', body: A.DamageReportBody, response: A.Created }),
} as const;

export type EndpointKey = keyof typeof ENDPOINTS;

type Part<K extends EndpointKey, P extends 'params' | 'query' | 'body'> =
  (typeof ENDPOINTS)[K] extends Record<P, infer S extends z.ZodType> ? z.input<S> : never;
type Args<K extends EndpointKey> = {
  [P in 'params' | 'query' | 'body' as Part<K, P> extends never ? never : P]: Part<K, P>;
};
export type EndpointArgs<K extends EndpointKey> = Args<K>;
export type EndpointResponse<K extends EndpointKey> = z.output<(typeof ENDPOINTS)[K]['response']>;

const toSchema = (s: z.ZodType) => z.toJSONSchema(s, { unrepresentable: 'any', io: 'input' });

/** OpenAPI 3.1 document generated from ENDPOINTS. */
export const buildOpenApi = (): Record<string, unknown> => {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const [id, e] of Object.entries(ENDPOINTS) as [string, EndpointDef][]) {
    const path = `/api/v1${e.path.replace(/:(\w+)/g, '{$1}')}`;
    const parameters = (['params', 'query'] as const).flatMap((kind) => {
      const schema = e[kind];
      if (!schema) return [];
      const json = toSchema(schema) as { properties?: Record<string, unknown>; required?: string[] };
      return Object.entries(json.properties ?? {}).map(([name, s]) => ({
        name,
        in: kind === 'params' ? 'path' : 'query',
        required: kind === 'params' || (json.required ?? []).includes(name),
        schema: s,
      }));
    });
    paths[path] ??= {};
    paths[path][e.method.toLowerCase()] = {
      operationId: id,
      tags: [`phase-${e.owner}`],
      'x-roles': e.access,
      ...(e.ownership ? { 'x-ownership': e.ownership } : {}),
      ...(parameters.length ? { parameters } : {}),
      ...(e.body ? { requestBody: { required: true, content: { 'application/json': { schema: toSchema(e.body) } } } } : {}),
      responses: {
        '200': { description: 'OK', content: { 'application/json': { schema: toSchema(e.response) } } },
        default: { description: '{ error: { code, message, details } }' },
      },
    };
  }
  return { openapi: '3.1.0', info: { title: 'SJBIT Venue Booking API', version: '1.0.0' }, paths };
};
