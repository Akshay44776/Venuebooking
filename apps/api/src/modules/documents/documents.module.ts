import { Controller, Module } from '@nestjs/common';
import { Endpoint } from '../../common/endpoint';
import { notImplemented } from '../../common/errors';

@Controller()
export class DocumentsStubController {
  @Endpoint('documents.presign')
  presign() { return notImplemented(); }
}

@Module({ controllers: [DocumentsStubController] })
export class DocumentsModule {}
