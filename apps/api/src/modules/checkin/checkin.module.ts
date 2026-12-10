import { Module } from '@nestjs/common';
import { AttendanceService } from '../../jobs/attendance/attendance.service';
import { CheckinController } from './checkin.controller';
import { CheckinService } from './checkin.service';

@Module({
  controllers: [CheckinController],
  providers: [CheckinService, AttendanceService],
  exports: [CheckinService, AttendanceService],
})
export class CheckinModule {}
