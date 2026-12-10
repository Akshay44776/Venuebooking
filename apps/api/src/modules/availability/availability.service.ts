import { Injectable } from '@nestjs/common';
import type { AvailabilityResponse, BusyBlock } from '@sjbit/shared';
import { ApiException } from '../../common/errors';
import { Db } from '../../common/infra.module';

interface VenueMetaRow {
  id: string;
  buffer_minutes: number;
  is_active: boolean;
}

interface RangeRow {
  start_iso: string;
  end_iso: string;
  kind: 'booked' | 'held';
}

interface BlackoutRow {
  start_iso: string;
  end_iso: string;
}

@Injectable()
export class AvailabilityService {
  constructor(private readonly db: Db) {}

  async getAvailability(venueId: string, from: string, to: string): Promise<AvailabilityResponse> {
    if (Date.parse(to) <= Date.parse(from)) {
      throw new ApiException('VALIDATION_FAILED', 'End instant must be after start instant', [
        { path: 'query.to', message: 'to must be after from' },
      ]);
    }

    const { rows: venues } = await this.db.query<VenueMetaRow>(
      `SELECT id, buffer_minutes, is_active FROM venues WHERE id = $1 AND deleted_at IS NULL`,
      [venueId],
    );
    const venue = venues[0];
    if (!venue?.is_active) {
      throw new ApiException('NOT_FOUND', 'Venue not found');
    }

    // Never expose requester_id, titles, or event details — only busy blocks and kinds.
    const { rows: bookingRows } = await this.db.query<RangeRow>(
      `SELECT to_char(lower(blocked_range) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS start_iso,
              to_char(upper(blocked_range) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS end_iso,
              CASE WHEN status = 'HELD' THEN 'held' ELSE 'booked' END AS kind
         FROM bookings
        WHERE venue_id = $1
          AND blocked_range && tstzrange($2::timestamptz, $3::timestamptz, '[)')
          AND (
            status IN ('SUBMITTED', 'UNDER_REVIEW', 'CHANGES_REQUESTED', 'APPROVED', 'PAYMENT_PENDING', 'CONFIRMED')
            OR (status = 'HELD' AND (hold_expires_at IS NULL OR hold_expires_at > now()))
          )
        ORDER BY lower(blocked_range) ASC`,
      [venueId, from, to],
    );

    const { rows: blackoutRows } = await this.db.query<BlackoutRow>(
      `SELECT to_char(starts_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS start_iso,
              to_char(ends_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS end_iso
         FROM blackout_dates
        WHERE (venue_id = $1 OR venue_id IS NULL)
          AND starts_at < $3::timestamptz
          AND ends_at > $2::timestamptz
        ORDER BY starts_at ASC`,
      [venueId, from, to],
    );

    const busy: BusyBlock[] = [
      ...bookingRows.map((r) => ({ start: r.start_iso, end: r.end_iso, kind: r.kind })),
      ...blackoutRows.map((b) => ({ start: b.start_iso, end: b.end_iso, kind: 'blackout' as const })),
    ].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));

    return {
      venueId: venue.id,
      from,
      to,
      bufferMinutes: venue.buffer_minutes,
      busy,
    };
  }
}
