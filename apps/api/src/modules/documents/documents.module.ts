import { Module } from '@nestjs/common';
import { AntivirusService } from '../../jobs/antivirus/antivirus.service';
import { MediaModule } from '../media/media.module';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';

@Module({
  imports: [MediaModule],
  controllers: [DocumentsController],
  providers: [DocumentsService, AntivirusService],
  exports: [DocumentsService, AntivirusService],
})
export class DocumentsModule {}
