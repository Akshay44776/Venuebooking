import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { Socket } from 'node:net';
import { QUEUES, type ScanStatus } from '@sjbit/shared';
import { Worker } from 'bullmq';
import { AuditService } from '../../common/audit.service';
import { ENV, type Env } from '../../common/env';
import { Db } from '../../common/infra.module';
import { redisConnection } from '../../common/outbox.relay';
import { sha256HexBuffer, sniffDocumentMime } from '../../modules/documents/doc-sniff';
import { MAX_DOCUMENT_BYTES } from '../../modules/documents/documents.service';
import { MEDIA_STORAGE, type S3StorageService } from '../../modules/media/s3.storage';

interface DocRow {
  id: string;
  booking_id: string;
  storage_key: string;
  mime: string;
  size_bytes: string;
  sha256: string;
  scanned_status: ScanStatus;
}

export type ClamScanVerdict = 'OK' | 'INFECTED' | 'ERROR';

export async function scanBufferWithClamAv(host: string, port: number, data: Buffer): Promise<ClamScanVerdict> {
  return new Promise((resolve) => {
    const socket = new Socket();
    let settled = false;
    const done = (v: ClamScanVerdict) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(v);
    };

    socket.setTimeout(15_000, () => done('ERROR'));
    socket.on('error', () => done('ERROR'));

    let response = '';
    socket.on('data', (chunk) => {
      response += chunk.toString('utf8');
      if (response.includes('\0') || response.includes('\n')) {
        if (response.includes('FOUND')) done('INFECTED');
        else if (response.includes('OK')) done('OK');
        else done('ERROR');
      }
    });

    socket.on('end', () => {
      if (response.includes('FOUND')) done('INFECTED');
      else if (response.includes('OK')) done('OK');
      else done('ERROR');
    });

    socket.connect(port, host, () => {
      socket.write('zINSTREAM\0');
      const chunkSize = 32 * 1024;
      for (let offset = 0; offset < data.length; offset += chunkSize) {
        const slice = data.subarray(offset, offset + chunkSize);
        const header = Buffer.alloc(4);
        header.writeUInt32BE(slice.length, 0);
        socket.write(header);
        socket.write(slice);
      }
      socket.write(Buffer.alloc(4));
    });
  });
}

@Injectable()
export class AntivirusService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('Antivirus');
  private worker?: Worker<{ documentId: string }>;

  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    @Inject(MEDIA_STORAGE) private readonly storage: S3StorageService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap() {
    if (this.env.NODE_ENV === 'test') return;
    try {
      this.worker = new Worker<{ documentId: string }>(
        QUEUES.antivirus,
        async (job) => {
          if (job.data?.documentId) await this.scanDocument(job.data.documentId);
        },
        { connection: redisConnection(this.env.REDIS_URL) },
      );
      this.worker.on('error', (err) => this.log.warn(`Antivirus worker error: ${err.message}`));
    } catch (err) {
      this.log.warn(`Antivirus worker skipped: ${String(err)}`);
    }
  }

  async onApplicationShutdown() {
    await this.worker?.close();
  }

  async scanDocument(
    documentId: string,
    scanner: (buf: Buffer) => Promise<ClamScanVerdict> = async (buf) => {
      const host = this.env.CLAMAV_HOST.trim();
      if (!host) {
        return this.env.NODE_ENV === 'production' ? 'ERROR' : 'OK';
      }
      return scanBufferWithClamAv(host, 3310, buf);
    },
  ): Promise<ScanStatus> {
    const { rows } = await this.db.query<DocRow>(
      `SELECT id, booking_id, storage_key, mime, size_bytes::text AS size_bytes, sha256, scanned_status
         FROM booking_documents WHERE id = $1`,
      [documentId],
    );
    const doc = rows[0];
    if (!doc) return 'FAILED';

    const head = await this.storage.head('private', doc.storage_key);
    if (!head || head.size <= 0 || head.size > MAX_DOCUMENT_BYTES || head.size !== Number(doc.size_bytes)) {
      await this.markAndDiscard(doc, 'FAILED', 'Upload missing or size mismatch');
      return 'FAILED';
    }

    const bytes = await this.storage.read('private', doc.storage_key, MAX_DOCUMENT_BYTES);
    const sniffed = sniffDocumentMime(bytes);
    const actualSha = sha256HexBuffer(bytes);
    if (!sniffed || sniffed !== doc.mime || actualSha !== doc.sha256.toLowerCase()) {
      await this.markAndDiscard(doc, 'FAILED', 'Magic-byte or SHA-256 verification failed');
      return 'FAILED';
    }

    const verdict = await scanner(bytes);
    if (verdict === 'INFECTED') {
      await this.markAndDiscard(doc, 'INFECTED', 'Malware signature detected by ClamAV');
      return 'INFECTED';
    }
    if (verdict !== 'OK') {
      await this.db.query(`UPDATE booking_documents SET scanned_status = 'FAILED' WHERE id = $1`, [doc.id]);
      return 'FAILED';
    }

    await this.db.query(`UPDATE booking_documents SET scanned_status = 'CLEAN' WHERE id = $1`, [doc.id]);
    await this.audit.record({
      actorId: null,
      action: 'booking.document_clean',
      entityType: 'booking_document',
      entityId: doc.id,
      after: { bookingId: doc.booking_id },
    });
    return 'CLEAN';
  }

  private async markAndDiscard(doc: DocRow, status: ScanStatus, reason: string): Promise<void> {
    await this.storage.remove('private', doc.storage_key).catch(() => undefined);
    await this.db.query(`UPDATE booking_documents SET scanned_status = $2 WHERE id = $1`, [doc.id, status]);
    await this.audit.record({
      actorId: null,
      action: 'booking.document_rejected',
      entityType: 'booking_document',
      entityId: doc.id,
      after: { bookingId: doc.booking_id, status, reason },
    });
  }
}
