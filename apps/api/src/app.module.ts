import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { AuthGuard } from './common/auth';
import { ZodValidationInterceptor } from './common/endpoint';
import { ApiExceptionFilter } from './common/errors';
import { CsrfGuard, RateLimitGuard } from './common/guards';
import { IdempotencyInterceptor } from './common/idempotency';
import { InfraController } from './common/infra.controller';
import { InfraModule } from './common/infra.module';
import { MocksModule } from './common/mocks/mocks.module';
import { OutboxRelay } from './common/outbox.relay';
import { AdminModule } from './modules/admin/admin.module';
import { ApprovalsModule } from './modules/approvals/approvals.module';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { AvailabilityModule } from './modules/availability/availability.module';
import { BookingStateModule } from './modules/booking-state/booking-state.module';
import { BookingsModule } from './modules/bookings/bookings.module';
import { CheckinModule } from './modules/checkin/checkin.module';
import { DocumentsModule } from './modules/documents/documents.module';
import { FeedbackModule } from './modules/feedback/feedback.module';
import { MediaModule } from './modules/media/media.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { PricingModule } from './modules/pricing/pricing.module';
import { ReportsModule } from './modules/reports/reports.module';
import { TicketsModule } from './modules/tickets/tickets.module';
import { UsersModule } from './modules/users/users.module';
import { VenuesModule } from './modules/venues/venues.module';
import { WaitlistModule } from './modules/waitlist/waitlist.module';
import { WebhooksModule } from './modules/webhooks/webhooks.module';

/**
 * Root NestJS module. Frozen after Phase 0: all phase modules are registered here.
 */
@Module({
  imports: [
    InfraModule,
    MocksModule,
    AuditModule,
    BookingStateModule,
    // Phase 1
    AuthModule,
    UsersModule,
    VenuesModule,
    MediaModule,
    // Phase 2
    AvailabilityModule,
    PricingModule,
    BookingsModule,
    DocumentsModule,
    WaitlistModule,
    // Phase 3
    ApprovalsModule,
    NotificationsModule,
    // Phase 4
    PaymentsModule,
    WebhooksModule,
    TicketsModule,
    CheckinModule,
    // Phase 6
    AdminModule,
    ReportsModule,
    FeedbackModule,
  ],
  controllers: [InfraController],
  providers: [
    OutboxRelay,
    { provide: APP_GUARD, useClass: RateLimitGuard },
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_INTERCEPTOR, useClass: ZodValidationInterceptor },
    { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor },
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
  ],
})
export class AppModule {}
