import { Module } from '@nestjs/common';
import { RemindersService } from '../../jobs/reminders/reminders.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { ApprovalsController } from './approvals.controller';
import { ApprovalsService } from './approvals.service';

@Module({
  imports: [NotificationsModule],
  controllers: [ApprovalsController],
  providers: [ApprovalsService, RemindersService],
  exports: [ApprovalsService, RemindersService],
})
export class ApprovalsModule {}
