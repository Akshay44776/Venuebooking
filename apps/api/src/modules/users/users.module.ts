import { Controller, Module } from '@nestjs/common';
import { Endpoint } from '../../common/endpoint';
import { notImplemented } from '../../common/errors';

@Controller()
export class UsersStubController {
  @Endpoint('me.get')
  me() { return notImplemented(); }

  @Endpoint('adminUsers.list')
  list() { return notImplemented(); }

  @Endpoint('adminUsers.update')
  update() { return notImplemented(); }
}

@Module({ controllers: [UsersStubController] })
export class UsersModule {}
