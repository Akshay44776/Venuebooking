import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { QUEUES, type BookingEventPayload } from '@sjbit/shared';
import { Worker } from 'bullmq';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { toBuffer } from 'qrcode';
import { ENV, type Env } from '../../common/env';
import { Db } from '../../common/infra.module';
import { redisConnection } from '../../common/outbox.relay';
import { MEDIA_STORAGE, type S3StorageService } from '../../modules/media/s3.storage';
import { formatInvoiceNumber } from '../../modules/payments/payment-rules';
import { createSignedQrToken, formatIstStamp } from '../../modules/tickets/tickets-rules';

export interface TicketPdfInput {
  reference: string;
  title: string;
  venueName: string;
  startIso: string;
  endIso: string;
  qrToken: string;
}

export interface InvoicePdfInput {
  invoiceNumber: string;
  reference: string;
  title: string;
  venueName: string;
  startIso: string;
  endIso: string;
  totalPaise: number;
  paidPaise: number;
  gstPercent: number;
  gstin: string | null;
  groupCount: number;
}

const formatInr = (paise: number): string => `INR ${(paise / 100).toFixed(2)}`;

/** Generates a printable Stage Lights PDF pass with embedded QR PNG (zero PII). */
export async function generateTicketPdfBytes(input: TicketPdfInput): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 420]);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const regular = await doc.embedFont(StandardFonts.Helvetica);

  // Header band
  page.drawRectangle({ x: 0, y: 340, width: 595, height: 80, color: rgb(0.03, 0.04, 0.12) });
  page.drawText('SJBIT VENUE STAGE - ADMISSION PASS', {
    x: 36,
    y: 382,
    size: 16,
    font: bold,
    color: rgb(0.95, 0.84, 0.54),
  });
  page.drawText(`Reference: ${input.reference}`, {
    x: 36,
    y: 358,
    size: 11,
    font: regular,
    color: rgb(0.96, 0.95, 0.91),
  });

  // Booking details
  page.drawText('Event', { x: 36, y: 295, size: 10, font: bold, color: rgb(0.4, 0.43, 0.52) });
  page.drawText(input.title.slice(0, 56), { x: 36, y: 277, size: 15, font: bold, color: rgb(0.06, 0.09, 0.2) });

  page.drawText('Venue', { x: 36, y: 242, size: 10, font: bold, color: rgb(0.4, 0.43, 0.52) });
  page.drawText(input.venueName.slice(0, 56), { x: 36, y: 224, size: 13, font: regular, color: rgb(0.06, 0.09, 0.2) });

  page.drawText('Start (Asia/Kolkata)', { x: 36, y: 186, size: 10, font: bold, color: rgb(0.4, 0.43, 0.52) });
  page.drawText(formatIstStamp(input.startIso), { x: 36, y: 168, size: 12, font: regular, color: rgb(0.06, 0.09, 0.2) });

  page.drawText('End (Asia/Kolkata)', { x: 36, y: 132, size: 10, font: bold, color: rgb(0.4, 0.43, 0.52) });
  page.drawText(formatIstStamp(input.endIso), { x: 36, y: 114, size: 12, font: regular, color: rgb(0.06, 0.09, 0.2) });

  const qrPng = await toBuffer(input.qrToken, { width: 220, margin: 4, errorCorrectionLevel: 'M' });
  const qrImg = await doc.embedPng(qrPng);
  page.drawImage(qrImg, { x: 385, y: 120, width: 170, height: 170 });
  page.drawText('Present at venue gate', { x: 410, y: 100, size: 9, font: regular, color: rgb(0.4, 0.43, 0.52) });

  return Buffer.from(await doc.save());
}

/** Generates a sequential GST-aware PDF receipt / tax invoice. */
export async function generateInvoicePdfBytes(input: InvoicePdfInput): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 700]);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const regular = await doc.embedFont(StandardFonts.Helvetica);

  page.drawRectangle({ x: 0, y: 615, width: 595, height: 85, color: rgb(0.06, 0.09, 0.2) });
  page.drawText('SJBIT CAMPUS VENUE BOOKING - TAX INVOICE / RECEIPT [CONFIRM]', {
    x: 36,
    y: 660,
    size: 13,
    font: bold,
    color: rgb(0.95, 0.84, 0.54),
  });
  page.drawText(`Invoice #: ${input.invoiceNumber}   |   Booking: ${input.reference}`, {
    x: 36,
    y: 636,
    size: 10,
    font: regular,
    color: rgb(0.95, 0.95, 0.92),
  });

  let y = 570;
  const line = (label: string, val: string, isBold = false) => {
    page.drawText(label, { x: 36, y, size: 11, font: isBold ? bold : regular, color: rgb(0.15, 0.18, 0.28) });
    page.drawText(val, { x: 340, y, size: 11, font: isBold ? bold : regular, color: rgb(0.06, 0.09, 0.2) });
    y -= 26;
  };

  line('Venue', input.venueName.slice(0, 44));
  line('Reservation Title', input.title.slice(0, 44));
  line('Schedule (IST)', formatIstStamp(input.startIso));
  if (input.groupCount > 1) {
    line('Series / Group Occurrences', `${input.groupCount} sessions consolidated`);
  }
  if (input.gstin) {
    line('Institution GSTIN [CONFIRM]', input.gstin);
  }
  if (input.gstPercent > 0) {
    line(`Included GST Rate [CONFIRM]`, `${input.gstPercent}%`);
  }
  y -= 10;
  line('Total Booking Tariff', formatInr(input.totalPaise), true);
  line('Total Captured Payments', formatInr(input.paidPaise), true);

  return Buffer.from(await doc.save());
}

@Injectable()
export class PdfGeneratorService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('PdfWorker');
  private worker?: Worker<BookingEventPayload>;

  constructor(
    private readonly db: Db,
    @Inject(MEDIA_STORAGE) private readonly storage: S3StorageService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap() {
    if (this.env.NODE_ENV === 'test') return;
    try {
      this.worker = new Worker<BookingEventPayload>(
        QUEUES.pdf,
        async (job) => {
          if (!job.data?.bookingId) return;
          if (job.name === 'booking.confirmed') {
            await this.ensureTicketPdfStored(job.data.bookingId);
          }
          if (job.name === 'booking.confirmed' || job.name === 'payment.captured') {
            await this.ensureInvoiceStored(job.data.bookingId);
          }
        },
        { connection: redisConnection(this.env.REDIS_URL), concurrency: 3 },
      );
      this.worker.on('error', (err) => this.log.warn(`PDF worker error: ${err.message}`));
    } catch (err) {
      this.log.warn(`PDF worker skipped: ${String(err)}`);
    }
  }

  async onApplicationShutdown() {
    await this.worker?.close();
  }

  async ensureTicketPdfStored(bookingId: string): Promise<Buffer> {
    const { rows } = await this.db.query<{
      id: string;
      reference: string;
      venue_id: string;
      title: string;
      venue_name: string;
      start_iso: string;
      end_iso: string;
    }>(
      `SELECT b.id, b.reference, b.venue_id, b.title, v.name AS venue_name,
              to_char(lower(b.time_range) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS start_iso,
              to_char(upper(b.time_range) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS end_iso
         FROM bookings b
         JOIN venues v ON v.id = b.venue_id
        WHERE b.id = $1`,
      [bookingId],
    );
    const b = rows[0];
    if (!b) throw new Error(`Booking ${bookingId} not found`);
    const qrToken = createSignedQrToken(
      {
        bookingId: b.id,
        venueId: b.venue_id,
        reference: b.reference,
        startIso: b.start_iso,
        endIso: b.end_iso,
      },
      this.env.QR_SIGNING_SECRET,
    );
    const bytes = await generateTicketPdfBytes({
      reference: b.reference,
      title: b.title,
      venueName: b.venue_name,
      startIso: b.start_iso,
      endIso: b.end_iso,
      qrToken,
    });
    await this.storage.write('private', `bookings/${b.id}/ticket.pdf`, bytes, 'application/pdf').catch(() => undefined);
    return bytes;
  }

  async ensureInvoiceStored(bookingId: string, includeSeries = false): Promise<{ invoiceNumber: string; bytes: Buffer }> {
    const { rows } = await this.db.query<{
      id: string;
      reference: string;
      title: string;
      venue_name: string;
      series_id: string | null;
      price_paise: string;
      start_iso: string;
      end_iso: string;
    }>(
      `SELECT b.id, b.reference, b.title, v.name AS venue_name, b.series_id, b.price_paise::text AS price_paise,
              to_char(lower(b.time_range) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS start_iso,
              to_char(upper(b.time_range) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS end_iso
         FROM bookings b
         JOIN venues v ON v.id = b.venue_id
        WHERE b.id = $1`,
      [bookingId],
    );
    const b = rows[0];
    if (!b) throw new Error(`Booking ${bookingId} not found`);

    const invoiceNumber = await this.db.tx(async (tx) => {
      const { rows: existing } = await tx.query<{ number: string }>(
        `SELECT number FROM invoices WHERE booking_id = $1 ORDER BY created_at DESC LIMIT 1`,
        [bookingId],
      );
      if (existing[0]) return existing[0].number;

      const { rows: seqRows } = await tx.query<{ seq: string }>(
        `SELECT nextval('booking_reference_seq')::text AS seq`,
      );
      const number = formatInvoiceNumber(Number(seqRows[0]!.seq));
      const storageKey = `bookings/${bookingId}/invoice-${number}.pdf`;
      const { rows: pRows } = await tx.query<{ id: string }>(
        `SELECT id FROM payments WHERE booking_id = $1 AND status IN ('CAPTURED','PARTIALLY_REFUNDED','REFUNDED') ORDER BY captured_at DESC NULLS LAST LIMIT 1`,
        [bookingId],
      );

      await tx.query(
        `INSERT INTO invoices (number, booking_id, payment_id, storage_key)
         VALUES ($1, $2, $3, $4)`,
        [number, bookingId, pRows[0]?.id ?? null, storageKey],
      );
      return number;
    });

    let totalPaise = Number(b.price_paise);
    let groupCount = 1;
    let targetIds = [bookingId];
    if (includeSeries && b.series_id) {
      const { rows: sibs } = await this.db.query<{ id: string; price_paise: string }>(
        `SELECT id, price_paise::text AS price_paise FROM bookings WHERE series_id = $1 AND status NOT IN ('CANCELLED','REJECTED','EXPIRED')`,
        [b.series_id],
      );
      if (sibs.length > 0) {
        groupCount = sibs.length;
        targetIds = sibs.map((s) => s.id);
        totalPaise = sibs.reduce((sum, s) => sum + Number(s.price_paise), 0);
      }
    }

    const { rows: paidRows } = await this.db.query<{ paid: string }>(
      `SELECT COALESCE(sum(amount_paise), 0)::text AS paid
         FROM payments
        WHERE booking_id = ANY($1::uuid[]) AND status IN ('CAPTURED', 'PARTIALLY_REFUNDED', 'REFUNDED')`,
      [targetIds],
    );
    const paidPaise = Number(paidRows[0]?.paid ?? 0);

    let gstPercent = 0;
    let gstin: string | null = null;
    try {
      const { rows: settings } = await this.db.query<{ key: string; value: unknown }>(
        `SELECT key, value FROM system_settings WHERE key IN ('pricing.gst_percent', 'invoices.gstin')`,
      );
      for (const s of settings) {
        if (s.key === 'pricing.gst_percent' && typeof s.value === 'number') gstPercent = s.value;
        if (s.key === 'invoices.gstin' && typeof s.value === 'string') gstin = s.value;
      }
    } catch {
      // Optional settings
    }

    const bytes = await generateInvoicePdfBytes({
      invoiceNumber,
      reference: b.reference,
      title: b.title,
      venueName: b.venue_name,
      startIso: b.start_iso,
      endIso: b.end_iso,
      totalPaise,
      paidPaise,
      gstPercent,
      gstin,
      groupCount,
    });

    await this.storage.write('private', `bookings/${bookingId}/invoice-${invoiceNumber}.pdf`, bytes, 'application/pdf').catch(() => undefined);
    return { invoiceNumber, bytes };
  }
}
