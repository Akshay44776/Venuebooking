import { Controller, Req } from '@nestjs/common';
import type { BookingStatus } from '@sjbit/shared';
import type { Request } from 'express';
import { CurrentUser } from '../../common/auth';
import { Endpoint, Input } from '../../common/endpoint';
import type { Principal } from '../../common/request';
import type { AddonInput } from '../pricing/pricing-rules';
import { BookingsService } from './bookings.service';

const ctxOf = (req: Request) => ({ ip: req.ip ?? null, userAgent: req.header('user-agent')?.slice(0, 300) ?? null });

@Controller()
export class BookingsController {
  constructor(private readonly bookings: BookingsService) {}

  @Endpoint('bookings.hold')
  hold(
    @Input() input: { body: { venueId: string; time: { start: string; end: string } } },
    @CurrentUser() actor: Principal,
    @Req() req: Request,
  ) {
    return this.bookings.hold(actor, input.body, ctxOf(req));
  }

  @Endpoint('bookings.releaseHold')
  async releaseHold(@Input() input: { params: { id: string } }, @CurrentUser() actor: Principal, @Req() req: Request) {
    await this.bookings.releaseHold(actor, input.params.id, ctxOf(req));
    return { ok: true as const };
  }

  @Endpoint('bookings.create')
  create(
    @Input()
    input: {
      body: {
        holdId: string;
        title: string;
        description?: string;
        organiser?: string;
        eventType?: string;
        expectedAttendance?: number;
        sponsorId?: string;
        clubId?: string;
        addons?: AddonInput[];
        recurrenceRule?: string;
      };
    },
    @CurrentUser() actor: Principal,
    @Req() req: Request,
  ) {
    return this.bookings.create(actor, input.body, ctxOf(req));
  }

  @Endpoint('bookings.update')
  update(
    @Input()
    input: {
      params: { id: string };
      body: {
        title?: string;
        description?: string;
        organiser?: string;
        eventType?: string;
        expectedAttendance?: number;
        sponsorId?: string;
        clubId?: string;
        addons?: AddonInput[];
      };
    },
    @CurrentUser() actor: Principal,
    @Req() req: Request,
  ) {
    return this.bookings.update(actor, input.params.id, input.body, ctxOf(req));
  }

  @Endpoint('bookings.reschedule')
  reschedule(
    @Input() input: { params: { id: string }; body: { time: { start: string; end: string }; reason?: string } },
    @CurrentUser() actor: Principal,
    @Req() req: Request,
  ) {
    return this.bookings.reschedule(actor, input.params.id, input.body, ctxOf(req));
  }

  @Endpoint('bookings.list')
  list(
    @Input() input: { query: { cursor?: string; limit: number; status?: BookingStatus; venueId?: string } },
    @CurrentUser() actor: Principal,
  ) {
    return this.bookings.list(actor, input.query);
  }

  @Endpoint('bookings.get')
  get(@Input() input: { params: { id: string } }, @CurrentUser() actor: Principal) {
    return this.bookings.getById(actor, input.params.id);
  }
}
