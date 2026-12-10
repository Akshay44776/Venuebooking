import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import {
  PAYMENT_STATUS_READER,
  QUEUES,
  type Booking,
  type BookingEventPayload,
  type BookingStatus,
  type PaymentStatusReader,
  type UserRole,
} from '@sjbit/shared';
import { Worker } from 'bullmq';
import { AuditService } from '../../common/audit.service';
import { isAdmin } from '../../common/auth';
import { ENV, type Env } from '../../common/env';
import { ApiException } from '../../common/errors';
import { Db } from '../../common/infra.module';
import { redisConnection } from '../../common/outbox.relay';
import type { Principal } from '../../common/request';
import type { RequestContext } from '../auth/sessions.service';
import { BookingStateMachine, type SqlExecutor } from '../booking-state/booking-state-machine';
import { NotificationsService } from '../notifications/notifications.service';
import { decodeCursor, encodeCursor } from '../users/cursor';
import {
  assertApproverCanDecide,
  cleanApprovalComment,
  nextStatusAfterFinalApproval,
  type ClientDecisionInput,
} from './approval-rules';

interface StepTemplateRow {
  step_order: number;
  role: UserRole;
  department_scope: string | null;
}

interface BookingSeedRow {
  id: string;
  reference: string;
  venue_id: string;
  requester_id: string;
  sponsor_id: string | null;
  status: BookingStatus;
  price_paise: string;
  deposit_paise: string;
  series_id: string | null;
  deposit_before_approval: boolean;
  owner_department_id: string | null;
  requester_department_id: string | null;
}

interface InboxRow {
  approval_id: string;
  step_order: number;
  total_steps: number;
  requested_at: Date;
  venue_name: string;
  requester_name: string;
  id: string;
  reference: string;
  venue_id: string;
  requester_id: string;
  sponsor_id: string | null;
  club_id: string | null;
  title: string;
  description: string | null;
  organiser: string | null;
  event_type: string | null;
  expected_attendance: number | null;
  status: BookingStatus;
  start_iso: string;
  end_iso: string;
  series_id: string | null;
  price_paise: string;
  deposit_paise: string;
  hold_expires_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

interface LockedStepRow {
  id: string;
  booking_id: string;
  step_order: number;
  approver_id: string | null;
  decision: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CHANGES';
}

interface LockedBookingRow {
  id: string;
  venue_id: string;
  requester_id: string;
  status: BookingStatus;
  price_paise: string;
  deposit_paise: string;
  deposit_before_approval: boolean;
  series_id: string | null;
}

@Injectable()
export class ApprovalsService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('Approvals');
  private worker?: Worker<BookingEventPayload>;

  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly stateMachine: BookingStateMachine,
    private readonly notifications: NotificationsService,
    @Inject(PAYMENT_STATUS_READER) private readonly payments: PaymentStatusReader,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap() {
    if (this.env.NODE_ENV === 'test') return;
    try {
      this.worker = new Worker<BookingEventPayload>(
        QUEUES.approvals,
        async (job) => {
          if (job.name === 'booking.submitted' && job.data?.bookingId) {
            await this.initiateForBooking(job.data.bookingId);
          } else if (job.name === 'payment.captured' && job.data?.bookingId) {
            await this.initiateForBooking(job.data.bookingId, { paymentCaptured: true });
          }
        },
        { connection: redisConnection(this.env.REDIS_URL), concurrency: 4 },
      );
      this.worker.on('error', (err) => this.log.warn(`Approvals worker error: ${err.message}`));
    } catch (err) {
      this.log.warn(`Approvals worker skipped: ${String(err)}`);
    }
  }

  async onApplicationShutdown() {
    await this.worker?.close();
  }

  /**
   * Builds approval chain steps from venue_approval_steps and moves SUBMITTED -> UNDER_REVIEW.
   * Respects deposit_before_approval (waiting for captured deposit if set) and preserves existing rows
   * without DELETE on resubmission cycles.
   */
  async initiateForBooking(bookingId: string, opts?: { paymentCaptured?: boolean }): Promise<boolean> {
    const result = await this.db.tx(async (tx) => {
      const { rows } = await tx.query<BookingSeedRow>(
        `SELECT b.id, b.reference, b.venue_id, b.requester_id, b.sponsor_id, b.status,
                b.price_paise::text AS price_paise, b.deposit_paise::text AS deposit_paise, b.series_id,
                v.deposit_before_approval, v.owner_department_id,
                u.department_id AS requester_department_id
           FROM bookings b
           JOIN venues v ON v.id = b.venue_id
           JOIN users u ON u.id = b.requester_id
          WHERE b.id = $1
          FOR UPDATE OF b`,
        [bookingId],
      );
      const booking = rows[0];
      if (booking?.status !== 'SUBMITTED') return null;

      if (booking.deposit_before_approval && Number(booking.deposit_paise) > 0 && !opts?.paymentCaptured) {
        const paymentRows = await this.payments.forBooking(bookingId);
        const depositPaid = paymentRows.some((p) => p.kind === 'DEPOSIT' && p.status === 'CAPTURED');
        if (!depositPaid) {
          return null;
        }
      }

      const { rows: stepTemplates } = await tx.query<StepTemplateRow>(
        `SELECT step_order, role, department_scope
           FROM venue_approval_steps
          WHERE venue_id = $1
          ORDER BY step_order ASC`,
        [booking.venue_id],
      );

      const resolvedSteps: Array<{ stepOrder: number; approverId: string | null }> = [];
      let order = 1;
      for (const tpl of stepTemplates) {
        const approverId = await this.resolveApproverId(tx, tpl, booking);
        if (approverId === null && tpl.role === 'FACULTY' && stepTemplates.length > 1) {
          continue;
        }
        if (approverId === booking.requester_id) {
          const fallback = await this.findFallbackReviewer(tx, tpl.role, booking.requester_id);
          if (fallback) {
            resolvedSteps.push({ stepOrder: order++, approverId: fallback });
          }
          continue;
        }
        resolvedSteps.push({ stepOrder: order++, approverId });
      }

      if (resolvedSteps.length === 0) {
        const fallback = await this.findFallbackReviewer(tx, 'VENUE_MANAGER', booking.requester_id);
        resolvedSteps.push({ stepOrder: 1, approverId: fallback });
      }

      const { rows: existing } = await tx.query<{ id: string; step_order: number }>(
        `SELECT id, step_order FROM approvals WHERE booking_id = $1 ORDER BY step_order ASC FOR UPDATE`,
        [bookingId],
      );

      for (let i = 0; i < resolvedSteps.length; i++) {
        const step = resolvedSteps[i]!;
        const reuse = existing[i];
        if (reuse) {
          await tx.query(
            `UPDATE approvals
                SET step_order = $2,
                    approver_id = $3,
                    decision = 'PENDING',
                    comment = NULL,
                    decided_at = NULL,
                    reminded_at = NULL,
                    escalated_at = NULL,
                    created_at = now()
              WHERE id = $1`,
            [reuse.id, step.stepOrder, step.approverId],
          );
        } else {
          await tx.query(
            `INSERT INTO approvals (booking_id, step_order, approver_id, decision)
             VALUES ($1, $2, $3, 'PENDING')`,
            [bookingId, step.stepOrder, step.approverId],
          );
        }
      }

      for (let j = resolvedSteps.length; j < existing.length; j++) {
        await tx.query(
          `UPDATE approvals
              SET step_order = $2,
                  approver_id = NULL,
                  decision = 'APPROVED',
                  comment = 'Superseded after chain update',
                  decided_at = now()
            WHERE id = $1`,
          [existing[j]!.id, 100 + j],
        );
      }

      await this.audit.record(
        {
          actorId: null,
          action: 'approval.chain_initiated',
          entityType: 'booking',
          entityId: bookingId,
          after: { steps: resolvedSteps.length },
        },
        tx,
      );

      await this.stateMachine.transition(tx, {
        bookingId,
        to: 'UNDER_REVIEW',
        actorId: null,
      });

      return {
        bookingId,
        venueId: booking.venue_id,
        firstApproverId: resolvedSteps[0]?.approverId ?? null,
        totalSteps: resolvedSteps.length,
      };
    });

    if (!result) return false;
    this.log.log(`Initiated approval chain bookingId=${result.bookingId} steps=${result.totalSteps}`);
    return true;
  }

  private async resolveApproverId(tx: SqlExecutor, tpl: StepTemplateRow, booking: BookingSeedRow): Promise<string | null> {
    if (tpl.role === 'FACULTY') {
      if (booking.sponsor_id && booking.sponsor_id !== booking.requester_id) {
        const { rows } = await tx.query<{ id: string }>(
          `SELECT id FROM users WHERE id = $1 AND is_active AND deleted_at IS NULL`,
          [booking.sponsor_id],
        );
        if (rows[0]) return rows[0].id;
      }
      const { rows } = await tx.query<{ id: string }>(
        `SELECT id FROM users
          WHERE role IN ('FACULTY', 'HOD') AND is_active AND deleted_at IS NULL AND id != $1
          ORDER BY (department_id = $2::uuid) DESC NULLS LAST, created_at ASC
          LIMIT 1`,
        [booking.requester_id, booking.requester_department_id ?? booking.owner_department_id],
      );
      return rows[0]?.id ?? null;
    }

    if (tpl.role === 'HOD') {
      const deptId = tpl.department_scope ?? booking.owner_department_id ?? booking.requester_department_id;
      if (deptId) {
        const { rows } = await tx.query<{ hod_user_id: string | null }>(
          `SELECT d.hod_user_id
             FROM departments d
             JOIN users u ON u.id = d.hod_user_id
            WHERE d.id = $1 AND u.is_active AND u.deleted_at IS NULL AND u.id != $2`,
          [deptId, booking.requester_id],
        );
        if (rows[0]?.hod_user_id) return rows[0].hod_user_id;
      }
      const { rows } = await tx.query<{ id: string }>(
        `SELECT id FROM users
          WHERE role = 'HOD' AND is_active AND deleted_at IS NULL AND id != $1
          ORDER BY created_at ASC LIMIT 1`,
        [booking.requester_id],
      );
      return rows[0]?.id ?? this.findFallbackReviewer(tx, 'ADMIN', booking.requester_id);
    }

    if (tpl.role === 'VENUE_MANAGER') {
      const { rows } = await tx.query<{ user_id: string }>(
        `SELECT vm.user_id
           FROM venue_managers vm
           JOIN users u ON u.id = vm.user_id
          WHERE vm.venue_id = $1 AND u.is_active AND u.deleted_at IS NULL AND u.id != $2
          ORDER BY u.created_at ASC
          LIMIT 1`,
        [booking.venue_id, booking.requester_id],
      );
      if (rows[0]) return rows[0].user_id;
      return this.findFallbackReviewer(tx, 'VENUE_MANAGER', booking.requester_id);
    }

    return this.findFallbackReviewer(tx, tpl.role, booking.requester_id);
  }

  private async findFallbackReviewer(tx: SqlExecutor, preferredRole: UserRole, requesterId: string): Promise<string | null> {
    const { rows } = await tx.query<{ id: string }>(
      `SELECT id FROM users
        WHERE role IN ($1::user_role, 'VENUE_MANAGER', 'ADMIN', 'SUPER_ADMIN')
          AND is_active AND deleted_at IS NULL AND id != $2
        ORDER BY (role = $1::user_role) DESC, (role = 'ADMIN') DESC, created_at ASC
        LIMIT 1`,
      [preferredRole, requesterId],
    );
    return rows[0]?.id ?? null;
  }

  async getInbox(actor: Principal, query: { cursor?: string; limit: number }) {
    const limit = Math.min(100, Math.max(1, query.limit));
    const params: unknown[] = [actor.id, isAdmin(actor), limit + 1];
    let cursorSql = '';
    if (query.cursor) {
      const [requestedAt, approvalId] = decodeCursor(query.cursor, 2) as [string, string];
      params.push(requestedAt, approvalId);
      cursorSql = ` AND (a.created_at, a.id) > ($4::timestamptz, $5::uuid)`;
    }

    const { rows } = await this.db.query<InboxRow>(
      `WITH current_steps AS (
         SELECT a.id AS approval_id, a.booking_id, a.step_order, a.approver_id, a.created_at AS requested_at,
                (SELECT count(*)::int FROM approvals a2 WHERE a2.booking_id = a.booking_id AND a2.step_order < 100) AS total_steps
           FROM approvals a
          WHERE a.decision = 'PENDING'
            AND a.step_order = (
              SELECT min(a3.step_order)
                FROM approvals a3
               WHERE a3.booking_id = a.booking_id AND a3.decision = 'PENDING'
            )
       )
       SELECT cs.approval_id, cs.step_order, cs.total_steps, cs.requested_at,
              v.name AS venue_name, u.name AS requester_name,
              b.id, b.reference, b.venue_id, b.requester_id, b.sponsor_id, b.club_id,
              b.title, b.description, b.organiser, b.event_type, b.expected_attendance, b.status,
              to_char(lower(b.time_range) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS start_iso,
              to_char(upper(b.time_range) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS end_iso,
              b.series_id, b.price_paise::text AS price_paise, b.deposit_paise::text AS deposit_paise,
              b.hold_expires_at, b.created_at, b.updated_at
         FROM current_steps cs
         JOIN approvals a ON a.id = cs.approval_id
         JOIN bookings b ON b.id = cs.booking_id
         JOIN venues v ON v.id = b.venue_id
         JOIN users u ON u.id = b.requester_id
        WHERE b.status = 'UNDER_REVIEW'
          AND b.requester_id != $1
          AND ($2::boolean OR cs.approver_id = $1)
          ${cursorSql}
        ORDER BY cs.requested_at ASC, cs.approval_id ASC
        LIMIT $3`,
      params,
    );

    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const last = pageRows[pageRows.length - 1];

    return {
      items: pageRows.map((r) => ({
        id: r.approval_id,
        stepOrder: r.step_order,
        totalSteps: r.total_steps,
        booking: this.mapBooking(r),
        venueName: r.venue_name,
        requesterName: r.requester_name,
        requestedAt: r.requested_at.toISOString(),
      })),
      nextCursor: hasMore && last ? encodeCursor([last.requested_at.toISOString(), last.approval_id]) : null,
    };
  }

  /** Returns timeline history & clean permission document metadata for the Approver UI side panel. */
  async getDecisionContext(actor: Principal, approvalId: string) {
    const { rows } = await this.db.query<{ booking_id: string; approver_id: string | null; requester_id: string }>(
      `SELECT a.booking_id, a.approver_id, b.requester_id
         FROM approvals a
         JOIN bookings b ON b.id = a.booking_id
        WHERE a.id = $1`,
      [approvalId],
    );
    const row = rows[0];
    if (!row) throw new ApiException('NOT_FOUND', 'Approval item not found');
    if (actor.id === row.requester_id || (!isAdmin(actor) && row.approver_id !== actor.id)) {
      throw new ApiException('FORBIDDEN', 'You do not have access to review this booking.');
    }

    const { rows: history } = await this.db.query<{
      id: string;
      step_order: number;
      decision: string;
      comment: string | null;
      decided_at: Date | null;
      approver_name: string | null;
    }>(
      `SELECT a.id, a.step_order, a.decision, a.comment, a.decided_at, u.name AS approver_name
         FROM approvals a
         LEFT JOIN users u ON u.id = a.approver_id
        WHERE a.booking_id = $1 AND a.step_order < 100
        ORDER BY a.step_order ASC`,
      [row.booking_id],
    );

    const { rows: docs } = await this.db.query<{
      id: string;
      original_name: string;
      mime: string;
      size_bytes: string;
      scanned_status: string;
    }>(
      `SELECT id, original_name, mime, size_bytes::text AS size_bytes, scanned_status
         FROM booking_documents
        WHERE booking_id = $1
        ORDER BY created_at DESC`,
      [row.booking_id],
    );

    return {
      bookingId: row.booking_id,
      timeline: history.map((h) => ({
        id: h.id,
        stepOrder: h.step_order,
        decision: h.decision,
        comment: h.comment,
        approverName: h.approver_name,
        decidedAt: h.decided_at ? h.decided_at.toISOString() : null,
      })),
      documents: docs.map((d) => ({
        id: d.id,
        originalName: d.original_name,
        mime: d.mime,
        sizeBytes: Number(d.size_bytes),
        scanStatus: d.scanned_status,
      })),
    };
  }

  async decide(
    actor: Principal,
    approvalId: string,
    body: { decision: ClientDecisionInput; comment?: string; applyToSeries?: boolean },
    ctx: RequestContext = {},
  ): Promise<void> {
    const cleanComment = cleanApprovalComment(body.comment);

    const nextNotifications: Array<{
      userId: string;
      bookingId: string;
      venueId: string;
      stepOrder: number;
      totalSteps: number;
      dedupeKey: string;
    }> = [];

    const seriesIdToCascade = await this.db.tx(async (tx) => {
      const outcome = await this.decideSingleStep(tx, actor, approvalId, body.decision, cleanComment, ctx);
      if (outcome.nextNotify) nextNotifications.push(outcome.nextNotify);

      if (body.applyToSeries && outcome.seriesId) {
        const { rows: siblingSteps } = await tx.query<{ id: string }>(
          `SELECT a.id
             FROM approvals a
             JOIN bookings b ON b.id = a.booking_id
            WHERE b.series_id = $1
              AND b.id != $2
              AND b.status = 'UNDER_REVIEW'
              AND a.decision = 'PENDING'
              AND a.step_order = (
                SELECT min(a2.step_order)
                  FROM approvals a2
                 WHERE a2.booking_id = a.booking_id AND a2.decision = 'PENDING'
              )
              AND ($3::boolean OR a.approver_id = $4)
            ORDER BY b.created_at ASC`,
          [outcome.seriesId, outcome.bookingId, isAdmin(actor), actor.id],
        );

        for (const sib of siblingSteps) {
          const sibOut = await this.decideSingleStep(tx, actor, sib.id, body.decision, cleanComment, ctx);
          if (sibOut.nextNotify) nextNotifications.push(sibOut.nextNotify);
        }
      }
      return outcome.seriesId;
    });

    for (const item of nextNotifications) {
      for (const ch of ['IN_APP', 'EMAIL'] as const) {
        await this.notifications
          .send({
            userId: item.userId,
            channel: ch,
            template: 'booking.approval_needed',
            payload: {
              bookingId: item.bookingId,
              venueId: item.venueId,
              stepOrder: item.stepOrder,
              totalSteps: item.totalSteps,
              dedupeKey: item.dedupeKey,
            },
          })
          .catch((err) => this.log.warn(`Next-step notify warning bookingId=${item.bookingId}: ${String(err)}`));
      }
    }

    this.log.log(`Decision ${body.decision} recorded approvalId=${approvalId} series=${seriesIdToCascade ?? 'none'}`);
  }

  private async decideSingleStep(
    tx: SqlExecutor,
    actor: Principal,
    approvalId: string,
    decision: ClientDecisionInput,
    cleanComment: string | null,
    ctx: RequestContext,
  ): Promise<{
    bookingId: string;
    seriesId: string | null;
    nextNotify?: {
      userId: string;
      bookingId: string;
      venueId: string;
      stepOrder: number;
      totalSteps: number;
      dedupeKey: string;
    };
  }> {
    const { rows: stepRows } = await tx.query<LockedStepRow>(
      `SELECT id, booking_id, step_order, approver_id, decision FROM approvals WHERE id = $1 FOR UPDATE`,
      [approvalId],
    );
    const step = stepRows[0];
    if (!step) throw new ApiException('NOT_FOUND', 'Approval step not found');

    const { rows: bookingRows } = await tx.query<LockedBookingRow>(
      `SELECT b.id, b.venue_id, b.requester_id, b.status,
              b.price_paise::text AS price_paise, b.deposit_paise::text AS deposit_paise,
              v.deposit_before_approval, b.series_id
         FROM bookings b
         JOIN venues v ON v.id = b.venue_id
        WHERE b.id = $1
        FOR UPDATE OF b`,
      [step.booking_id],
    );
    const booking = bookingRows[0];
    if (!booking) throw new ApiException('NOT_FOUND', 'Booking not found');

    const { rows: allSteps } = await tx.query<LockedStepRow>(
      `SELECT id, booking_id, step_order, approver_id, decision
         FROM approvals
        WHERE booking_id = $1 AND step_order < 100
        ORDER BY step_order ASC
        FOR UPDATE`,
      [booking.id],
    );

    const firstPending = allSteps.find((s) => s.decision === 'PENDING') ?? null;

    assertApproverCanDecide({
      actorId: actor.id,
      actorRole: actor.role,
      assignedApproverId: step.approver_id,
      bookingRequesterId: booking.requester_id,
      bookingStatus: booking.status,
      stepDecision: step.decision,
      stepOrder: step.step_order,
      currentPendingStepOrder: firstPending?.step_order ?? null,
      decision,
      comment: cleanComment,
    });

    await tx.query(
      `UPDATE approvals
          SET decision = $2::approval_decision,
              comment = $3,
              decided_at = now()
        WHERE id = $1`,
      [step.id, decision, cleanComment],
    );

    const overrideUsed = step.approver_id !== actor.id;
    await this.audit.record(
      {
        actorId: actor.id,
        action: 'approval.step_decided',
        entityType: 'approval',
        entityId: step.id,
        before: { decision: step.decision },
        after: {
          bookingId: booking.id,
          stepOrder: step.step_order,
          decision,
          overrideUsed,
          reason: cleanComment,
        },
        ip: ctx.ip,
        userAgent: ctx.userAgent,
      },
      tx,
    );

    if (decision === 'REJECTED') {
      await this.stateMachine.transition(tx, {
        bookingId: booking.id,
        to: 'REJECTED',
        actorId: actor.id,
        reason: cleanComment ?? undefined,
        ip: ctx.ip,
        userAgent: ctx.userAgent,
      });
      return { bookingId: booking.id, seriesId: booking.series_id };
    }

    if (decision === 'CHANGES') {
      await this.stateMachine.transition(tx, {
        bookingId: booking.id,
        to: 'CHANGES_REQUESTED',
        actorId: actor.id,
        reason: cleanComment ?? undefined,
        ip: ctx.ip,
        userAgent: ctx.userAgent,
      });
      return { bookingId: booking.id, seriesId: booking.series_id };
    }

    // Check remaining pending steps after marking this step APPROVED
    const nextPending = allSteps.find((s) => s.id !== step.id && s.decision === 'PENDING') ?? null;
    if (nextPending) {
      return {
        bookingId: booking.id,
        seriesId: booking.series_id,
        nextNotify: nextPending.approver_id
          ? {
              userId: nextPending.approver_id,
              bookingId: booking.id,
              venueId: booking.venue_id,
              stepOrder: nextPending.step_order,
              totalSteps: allSteps.length,
              dedupeKey: `approval-next:${nextPending.id}:${nextPending.approver_id}`,
            }
          : undefined,
      };
    }

    // Final approval granted -> transition UNDER_REVIEW -> APPROVED -> PAYMENT_PENDING | CONFIRMED
    await this.stateMachine.transition(tx, {
      bookingId: booking.id,
      to: 'APPROVED',
      actorId: actor.id,
      reason: cleanComment ?? undefined,
      ip: ctx.ip,
      userAgent: ctx.userAgent,
    });

    const pricePaise = Number(booking.price_paise);
    const depositPaise = Number(booking.deposit_paise);
    const targetAfterApproved = nextStatusAfterFinalApproval({ pricePaise, depositPaise });

    // If deposit_before_approval was already captured and full amount covered, move cleanly to CONFIRMED
    let finalTarget = targetAfterApproved;
    if (finalTarget === 'PAYMENT_PENDING' && booking.deposit_before_approval) {
      const paid = await this.payments.forBooking(booking.id);
      const capturedTotal = paid
        .filter((p) => p.status === 'CAPTURED')
        .reduce((sum, p) => sum + p.amountPaise, 0);
      if (capturedTotal >= pricePaise && capturedTotal >= depositPaise) {
        finalTarget = 'CONFIRMED';
      }
    }

    await this.stateMachine.transition(tx, {
      bookingId: booking.id,
      to: finalTarget,
      actorId: actor.id,
      reason: finalTarget === 'CONFIRMED' ? 'All approvals complete and no further payment due' : 'Awaiting fee/deposit settlement',
      ip: ctx.ip,
      userAgent: ctx.userAgent,
    });

    return { bookingId: booking.id, seriesId: booking.series_id };
  }

  private mapBooking(r: InboxRow): Booking {
    return {
      id: r.id,
      reference: r.reference,
      venueId: r.venue_id,
      requesterId: r.requester_id,
      sponsorId: r.sponsor_id,
      clubId: r.club_id,
      title: r.title,
      description: r.description,
      organiser: r.organiser,
      eventType: r.event_type,
      expectedAttendance: r.expected_attendance,
      status: r.status,
      time: { start: r.start_iso, end: r.end_iso },
      seriesId: r.series_id,
      pricePaise: Number(r.price_paise),
      depositPaise: Number(r.deposit_paise),
      holdExpiresAt: r.hold_expires_at ? r.hold_expires_at.toISOString() : null,
      createdAt: r.created_at.toISOString(),
      updatedAt: r.updated_at.toISOString(),
    };
  }
}
