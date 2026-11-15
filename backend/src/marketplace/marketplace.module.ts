import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Crop } from '../crops/crop.entity';
import { FarmerProfile } from '../farmer-profiles/farmer-profile.entity';
import { NotificationJob } from '../notifications/notification-job.entity';
import { User } from '../users/user.entity';
import { MarketplaceController } from './marketplace.controller';
import { MarketplaceService } from './marketplace.service';
import {
  MarketplaceCart,
  MarketplaceCartItem,
  MarketplaceImage,
  MarketplaceInventoryAdjustment,
  MarketplaceInventoryReservation,
  MarketplaceListing,
  MarketplacePayment,
  MarketplaceDelivery,
  MarketplaceReview,
  MarketplaceOrder,
  MarketplaceOrderHistory,
  MarketplaceOrderItem,
} from './marketplace.entities';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      MarketplaceListing,
      MarketplaceImage,
      MarketplaceInventoryAdjustment,
      MarketplaceCart,
      MarketplaceCartItem,
      MarketplaceOrder,
      MarketplaceOrderItem,
      MarketplaceInventoryReservation,
      MarketplaceOrderHistory,
      MarketplacePayment,
      MarketplaceDelivery,
      MarketplaceReview,
      FarmerProfile,
      User,
      Crop,
      NotificationJob,
    ]),
  ],
  controllers: [MarketplaceController],
  providers: [MarketplaceService],
  exports: [MarketplaceService],
})
export class MarketplaceModule {}
