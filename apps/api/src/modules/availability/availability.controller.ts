import { Controller, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Endpoint, Input } from '../../common/endpoint';
import { AvailabilityService } from './availability.service';
import { SlotEventsService } from './slot-events.service';

@Controller()
export class AvailabilityController {
  constructor(
    private readonly availability: AvailabilityService,
    private readonly events: SlotEventsService,
  ) {}

  @Endpoint('availability.get')
  get(
    @Input() input: { params: { id: string }; query: { from: string; to: string } },
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'no-store');
    return this.availability.getAvailability(input.params.id, input.query.from, input.query.to);
  }

  @Endpoint('events.stream')
  stream(@Req() req: Request, @Res() res: Response) {
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    res.write(': connected\n\n');

    const unsubscribe = this.events.subscribe((payload) => {
      if (!res.writableEnded) {
        res.write(`event: slot\ndata: ${JSON.stringify(payload)}\n\n`);
      }
    });

    const keepAlive = setInterval(() => {
      if (!res.writableEnded) res.write(': ping\n\n');
    }, 25_000);
    keepAlive.unref?.();

    const cleanup = () => {
      clearInterval(keepAlive);
      unsubscribe();
      if (!res.writableEnded) res.end();
    };

    req.on('close', cleanup);
    req.on('aborted', cleanup);
  }
}
