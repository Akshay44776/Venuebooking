import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { QUEUES, type ScanStatus } from '@sjbit/shared';
import { Queue } from 'bullmq';
import { AuditService } from '../../common/audit.service';
import { assertOwnership } from '../../common/auth';
import { ENV, type Env } from '../../common/env';
import { ApiException } from '../../common/errors';
import { Db, RedisService } from '../../common/infra.module';
import { redisConnection } from '../../common/outbox.relay';
import type { Principal } from '../../common/request';
import type { RequestContext } from '../auth/sessions.service';
import { MEDIA_STORAGE, type S3StorageService } from '../media/s3.storage';

export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
const PRESIGN_USER_LIMIT_PER_MIN = 10;

const ALLOWED_DOC_RULES = new Map<string, { ext: string; fileExts: readonly string[] }>([
  ['application/pdf', { ext: 'pdf', fileExts: ['pdf'] }],
  ['image/png', { ext: 'png', fileExts: ['png'] }],
  ['image/jpeg', { ext: 'jpg', fileExts: ['jpg', 'jpeg'] }],
]);

const sanitizeDocName = (name: string): string => {
  let out = '';
  for (const ch of name) {
    const c = ch.charCodeAt(0);
    if (ch === '<' || ch === '>' || ch === '/' || ch === '\\' || c < 0x20 || c === 0x7f) continue;
    out += ch;
  }
  return out.trim().slice(0, 180) || 'document';
};

@Injectable()
export class DocumentsService implements OnApplicationShutdown {
  private readonly log = new Logger('Documents');
  private queue?: Queue;

  constructor(
    private readonly db: Db,
    private readonly redis: RedisService,
    private readonly audit: AuditService,
    @Inject(MEDIA_STORAGE) private readonly storage: S3StorageService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async onApplicationShutdown() {
    await this.queue?.close();
  }

  private getAntivirusQueue(): Queue | null {
    if (this.env.NODE_ENV === 'test') return null;
    if (!this.queue) {
      this.queue = new Queue(QUEUES.antivirus, { connection: redisConnection(this.env.REDIS_URL) });
      this.queue.on('error', (err) => this.log.warn(err.message));
    }
    return this.queue;
  }

  private async throttlePresign(userId: string): Promise<void> {
    try {
      if (typeof (this.redis.client as { multi?: unknown }).multi !== 'function') return;
      const bucket = `rl:doc-presign:user:${userId}`;
      const res = await this.redis.client.multi().incr(bucket).expire(bucket, 60, 'NX').exec();
      const count = Number(res?.[0]?.[1] ?? 0);
      if (count > PRESIGN_USER_LIMIT_PER_MIN) {
        throw new ApiException('RATE_LIMITED', 'Too many document upload requests. Please try again in a minute.');
      }
    } catch (err) {
      if (err instanceof ApiException) throw err;
    }
  }

  async presignForBooking(
    actor: Principal,
    bookingId: string,
    body: { fileName: string; mime: 'application/pdf' | 'image/png' | 'image/jpeg'; sizeBytes: number; sha256: string },
    ctx: RequestContext = {},
  ) {
    await this.throttlePresign(actor.id);

    if (body.sizeBytes > MAX_DOCUMENT_BYTES) {
      throw new ApiException('VALIDATION_FAILED', 'Permission letters may not exceed 5 MB.', [
        { path: 'body.sizeBytes', message: 'Max size is 5 MB' },
      ]);
    }

    const rule = ALLOWED_DOC_RULES.get(body.mime);
    if (!rule) {
      throw new ApiException('VALIDATION_FAILED', 'Only PDF, PNG, and JPG documents are allowed.', [
        { path: 'body.mime', message: 'Unsupported MIME type' },
      ]);
    }
    const ext = body.fileName.includes('.') ? body.fileName.slice(body.fileName.lastIndexOf('.') + 1).toLowerCase() : '';
    if (!rule.fileExts.includes(ext)) {
      throw new ApiException('VALIDATION_FAILED', 'File extension does not match its content type.', [
        { path: 'body.fileName', message: 'Extension mismatch' },
      ]);
    }

    const { rows } = await this.db.query<{ id: string; requester_id: string; status: string }>(
      `SELECT id, requester_id, status FROM bookings WHERE id = $1`,
      [bookingId],
    );
    const booking = rows[0];
    if (!booking) throw new ApiException('NOT_FOUND', 'Booking not found');
    assertOwnership(actor, [booking.requester_id]);

    if (!['DRAFT', 'HELD', 'SUBMITTED', 'UNDER_REVIEW', 'CHANGES_REQUESTED'].includes(booking.status)) {
      throw new ApiException('INVALID_STATE_TRANSITION', 'Documents cannot be attached to this booking in its current state.');
    }

    const docId = randomUUID();
    const storageKey = `bookings/${bookingId}/docs/${docId}.${rule.ext}`;
    const originalName = sanitizeDocName(body.fileName);

    const signed = await this.storage.presignUpload({
      bucket: 'private',
      key: storageKey,
      mime: body.mime,
      maxBytes: MAX_DOCUMENT_BYTES,
    });

    await this.db.query(
      `INSERT INTO booking_documents (id, booking_id, storage_key, original_name, mime, size_bytes, sha256, scanned_status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'PENDING')`,
      [docId, bookingId, storageKey, originalName, body.mime, body.sizeBytes, body.sha256.toLowerCase()],
    );

    await this.audit.record({
      actorId: actor.id,
      action: 'booking.document_presigned',
      entityType: 'booking_document',
      entityId: docId,
      after: { bookingId, mime: body.mime, sizeBytes: body.sizeBytes },
      ip: ctx.ip,
      userAgent: ctx.userAgent,
    });

    const queue = this.getAntivirusQueue();
    if (queue) {
      await queue.add(
        'document.scan',
        { documentId: docId },
        { jobId: `scan-${docId}`, delay: 5000, attempts: 6, backoff: { type: 'exponential', delay: 4000 } },
      );
    }

    return {
      uploadUrl: signed.uploadUrl,
      fields: signed.fields,
      storageKey,
      expiresAt: signed.expiresAt,
    };
  }

  /**
   * Returns a short-lived signed download URL ONLY after antivirus + magic-byte + SHA-256 scan passed.
   * Unscanned (`PENDING`), `INFECTED`, or `FAILED` files can never be downloaded.
   */
  async getSignedDownloadUrl(actor: Principal, bookingId: string, documentId: string): Promise<string> {
    const { rows } = await this.db.query<{
      id: string;
      storage_key: string;
      scanned_status: ScanStatus;
      requester_id: string;
      sponsor_id: string | null;
    }>(
      `SELECT d.id, d.storage_key, d.scanned_status, b.requester_id, b.sponsor_id
         FROM booking_documents d
         JOIN bookings b ON b.id = d.booking_id
        WHERE d.id = $1 AND d.booking_id = $2`,
      [documentId, bookingId],
    );
    const row = rows[0];
    if (!row) throw new ApiException('NOT_FOUND', 'Document not found');
    assertOwnership(actor, [row.requester_id, row.sponsor_id]);

    if (row.scanned_status !== 'CLEAN') {
      throw new ApiException(
        'FORBIDDEN',
        row.scanned_status === 'INFECTED'
          ? 'This document failed security scanning and cannot be downloaded.'
          : 'Document security scan is still pending or failed. Download blocked.',
        { reason: `SCAN_STATUS_${row.scanned_status}` },
      );
    }

    return this.storage.signedReadUrl(row.storage_key, 120);
  }
}
