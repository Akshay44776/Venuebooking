import { Module } from '@nestjs/common';
import { VenuesModule } from '../venues/venues.module';
import { MediaController } from './media.controller';
import { MediaService } from './media.service';
import { MEDIA_STORAGE, S3StorageService } from './s3.storage';

/**
 * Real S3/MinIO storage is provided here under MEDIA_STORAGE. The global STORAGE_SERVICE token is
 * still Phase 0's mock until the contract request in docs/contract-requests/phase-1.md is applied
 * (it lives in the frozen common/mocks module). Phase 2 (permission letters) can import this module
 * and inject MEDIA_STORAGE in the meantime.
 */
@Module({
  imports: [VenuesModule],
  controllers: [MediaController],
  providers: [MediaService, { provide: MEDIA_STORAGE, useClass: S3StorageService }],
  exports: [MEDIA_STORAGE, MediaService],
})
export class MediaModule {}
