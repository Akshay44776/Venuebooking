import { Controller, Res } from '@nestjs/common';
import type { VenueType } from '@sjbit/shared';
import type { Request, Response } from 'express';
import { Req } from '@nestjs/common';
import { CurrentUser } from '../../common/auth';
import { Endpoint, Input } from '../../common/endpoint';
import type { Principal } from '../../common/request';
import { type ListVenuesQuery, type VenueWriteBody, VenuesService } from './venues.service';

const PUBLIC_CACHE = 'public, max-age=15, stale-while-revalidate=60';
const ctxOf = (req: Request) => ({ ip: req.ip ?? null, userAgent: req.header('user-agent')?.slice(0, 300) ?? null });

@Controller()
export class VenuesController {
  constructor(private readonly venues: VenuesService) {}

  @Endpoint('venues.list')
  list(
    @Input() input: { query: { cursor?: string; limit: number; type?: VenueType; minCapacity?: number; q?: string } },
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', PUBLIC_CACHE);
    const query: ListVenuesQuery = input.query;
    return this.venues.list(query);
  }

  @Endpoint('venues.get')
  get(@Input() input: { params: { slug: string } }, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', PUBLIC_CACHE);
    return this.venues.getBySlug(input.params.slug);
  }

  @Endpoint('adminVenues.create')
  create(@Input() input: { body: VenueWriteBody }, @CurrentUser() actor: Principal, @Req() req: Request) {
    return this.venues.create(actor, input.body, ctxOf(req));
  }

  @Endpoint('adminVenues.update')
  update(@Input() input: { params: { id: string }; body: Partial<VenueWriteBody> }, @CurrentUser() actor: Principal, @Req() req: Request) {
    return this.venues.update(actor, input.params.id, input.body, ctxOf(req));
  }

  @Endpoint('adminVenues.delete')
  async remove(@Input() input: { params: { id: string } }, @CurrentUser() actor: Principal, @Req() req: Request) {
    await this.venues.softDelete(actor, input.params.id, ctxOf(req));
    return { ok: true as const };
  }
}
