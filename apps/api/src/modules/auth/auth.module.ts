import { Controller, Module } from '@nestjs/common';
import { Endpoint } from '../../common/endpoint';
import { notImplemented } from '../../common/errors';

@Controller()
export class AuthStubController {
  @Endpoint('auth.googleStart')
  googleStart() { return notImplemented(); }

  @Endpoint('auth.googleCallback')
  googleCallback() { return notImplemented(); }

  @Endpoint('auth.refresh')
  refresh() { return notImplemented(); }

  @Endpoint('auth.logout')
  logout() { return notImplemented(); }

  @Endpoint('auth.twoFactorSetup')
  twoFactorSetup() { return notImplemented(); }

  @Endpoint('auth.twoFactorVerify')
  twoFactorVerify() { return notImplemented(); }
}

@Module({ controllers: [AuthStubController] })
export class AuthModule {}
