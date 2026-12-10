import { Controller, Module } from '@nestjs/common';
import { Endpoint } from '../../common/endpoint';
import { notImplemented } from '../../common/errors';

@Controller()
export class NotificationsStubController {
  @Endpoint('notifications.list')
  list() { return notImplemented(); }

  @Endpoint('notifications.read')
  read() { return notImplemented(); }

  @Endpoint('push.subscribe')
  subscribe() { return notImplemented(); }
}

@Module({ controllers: [NotificationsStubController] })
export class NotificationsModule {}
