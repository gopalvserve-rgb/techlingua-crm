import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { FinanceSettingsService } from './finance-settings.service';
import { FinanceDashboardController } from './finance-dashboard.controller';
import { FinanceDashboardService } from './finance-dashboard.service';
import { DiscountMasterController } from './discount-master.controller';
import { DiscountMasterService } from './discount-master.service';

/**
 * FINANCE — the discount/scholarship/capping-limit settings and the enforcer. The service
 * is EXPORTED so QuotationsModule and EnrolmentsModule can run a discount through the cap
 * at the point it is applied. RbacDataService is @Global (RbacModule), so the override
 * check needs no extra import here.
 */
@Module({
  imports: [DatabaseModule],
  // FinanceSettingsController (GET/POST /finance/settings) retired 16 Dec 2026 — the Discount Master is
  // the only discount limit; FinanceSettingsService stays as the one enforcer, now backed by it.
  controllers: [FinanceDashboardController, DiscountMasterController],
  providers: [FinanceSettingsService, FinanceDashboardService, DiscountMasterService],
  exports: [FinanceSettingsService, FinanceDashboardService, DiscountMasterService],
})
export class FinanceModule {}
