import { Controller, Module } from '@nestjs/common';
import { Endpoint } from '../../common/endpoint';
import { notImplemented } from '../../common/errors';

@Controller()
export class AdminStubController {
  @Endpoint('admin.dashboard')
  dashboard() { return notImplemented(); }

  @Endpoint('admin.auditLog')
  auditLog() { return notImplemented(); }

  @Endpoint('admin.failedJobs')
  failedJobs() { return notImplemented(); }

  @Endpoint('externalApprovers.list')
  listExternalApprovers() { return notImplemented(); }

  @Endpoint('externalApprovers.create')
  createExternalApprover() { return notImplemented(); }

  @Endpoint('externalApprovers.update')
  updateExternalApprover() { return notImplemented(); }

  @Endpoint('externalApprovers.delete')
  deleteExternalApprover() { return notImplemented(); }

  @Endpoint('pricingRules.list')
  listPricingRules() { return notImplemented(); }

  @Endpoint('pricingRules.create')
  createPricingRule() { return notImplemented(); }

  @Endpoint('pricingRules.update')
  updatePricingRule() { return notImplemented(); }

  @Endpoint('pricingRules.delete')
  deletePricingRule() { return notImplemented(); }

  @Endpoint('blackouts.list')
  listBlackouts() { return notImplemented(); }

  @Endpoint('blackouts.create')
  createBlackout() { return notImplemented(); }

  @Endpoint('blackouts.update')
  updateBlackout() { return notImplemented(); }

  @Endpoint('blackouts.delete')
  deleteBlackout() { return notImplemented(); }

  @Endpoint('settings.list')
  listSettings() { return notImplemented(); }

  @Endpoint('settings.create')
  createSetting() { return notImplemented(); }

  @Endpoint('settings.update')
  updateSetting() { return notImplemented(); }

  @Endpoint('settings.delete')
  deleteSetting() { return notImplemented(); }
}

@Module({ controllers: [AdminStubController] })
export class AdminModule {}
