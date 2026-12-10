import { Controller, Get, SetMetadata } from '@nestjs/common';
import { buildOpenApi } from '@sjbit/shared';
import { INFRA_ROUTE } from './auth';

const OPENAPI_DOC = buildOpenApi();

@Controller()
@SetMetadata(INFRA_ROUTE, true)
export class InfraController {
  @Get('health')
  health() {
    return { ok: true, status: 'up' };
  }

  @Get('openapi.json')
  openApi() {
    return OPENAPI_DOC;
  }
}
