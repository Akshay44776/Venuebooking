import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  DISPLAY_TIME_ZONE,
  type NotificationChannel,
  type NotificationService,
} from '@sjbit/shared';

type NotificationStatus = 'PENDING' | 'SENT' | 'FAILED' | 'READ';
import { AuditService } from '../../common/audit.service';
import { ENV, type Env } from '../../common/env';
import { ApiException } from '../../common/errors';
import { Db } from '../../common/infra.module';
import type { Principal } from '../../common/request';
import { decryptJson, deriveDataKey } from '../auth/crypto';
import type { RequestContext } from '../auth/sessions.service';
import { MEDIA_STORAGE, type S3StorageService } from '../media/s3.storage';
import { decodeCursor, encodeCursor } from '../users/cursor';
import {
  EMAIL_ADAPTER,
  type EmailAdapter,
  PUSH_ADAPTER,
  type PushAdapter,
  SMS_ADAPTER,
  type SmsAdapter,
} from './notification-providers';
import { renderEmailTemplate } from './notifications-templates';

interface NotificationRow {
  id: string;
  user_id: string;
  channel: NotificationChannel;
  template: string;
  payload: Record<string, unknown>;
  status: NotificationStatus;
  read_at: Date | null;
  created_at: Date;
}

interface BookingMetaRow {
  id: string;
  reference: string;
  title: string;
  venue_name: string;
  start_iso: string;
  end_iso: string;
}

interface UserContactRow {
  id: string;
  email: string;
  phone_enc: string | null;
}

function formatIstRange(startIso?: string, endIso?: string): string {
  if (!startIso || !endIso) return 'Scheduled slot (IST)';
  try {
    const start = new Date(startIso);
    const end = new Date(endIso);
    const dFmt = new Intl.DateTimeFormat('en-IN', {
      timeZone: DISPLAY_TIME_ZONE,
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
    const tFmt = new Intl.DateTimeFormat('en-IN', {
      timeZone: DISPLAY_TIME_ZONE,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    return `${dFmt.format(start)}, ${tFmt.format(start)}–${tFmt.format(end)} IST`;
  } catch {
    return `${startIso} – ${endIso}`;
  }
}

@Injectable()
export class NotificationsService implements NotificationService {
  private readonly log = new Logger('Notifications');
  private readonly dataKey: Buffer;

  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    @Inject(MEDIA_STORAGE) private readonly storage: S3StorageService,
    @Inject(EMAIL_ADAPTER) private readonly emailAdapter: EmailAdapter,
    @Inject(SMS_ADAPTER) private readonly smsAdapter: SmsAdapter,
    @Inject(PUSH_ADAPTER) private readonly pushAdapter: PushAdapter,
    @Inject(ENV) private readonly env: Env,
  ) {
    this.dataKey = deriveDataKey(env.DATA_ENCRYPTION_KEY);
  }

  /**
   * Sends one deduplicated notification across IN_APP, EMAIL, SMS, or PUSH.
   * Logs only IDs and status; never logs email addresses, phone numbers, or user strings.
   */
  async send(input: {
    userId: string;
    channel: NotificationChannel;
    template: string;
    payload: Record<string, unknown>;
  }): Promise<void> {
    const dedupeKey = typeof input.payload.dedupeKey === 'string' && input.payload.dedupeKey.length > 0
      ? input.payload.dedupeKey
      : null;

    if (dedupeKey) {
      const { rows: existing } = await this.db.query<{ id: string }>(
        `SELECT id
           FROM notifications
          WHERE user_id = $1
            AND channel = $2::notification_channel
            AND template = $3
            AND payload->>'dedupeKey' = $4
          LIMIT 1`,
        [input.userId, input.channel, input.template, dedupeKey],
      );
      if (existing.length > 0) {
        this.log.debug(`Deduplicated userId=${input.userId} channel=${input.channel} template=${input.template}`);
        return;
      }
    }

    const { rows: inserted } = await this.db.query<{ id: string }>(
      `INSERT INTO notifications (user_id, channel, template, payload, status)
       VALUES ($1, $2::notification_channel, $3, $4::jsonb, 'PENDING')
       RETURNING id`,
      [input.userId, input.channel, input.template, JSON.stringify(input.payload)],
    );
    const notificationId = inserted[0]!.id;

    try {
      if (input.channel === 'IN_APP') {
        await this.db.query(`UPDATE notifications SET status = 'SENT', sent_at = now() WHERE id = $1`, [notificationId]);
        return;
      }

      if (input.channel === 'EMAIL') {
        await this.deliverEmail(input.userId, input.template, input.payload);
      } else if (input.channel === 'SMS') {
        await this.deliverSms(input.userId, input.template, input.payload);
      } else if (input.channel === 'PUSH') {
        await this.deliverPush(input.userId, input.template, input.payload);
      }

      await this.db.query(`UPDATE notifications SET status = 'SENT', sent_at = now() WHERE id = $1`, [notificationId]);
      this.log.log(`Delivered id=${notificationId} userId=${input.userId} channel=${input.channel} template=${input.template}`);
    } catch (err) {
      const reason = err instanceof Error ? err.message.slice(0, 200) : 'Delivery failed';
      await this.db.query(
        `UPDATE notifications
            SET status = 'FAILED',
                payload = jsonb_set(payload, '{lastError}', to_jsonb($2::text), true)
          WHERE id = $1`,
        [notificationId, reason],
      );
      this.log.warn(`Delivery failed id=${notificationId} userId=${input.userId} channel=${input.channel} template=${input.template}`);
      throw err;
    }
  }

  private async resolveK3BannerUrl(): Promise<string | null> {
    try {
      const { rows } = await this.db.query<{ storage_key: string; updated_at: Date }>(
        `SELECT storage_key, updated_at FROM site_assets WHERE slot = 'K3'`,
      );
      const row = rows[0];
      return row ? this.storage.publicUrl(row.storage_key, row.updated_at.getTime()) : null;
    } catch {
      return null;
    }
  }

  private async resolveBookingMeta(payload: Record<string, unknown>): Promise<BookingMetaRow | null> {
    const bookingId = typeof payload.bookingId === 'string' ? payload.bookingId : null;
    if (!bookingId) return null;
    const { rows } = await this.db.query<BookingMetaRow>(
      `SELECT b.id, b.reference, b.title, v.name AS venue_name,
              to_char(lower(b.time_range) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS start_iso,
              to_char(upper(b.time_range) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS end_iso
         FROM bookings b
         JOIN venues v ON v.id = b.venue_id
        WHERE b.id = $1`,
      [bookingId],
    );
    return rows[0] ?? null;
  }

  private async resolveUserContact(userId: string): Promise<UserContactRow | null> {
    const { rows } = await this.db.query<UserContactRow>(
      `SELECT id, email, phone_enc FROM users WHERE id = $1 AND deleted_at IS NULL`,
      [userId],
    );
    return rows[0] ?? null;
  }

  private async deliverEmail(userId: string, template: string, payload: Record<string, unknown>): Promise<void> {
    const user = await this.resolveUserContact(userId);
    if (!user) return;
    const booking = await this.resolveBookingMeta(payload);
    const headerImageUrl = await this.resolveK3BannerUrl();

    const venueName =
      booking?.venue_name ?? (typeof payload.venueName === 'string' ? payload.venueName : 'SJBIT Campus Venue');
    const bookingTitle =
      booking?.title ?? (typeof payload.title === 'string' ? payload.title : 'Campus Venue Reservation');
    const reference =
      booking?.reference ?? (typeof payload.reference === 'string' ? payload.reference : 'SJBIT');
    const bookingId =
      booking?.id ??
      (typeof payload.bookingId === 'string'
        ? payload.bookingId
        : typeof payload.venueId === 'string'
          ? payload.venueId
          : '');
    const timeRangeIst = formatIstRange(
      booking?.start_iso ?? (typeof payload.start === 'string' ? payload.start : undefined),
      booking?.end_iso ?? (typeof payload.end === 'string' ? payload.end : undefined),
    );

    const rendered = renderEmailTemplate({
      template,
      appUrl: this.env.APP_URL,
      headerImageUrl,
      reference,
      venueName,
      bookingTitle,
      bookingId,
      timeRangeIst,
      comment: typeof payload.comment === 'string' ? payload.comment : null,
      amountLabel: typeof payload.amountLabel === 'string' ? payload.amountLabel : null,
      stepOrder: typeof payload.stepOrder === 'number' ? payload.stepOrder : null,
      totalSteps: typeof payload.totalSteps === 'number' ? payload.totalSteps : null,
    });

    await this.emailAdapter.sendEmail({
      to: user.email,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
    });
  }

  private decryptPhone(blob: string | null): string | null {
    const plain = decryptJson<{ phone?: string } | string>(this.dataKey, blob);
    if (typeof plain === 'string' && plain.trim().length > 0) return plain.trim();
    if (plain && typeof plain === 'object' && typeof plain.phone === 'string') return plain.phone.trim();
    return null;
  }

  private async deliverSms(userId: string, template: string, payload: Record<string, unknown>): Promise<void> {
    const user = await this.resolveUserContact(userId);
    if (!user?.phone_enc) return;
    const toPhone = this.decryptPhone(user.phone_enc);
    if (!toPhone) return;
    const booking = await this.resolveBookingMeta(payload);
    const ref = booking?.reference ?? 'SJBIT';
    await this.smsAdapter.sendSms({
      toPhone,
      body: `SJBIT Stage update (${ref}): ${template}. Sign in to view details.`,
    });
  }

  private async deliverPush(userId: string, template: string, payload: Record<string, unknown>): Promise<void> {
    const { rows } = await this.db.query<{ id: string; endpoint: string; keys: { p256dh: string; auth: string } }>(
      `SELECT id, endpoint, keys FROM push_subscriptions WHERE user_id = $1`,
      [userId],
    );
    if (rows.length === 0) return;

    const booking = await this.resolveBookingMeta(payload);
    const body = JSON.stringify({
      title: 'SJBIT Venue Stage',
      template,
      reference: booking?.reference ?? null,
      bookingId: booking?.id ?? payload.bookingId ?? null,
    });

    for (const sub of rows) {
      const outcome = await this.pushAdapter.sendPush({
        subscription: { endpoint: sub.endpoint, keys: sub.keys },
        payload: body,
      });
      if (outcome === 'GONE') {
        await this.db.query(`DELETE FROM push_subscriptions WHERE id = $1`, [sub.id]);
      }
    }
  }

  async listForUser(actor: Principal, query: { cursor?: string; limit: number }) {
    const limit = Math.min(100, Math.max(1, query.limit));
    const params: unknown[] = [actor.id, limit + 1];
    let cursorSql = '';
    if (query.cursor) {
      const [createdAt, id] = decodeCursor(query.cursor, 2) as [string, string];
      params.push(createdAt, id);
      cursorSql = ` AND (created_at, id) < ($3::timestamptz, $4::uuid)`;
    }

    const { rows } = await this.db.query<NotificationRow>(
      `SELECT id, user_id, channel, template, payload, status, read_at, created_at
         FROM notifications
        WHERE user_id = $1 AND channel = 'IN_APP' ${cursorSql}
        ORDER BY created_at DESC, id DESC
        LIMIT $2`,
      params,
    );

    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const last = pageRows[pageRows.length - 1];

    return {
      items: pageRows.map((r) => ({
        id: r.id,
        channel: r.channel,
        template: r.template,
        payload: r.payload ?? {},
        createdAt: r.created_at.toISOString(),
        readAt: r.read_at ? r.read_at.toISOString() : null,
      })),
      nextCursor: hasMore && last ? encodeCursor([last.created_at.toISOString(), last.id]) : null,
    };
  }

  async unreadCount(actor: Principal): Promise<number> {
    const { rows } = await this.db.query<{ n: number }>(
      `SELECT count(*)::int AS n
         FROM notifications
        WHERE user_id = $1 AND channel = 'IN_APP' AND read_at IS NULL`,
      [actor.id],
    );
    return rows[0]?.n ?? 0;
  }

  async markRead(actor: Principal, notificationId: string, ctx: RequestContext = {}): Promise<void> {
    const { rows } = await this.db.query<{ id: string; user_id: string }>(
      `SELECT id, user_id FROM notifications WHERE id = $1`,
      [notificationId],
    );
    const row = rows[0];
    if (!row) throw new ApiException('NOT_FOUND', 'Notification not found');
    if (row.user_id !== actor.id) {
      throw new ApiException('FORBIDDEN', 'You can only mark your own notifications as read.');
    }

    await this.db.query(
      `UPDATE notifications SET read_at = COALESCE(read_at, now()), status = 'READ' WHERE id = $1`,
      [notificationId],
    );

    await this.audit.record({
      actorId: actor.id,
      action: 'notification.read',
      entityType: 'notification',
      entityId: notificationId,
      ip: ctx.ip,
      userAgent: ctx.userAgent,
    });
  }

  async subscribePush(
    actor: Principal,
    body: { endpoint: string; keys: { p256dh: string; auth: string } },
    ctx: RequestContext = {},
  ): Promise<void> {
    const { rows } = await this.db.query<{ id: string }>(
      `INSERT INTO push_subscriptions (user_id, endpoint, keys)
       VALUES ($1, $2, $3::jsonb)
       ON CONFLICT (endpoint) DO UPDATE
          SET user_id = EXCLUDED.user_id,
              keys = EXCLUDED.keys
       RETURNING id`,
      [actor.id, body.endpoint, JSON.stringify(body.keys)],
    );
    await this.audit.record({
      actorId: actor.id,
      action: 'push.subscribed',
      entityType: 'push_subscription',
      entityId: rows[0]?.id ?? 'push-subscription',
      ip: ctx.ip,
      userAgent: ctx.userAgent,
    });
  }

  /** Surfaces failed deliveries for Admin visibility alongside BullMQ failed-job DLQ. */
  async listFailedDeliveries(limit = 50) {
    const { rows } = await this.db.query<NotificationRow>(
      `SELECT id, user_id, channel, template, payload, status, read_at, created_at
         FROM notifications
        WHERE status = 'FAILED'
        ORDER BY created_at DESC
        LIMIT $1`,
      [Math.min(200, Math.max(1, limit))],
    );
    return rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      channel: r.channel,
      template: r.template,
      error: typeof r.payload?.lastError === 'string' ? r.payload.lastError : 'Delivery failed',
      createdAt: r.created_at.toISOString(),
    }));
  }
}
