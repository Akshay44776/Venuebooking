import { Inject, Injectable } from '@nestjs/common';
import type { BookingStatus, UserRole } from '@sjbit/shared';
import { assertOwnership, isAdmin } from '../../common/auth';
import { ENV, type Env } from '../../common/env';
import { ApiException } from '../../common/errors';
import { Db } from '../../common/infra.module';
import type { Principal } from '../../common/request';
import { PdfGeneratorService } from '../../jobs/pdf/pdf.service';
import { buildIcsContent, createSignedQrToken } from './tickets-rules';

interface BookingTicketRow {
  id: string;
  reference: string;
  venue_id: string;
  requester_id: string;
  sponsor_id: string | null;
  status: BookingStatus;
  title: string;
  venue_name: string;
  start_iso: string;
  end_iso: string;
  requester_role: UserRole;
}

@Injectable()
export class TicketsService {
  constructor(
    private readonly db: Db,
    private readonly pdf: PdfGeneratorService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  private async loadAndAuthorize(actor: Principal, bookingId: string): Promise<BookingTicketRow> {
    const { rows } = await this.db.query<BookingTicketRow>(
      `SELECT b.id, b.reference, b.venue_id, b.requester_id, b.sponsor_id, b.status, b.title, v.name AS venue_name,
              to_char(lower(b.time_range) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS start_iso,
              to_char(upper(b.time_range) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS end_iso,
              u.role AS requester_role
         FROM bookings b
         JOIN venues v ON v.id = b.venue_id
         JOIN users u ON u.id = b.requester_id
        WHERE b.id = $1`,
      [bookingId],
    );
    const b = rows[0];
    if (!b) throw new ApiException('NOT_FOUND', 'Booking not found');

    if (!isAdmin(actor)) {
      const { rows: mgr } = await this.db.query(
        `SELECT 1 FROM venue_managers WHERE venue_id = $1 AND user_id = $2`,
        [b.venue_id, actor.id],
      );
      if (mgr.length === 0) {
        assertOwnership(actor, [b.requester_id, b.sponsor_id]);
      }
    }
    return b;
  }

  async getSignedQrTokenForBooking(actor: Principal, bookingId: string): Promise<string> {
    const b = await this.loadAndAuthorize(actor, bookingId);
    if (b.status !== 'CONFIRMED' && b.status !== 'COMPLETED') {
      throw new ApiException('INVALID_STATE_TRANSITION', 'Tickets are issued only after booking confirmation.');
    }
    return createSignedQrToken(
      { bookingId: b.id, venueId: b.venue_id, reference: b.reference, startIso: b.start_iso, endIso: b.end_iso },
      this.env.QR_SIGNING_SECRET,
    );
  }

  async getTicketPdf(actor: Principal, bookingId: string): Promise<{ filename: string; bytes: Buffer }> {
    const b = await this.loadAndAuthorize(actor, bookingId);
    if (b.status !== 'CONFIRMED' && b.status !== 'COMPLETED') {
      throw new ApiException('INVALID_STATE_TRANSITION', 'Ticket PDF is available only for confirmed bookings.');
    }
    const bytes = await this.pdf.ensureTicketPdfStored(b.id);
    return { filename: `ticket-${b.reference}.pdf`, bytes };
  }

  async getInvoicePdf(actor: Principal, bookingId: string): Promise<{ filename: string; bytes: Buffer }> {
    const b = await this.loadAndAuthorize(actor, bookingId);
    const { rows: payRows } = await this.db.query(
      `SELECT 1 FROM payments WHERE booking_id = $1 AND status IN ('CAPTURED', 'PARTIALLY_REFUNDED', 'REFUNDED') LIMIT 1`,
      [b.id],
    );
    if (payRows.length === 0 && b.status !== 'CONFIRMED' && b.status !== 'COMPLETED') {
      throw new ApiException('INVALID_STATE_TRANSITION', 'Invoice is generated after payment or booking confirmation.');
    }

    const includeSeries = actor.role === 'CLUB_LEAD' || b.requester_role === 'CLUB_LEAD' || isAdmin(actor);
    const { invoiceNumber, bytes } = await this.pdf.ensureInvoiceStored(b.id, includeSeries);
    return { filename: `invoice-${invoiceNumber}.pdf`, bytes };
  }

  async getIcsFile(actor: Principal, bookingId: string): Promise<{ filename: string; content: string }> {
    const b = await this.loadAndAuthorize(actor, bookingId);
    if (b.status !== 'CONFIRMED' && b.status !== 'COMPLETED') {
      throw new ApiException('INVALID_STATE_TRANSITION', 'Calendar files are available only for confirmed bookings.');
    }
    const content = buildIcsContent({
      bookingId: b.id,
      reference: b.reference,
      title: b.title,
      venueName: b.venue_name,
      startIso: b.start_iso,
      endIso: b.end_iso,
    });
    return { filename: `booking-${b.reference}.ics`, content };
  }
}
