import { Controller, Res } from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUser } from '../../common/auth';
import { Endpoint, Input } from '../../common/endpoint';
import type { Principal } from '../../common/request';
import { TicketsService } from './tickets.service';

@Controller()
export class TicketsController {
  constructor(private readonly tickets: TicketsService) {}

  @Endpoint('tickets.pdf')
  async pdf(@Input() input: { params: { id: string } }, @CurrentUser() actor: Principal, @Res() res: Response) {
    const out = await this.tickets.getTicketPdf(actor, input.params.id);
    res
      .status(200)
      .setHeader('Content-Type', 'application/pdf')
      .setHeader('Content-Disposition', `attachment; filename="${out.filename}"`)
      .setHeader('Cache-Control', 'private, no-store')
      .send(out.bytes);
  }

  @Endpoint('tickets.invoice')
  async invoice(@Input() input: { params: { id: string } }, @CurrentUser() actor: Principal, @Res() res: Response) {
    const out = await this.tickets.getInvoicePdf(actor, input.params.id);
    res
      .status(200)
      .setHeader('Content-Type', 'application/pdf')
      .setHeader('Content-Disposition', `attachment; filename="${out.filename}"`)
      .setHeader('Cache-Control', 'private, no-store')
      .send(out.bytes);
  }

  @Endpoint('tickets.ics')
  async ics(@Input() input: { params: { id: string } }, @CurrentUser() actor: Principal, @Res() res: Response) {
    const out = await this.tickets.getIcsFile(actor, input.params.id);
    res
      .status(200)
      .setHeader('Content-Type', 'text/calendar; charset=utf-8')
      .setHeader('Content-Disposition', `attachment; filename="${out.filename}"`)
      .setHeader('Cache-Control', 'private, no-store')
      .send(out.content);
  }
}
