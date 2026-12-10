import { Injectable, Logger } from '@nestjs/common';
import type { NotificationChannel, NotificationService } from '@sjbit/shared';

/** Phase 0 mock notification service. Phase 3 replaces this with BullMQ + SMTP/SMS/WebPush. */
@Injectable()
export class MockNotificationService implements NotificationService {
  private readonly log = new Logger('MockNotificationService');

  async send(input: {
    userId: string;
    channel: NotificationChannel;
    template: string;
    payload: Record<string, unknown>;
  }): Promise<void> {
    // Log metadata only — never personal data or message contents.
    this.log.debug(`stub send channel=${input.channel} template=${input.template} userId=${input.userId}`);
  }
}
