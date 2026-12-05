import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RolesGuard } from './roles.guard';
import { MarketplaceController } from '../../marketplace/marketplace.controller';
import { MarketController } from '../../market/market.controller';
import { MasterDataController } from '../../master-data/master-data.controller';
import { SchedulerController } from '../../scheduler/scheduler.controller';
import { YieldIntelligenceController } from '../../yield-intelligence/yield-intelligence.controller';
import { HarvestIntelligenceController } from '../../harvest-intelligence/harvest-intelligence.controller';
import { SupplyIntelligenceController } from '../../supply-intelligence/supply-intelligence.controller';
import { DemandIntelligenceController } from '../../demand-intelligence/demand-intelligence.controller';
import { AiController } from '../../ai/ai.controller';

describe('RolesGuard on operational and admin routes', () => {
  const guard = new RolesGuard(new Reflector());

  const makeCtx = (cls: any, handler: any, role?: string) =>
    ({
      getClass: () => cls,
      getHandler: () => handler,
      switchToHttp: () => ({
        getRequest: () => ({ user: role ? { id: 'u1', role } : undefined }),
      }),
    }) as unknown as ExecutionContext;

  const adminRoutes: Array<[string, any, any]> = [
    ['AiController.ingestRag', AiController, AiController.prototype.ingestRag],
    ['MarketController.collect', MarketController, MarketController.prototype.collect],
    ['MasterDataController.importData', MasterDataController, MasterDataController.prototype.importData],
    ['SchedulerController.getStatus', SchedulerController, SchedulerController.prototype.getStatus],
    ['YieldIntelligenceController.recalculateAll', YieldIntelligenceController, YieldIntelligenceController.prototype.recalculateAll],
    ['HarvestIntelligenceController.recalculateAll', HarvestIntelligenceController, HarvestIntelligenceController.prototype.recalculateAll],
    ['SupplyIntelligenceController.recalculateAll', SupplyIntelligenceController, SupplyIntelligenceController.prototype.recalculateAll],
    ['DemandIntelligenceController.recalculateAll', DemandIntelligenceController, DemandIntelligenceController.prototype.recalculateAll],
    ['MarketplaceController.verifyPayment', MarketplaceController, MarketplaceController.prototype.verifyPayment],
    ['MarketplaceController.adminOrders', MarketplaceController, MarketplaceController.prototype.adminOrders],
    ['MarketplaceController.moderateListing', MarketplaceController, MarketplaceController.prototype.moderateListing],
    ['MarketplaceController.moderateReview', MarketplaceController, MarketplaceController.prototype.moderateReview],
  ];

  it.each(adminRoutes)(
    '%s rejects unauthenticated, farmer, and buyer users and allows admin',
    (_name, cls, handler) => {
      expect(guard.canActivate(makeCtx(cls, handler))).toBe(false);
      expect(guard.canActivate(makeCtx(cls, handler, 'farmer'))).toBe(false);
      expect(guard.canActivate(makeCtx(cls, handler, 'buyer'))).toBe(false);
      expect(guard.canActivate(makeCtx(cls, handler, 'admin'))).toBe(true);
    },
  );
});
