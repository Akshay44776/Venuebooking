import { Controller, Module } from '@nestjs/common';
import { Endpoint } from '../../common/endpoint';
import { notImplemented } from '../../common/errors';

@Controller()
export class ReportsStubController {
  @Endpoint('reports.utilisation')
  utilisation() { return notImplemented(); }

  @Endpoint('reports.revenue')
  revenue() { return notImplemented(); }
}

@Module({ controllers: [ReportsStubController] })
export class ReportsModule {}
