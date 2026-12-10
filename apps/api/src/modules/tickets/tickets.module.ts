import { Module } from '@nestjs/common';
import { PdfGeneratorService } from '../../jobs/pdf/pdf.service';
import { MediaModule } from '../media/media.module';
import { TicketsController } from './tickets.controller';
import { TicketsService } from './tickets.service';

@Module({
  imports: [MediaModule],
  controllers: [TicketsController],
  providers: [TicketsService, PdfGeneratorService],
  exports: [TicketsService, PdfGeneratorService],
})
export class TicketsModule {}
