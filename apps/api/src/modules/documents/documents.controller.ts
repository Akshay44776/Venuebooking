import { Controller, Req } from '@nestjs/common';
import type { Request } from 'express';
import { CurrentUser } from '../../common/auth';
import { Endpoint, Input } from '../../common/endpoint';
import type { Principal } from '../../common/request';
import { DocumentsService } from './documents.service';

const ctxOf = (req: Request) => ({ ip: req.ip ?? null, userAgent: req.header('user-agent')?.slice(0, 300) ?? null });

@Controller()
export class DocumentsController {
  constructor(private readonly docs: DocumentsService) {}

  @Endpoint('documents.presign')
  presign(
    @Input()
    input: {
      params: { id: string };
      body: { fileName: string; mime: 'application/pdf' | 'image/png' | 'image/jpeg'; sizeBytes: number; sha256: string };
    },
    @CurrentUser() actor: Principal,
    @Req() req: Request,
  ) {
    return this.docs.presignForBooking(actor, input.params.id, input.body, ctxOf(req));
  }
}
