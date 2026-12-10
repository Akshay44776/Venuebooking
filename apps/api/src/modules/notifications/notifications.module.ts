import { Module } from '@nestjs/common';
import { NotificationsWorker } from '../../jobs/notifications/notifications.worker';
import { MediaModule } from '../media/media.module';
import {
  EMAIL_ADAPTER,
  EnvEmailAdapter,
  EnvSmsAdapter,
  PUSH_ADAPTER,
  SMS_ADAPTER,
  WebPushAdapter,
} from './notification-providers';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';

@Module({
  imports: [MediaModule],
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    NotificationsWorker,
    { provide: EMAIL_ADAPTER, useClass: EnvEmailAdapter },
    { provide: SMS_ADAPTER, useClass: EnvSmsAdapter },
    { provide: PUSH_ADAPTER, useClass: WebPushAdapter },
  ],
  exports: [NotificationsService, NotificationsWorker],
})
export class NotificationsModule {}
