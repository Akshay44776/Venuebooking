import type { DomainEventType } from '@sjbit/shared';

const ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Escapes all HTML-significant characters in a single pass. */
export function escapeHtml(value: unknown): string {
  const str = String(value ?? '');
  return str.replace(/[&<>"']/g, (ch) => ESCAPE_MAP[ch] ?? ch);
}

/** Builds an authenticated in-app URL (never a one-click GET action link). */
export function safeAppUrl(appUrl: string, path: string): string {
  const base = appUrl.replace(/\/+$/, '');
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return `${base}${cleanPath}`;
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

export interface EmailTemplateContext {
  template: string | DomainEventType;
  appUrl: string;
  headerImageUrl?: string | null;
  reference: string;
  venueName: string;
  bookingTitle: string;
  bookingId: string;
  timeRangeIst: string;
  comment?: string | null;
  amountLabel?: string | null;
  stepOrder?: number | null;
  totalSteps?: number | null;
}

const TEMPLATES: Record<
  string,
  (ctx: EmailTemplateContext) => { subject: string; heading: string; lead: string; ctaLabel: string; ctaPath: string }
> = {
  'booking.submitted': (c) => ({
    subject: `[SJBIT Stage] Booking submitted · ${c.reference}`,
    heading: 'Booking request submitted',
    lead: `Your request for ${c.venueName} (${c.timeRangeIst}) has been submitted for approval.`,
    ctaLabel: 'View Booking Status',
    ctaPath: `/my-bookings?bookingId=${encodeURIComponent(c.bookingId)}`,
  }),
  'booking.approval_needed': (c) => ({
    subject: `[SJBIT Stage] Approval needed · ${c.reference}`,
    heading: `Approval required${c.stepOrder ? ` (Step ${c.stepOrder}${c.totalSteps ? ` of ${c.totalSteps}` : ''})` : ''}`,
    lead: `${c.bookingTitle} at ${c.venueName} (${c.timeRangeIst}) awaits your review. Sign in to approve or request changes.`,
    ctaLabel: 'Open Approver Inbox',
    ctaPath: `/approver?bookingId=${encodeURIComponent(c.bookingId)}`,
  }),
  'approval.reminder_24h': (c) => ({
    subject: `[SJBIT Stage] 24h Reminder: Approval pending · ${c.reference}`,
    heading: '24-hour approval reminder',
    lead: `${c.bookingTitle} at ${c.venueName} (${c.timeRangeIst}) has been awaiting review for over 24 hours.`,
    ctaLabel: 'Review Request',
    ctaPath: `/approver?bookingId=${encodeURIComponent(c.bookingId)}`,
  }),
  'approval.reminder_48h': (c) => ({
    subject: `[SJBIT Stage] 48h Reminder: Approval pending · ${c.reference}`,
    heading: '48-hour final approver reminder',
    lead: `${c.bookingTitle} at ${c.venueName} (${c.timeRangeIst}) has been waiting 48 hours and will escalate to Admin at 72 hours.`,
    ctaLabel: 'Review Request Now',
    ctaPath: `/approver?bookingId=${encodeURIComponent(c.bookingId)}`,
  }),
  'approval.escalated': (c) => ({
    subject: `[SJBIT Stage] Escalated (72h SLA) · ${c.reference}`,
    heading: 'Approval escalated to Admin',
    lead: `${c.bookingTitle} at ${c.venueName} (${c.timeRangeIst}) exceeded the 72-hour review SLA and requires Admin attention.`,
    ctaLabel: 'Open Approver Inbox',
    ctaPath: `/approver?bookingId=${encodeURIComponent(c.bookingId)}`,
  }),
  'booking.approved': (c) => ({
    subject: `[SJBIT Stage] Booking approved · ${c.reference}`,
    heading: 'All approvals granted',
    lead: `Your request for ${c.venueName} (${c.timeRangeIst}) is approved.${c.amountLabel ? ` Complete ${c.amountLabel} to confirm your slot.` : ''}`,
    ctaLabel: 'View Next Steps',
    ctaPath: c.amountLabel ? `/pay?bookingId=${encodeURIComponent(c.bookingId)}` : `/my-bookings?bookingId=${encodeURIComponent(c.bookingId)}`,
  }),
  'booking.rejected': (c) => ({
    subject: `[SJBIT Stage] Booking rejected · ${c.reference}`,
    heading: 'Booking request rejected',
    lead: `Your request for ${c.venueName} (${c.timeRangeIst}) was not approved.`,
    ctaLabel: 'View Details',
    ctaPath: `/my-bookings?bookingId=${encodeURIComponent(c.bookingId)}`,
  }),
  'booking.changes_requested': (c) => ({
    subject: `[SJBIT Stage] Changes requested · ${c.reference}`,
    heading: 'Changes requested by reviewer',
    lead: `A reviewer requested updates to ${c.bookingTitle} (${c.venueName}). Update within 72 hours to keep the slot.`,
    ctaLabel: 'Update & Resubmit',
    ctaPath: `/book?bookingId=${encodeURIComponent(c.bookingId)}`,
  }),
  'payment.captured': (c) => ({
    subject: `[SJBIT Stage] Payment received · ${c.reference}`,
    heading: 'Payment captured successfully',
    lead: `Your payment${c.amountLabel ? ` (${c.amountLabel})` : ''} for ${c.venueName} (${c.timeRangeIst}) has been confirmed.`,
    ctaLabel: 'View Booking & Receipt',
    ctaPath: `/my-bookings?bookingId=${encodeURIComponent(c.bookingId)}`,
  }),
  'payment.failed': (c) => ({
    subject: `[SJBIT Stage] Payment failed · ${c.reference}`,
    heading: 'Payment could not be completed',
    lead: `Your recent payment attempt for ${c.venueName} (${c.timeRangeIst}) did not succeed. Retry before the hold expires.`,
    ctaLabel: 'Retry Payment',
    ctaPath: `/pay?bookingId=${encodeURIComponent(c.bookingId)}`,
  }),
  'refund.processed': (c) => ({
    subject: `[SJBIT Stage] Refund processed · ${c.reference}`,
    heading: 'Refund processed',
    lead: `A refund${c.amountLabel ? ` (${c.amountLabel})` : ''} for ${c.venueName} (${c.reference}) has been initiated.`,
    ctaLabel: 'View Booking',
    ctaPath: `/my-bookings?bookingId=${encodeURIComponent(c.bookingId)}`,
  }),
  'booking.confirmed': (c) => ({
    subject: `[SJBIT Stage] Booking confirmed · ${c.reference}`,
    heading: 'Booking confirmed — QR ticket ready',
    lead: `${c.bookingTitle} at ${c.venueName} (${c.timeRangeIst}) is confirmed. Access your QR pass and invoice from your bookings dashboard.`,
    ctaLabel: 'Open QR Ticket & Invoice',
    ctaPath: `/my-bookings?bookingId=${encodeURIComponent(c.bookingId)}`,
  }),
  'booking.cancelled': (c) => ({
    subject: `[SJBIT Stage] Booking cancelled · ${c.reference}`,
    heading: 'Booking cancelled',
    lead: `Booking ${c.reference} for ${c.venueName} (${c.timeRangeIst}) has been cancelled.`,
    ctaLabel: 'View Bookings',
    ctaPath: `/my-bookings?bookingId=${encodeURIComponent(c.bookingId)}`,
  }),
  'booking.expired': (c) => ({
    subject: `[SJBIT Stage] Booking expired · ${c.reference}`,
    heading: 'Reservation expired',
    lead: `Reservation ${c.reference} for ${c.venueName} (${c.timeRangeIst}) has expired and the slot was released.`,
    ctaLabel: 'Browse Available Slots',
    ctaPath: '/venues',
  }),
  'event.reminder_24h': (c) => ({
    subject: `[SJBIT Stage] Tomorrow: ${c.bookingTitle} · ${c.reference}`,
    heading: 'Event starts in 24 hours',
    lead: `Reminder: ${c.bookingTitle} at ${c.venueName} is scheduled for ${c.timeRangeIst}.`,
    ctaLabel: 'Open Check-in & Ticket',
    ctaPath: `/my-bookings?bookingId=${encodeURIComponent(c.bookingId)}`,
  }),
  'event.reminder_2h': (c) => ({
    subject: `[SJBIT Stage] Starting in 2 hours: ${c.bookingTitle} · ${c.reference}`,
    heading: 'Event starts in 2 hours',
    lead: `Final reminder: ${c.bookingTitle} at ${c.venueName} begins at ${c.timeRangeIst}.`,
    ctaLabel: 'Open Check-in & Ticket',
    ctaPath: `/my-bookings?bookingId=${encodeURIComponent(c.bookingId)}`,
  }),
  'waitlist.slot_released': (c) => ({
    subject: `[SJBIT Stage] Waitlisted slot now available · ${c.venueName}`,
    heading: 'A waitlisted slot just opened',
    lead: `A slot you waitlisted for at ${c.venueName} (${c.timeRangeIst}) was just released. Reserve it promptly before another requester does.`,
    ctaLabel: 'Reserve Slot Now',
    ctaPath: `/book?venueId=${encodeURIComponent(c.bookingId)}`,
  }),
};

export function renderEmailTemplate(ctx: EmailTemplateContext): RenderedEmail {
  const builder = TEMPLATES[ctx.template] ?? ((c: EmailTemplateContext) => ({
    subject: `[SJBIT Stage] Booking update · ${c.reference}`,
    heading: 'Booking notification',
    lead: `Update for ${c.bookingTitle} at ${c.venueName} (${c.timeRangeIst}).`,
    ctaLabel: 'View Booking',
    ctaPath: `/my-bookings?bookingId=${encodeURIComponent(c.bookingId)}`,
  }));

  const copy = builder(ctx);
  const ctaUrl = safeAppUrl(ctx.appUrl, copy.ctaPath);

  const safeHeaderImg = ctx.headerImageUrl ? escapeHtml(ctx.headerImageUrl) : null;
  const headerBlock = safeHeaderImg
    ? `<img src="${safeHeaderImg}" alt="SJBIT Venue Stage" style="display:block;width:100%;max-height:180px;object-fit:cover;border-radius:10px 10px 0 0;" />`
    : `<div style="padding:18px 24px;background:#0F1633;border-bottom:2px solid #D4A64A;color:#F2D58A;font-family:Georgia,serif;font-size:20px;font-weight:700;letter-spacing:0.3px;">SJBIT Venue Stage</div>`;

  const commentBlock = ctx.comment
    ? `<div style="margin:16px 0;padding:12px 16px;background:#161F42;border-left:3px solid #D4A64A;border-radius:6px;color:#F4F1E8;"><strong>Reviewer note:</strong><br/>${escapeHtml(ctx.comment)}</div>`
    : '';

  const confirmedLinksBlock =
    ctx.template === 'booking.confirmed'
      ? `<p style="margin:12px 0;font-size:13px;color:#9AA1BD;">Ticket &amp; invoice links (sign-in required): <a href="${escapeHtml(safeAppUrl(ctx.appUrl, `/my-bookings?bookingId=${encodeURIComponent(ctx.bookingId)}&tab=ticket`))}" style="color:#F2D58A;">Download QR Pass</a> · <a href="${escapeHtml(safeAppUrl(ctx.appUrl, `/my-bookings?bookingId=${encodeURIComponent(ctx.bookingId)}&tab=invoice`))}" style="color:#F2D58A;">Download Invoice PDF</a></p>`
      : '';

  const html = `<!doctype html>
<html lang="en">
<body style="margin:0;padding:24px;background:#070B1F;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#F4F1E8;">
  <div style="max-width:600px;margin:0 auto;background:#0F1633;border:1px solid #26315B;border-radius:12px;overflow:hidden;">
    ${headerBlock}
    <div style="padding:24px;">
      <p style="margin:0 0 8px;font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#D4A64A;">${escapeHtml(ctx.reference)}</p>
      <h1 style="margin:0 0 12px;font-family:Georgia,serif;font-size:22px;color:#F4F1E8;">${escapeHtml(copy.heading)}</h1>
      <p style="margin:0 0 16px;line-height:1.6;color:#D5DBEE;">${escapeHtml(copy.lead)}</p>
      <table style="width:100%;border-collapse:collapse;margin:12px 0;font-size:13px;color:#D5DBEE;">
        <tr><td style="padding:6px 0;color:#9AA1BD;">Event</td><td style="padding:6px 0;text-align:right;font-weight:600;">${escapeHtml(ctx.bookingTitle)}</td></tr>
        <tr><td style="padding:6px 0;color:#9AA1BD;">Venue</td><td style="padding:6px 0;text-align:right;font-weight:600;">${escapeHtml(ctx.venueName)}</td></tr>
        <tr><td style="padding:6px 0;color:#9AA1BD;">Schedule (IST)</td><td style="padding:6px 0;text-align:right;font-weight:600;">${escapeHtml(ctx.timeRangeIst)}</td></tr>
      </table>
      ${commentBlock}
      ${confirmedLinksBlock}
      <p style="margin:24px 0 8px;">
        <a href="${escapeHtml(ctaUrl)}" style="display:inline-block;padding:11px 22px;background:#D4A64A;color:#070B1F;text-decoration:none;font-weight:700;border-radius:999px;font-size:14px;">${escapeHtml(copy.ctaLabel)}</a>
      </p>
      <p style="margin:18px 0 0;font-size:12px;color:#9AA1BD;">Action requires signing in to your verified @sjbit.edu.in account.</p>
    </div>
  </div>
</body>
</html>`;

  const text = `${copy.heading} (${ctx.reference})\n${copy.lead}\nEvent: ${ctx.bookingTitle}\nVenue: ${ctx.venueName}\nSchedule: ${ctx.timeRangeIst}\n${ctx.comment ? `Note: ${ctx.comment}\n` : ''}Open: ${ctaUrl}\n`;

  return {
    subject: copy.subject.replace(/[\r\n]+/g, ' '),
    html,
    text,
  };
}
