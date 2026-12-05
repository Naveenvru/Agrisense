import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsPositive,
  IsString,
  Max,
  Min,
} from 'class-validator';

export class CreateListingDto {
  @IsPositive() cropId: number;
  @IsPositive() quantity: number;
  @IsString() unit: string;
  @IsPositive() expectedPrice: number;
  @IsOptional() @IsString() variety?: string;
  @IsOptional() @IsDateString() harvestDate?: string;
  @IsOptional() @IsString() qualityGrade?: string;
  @IsOptional() @IsPositive() minimumOrderQuantity?: number;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsBoolean() pickupAvailable?: boolean;
  @IsOptional() @IsBoolean() deliveryAvailable?: boolean;
  @IsOptional() @IsString() locality?: string;
}

export class UpdateListingDto {
  @IsOptional() @IsPositive() cropId?: number;
  @IsOptional() @IsPositive() quantity?: number;
  @IsOptional() @IsString() unit?: string;
  @IsOptional() @IsPositive() expectedPrice?: number;
  @IsOptional() @IsString() variety?: string;
  @IsOptional() @IsDateString() harvestDate?: string;
  @IsOptional() @IsString() qualityGrade?: string;
  @IsOptional() @IsPositive() minimumOrderQuantity?: number;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsBoolean() pickupAvailable?: boolean;
  @IsOptional() @IsBoolean() deliveryAvailable?: boolean;
  @IsOptional() @IsString() locality?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class UpdateListingStatusDto {
  @IsIn(['active', 'inactive', 'sold'])
  status: string;
}

export class AdjustInventoryDto {
  @IsNumber()
  quantityDelta: number;

  @IsString()
  reason: string;
}

export class AttachImageDto {
  @IsPositive()
  fileId: number;
}

export class AddCartItemDto {
  @IsPositive() listingId: number;
  @IsPositive() quantity: number;
}

export class UpdateCartItemDto {
  @IsPositive() quantity: number;
}

export class CheckoutDto {
  @IsString() idempotencyKey: string;
  @IsIn(['pickup', 'delivery']) fulfilmentMethod: 'pickup' | 'delivery';
  @IsOptional() @IsObject() deliveryAddress?: Record<string, string>;
}

export class UpdateOrderStatusDto {
  @IsIn([
    'ACCEPTED',
    'CONFIRMED',
    'REJECTED',
    'PROCESSING',
    'READY_FOR_PICKUP',
    'DISPATCHED',
    'DELIVERED',
    'COMPLETED',
    'CANCELLED',
  ])
  status: string;
  @IsOptional() @IsString() note?: string;
}

export class CreatePaymentDto {
  @IsIn(['cash_on_delivery', 'offline_settlement'])
  paymentMethod: string;
}

export class VerifyPaymentDto {
  @IsIn(['PAID', 'FAILED', 'REFUNDED'])
  status: string;

  @IsOptional()
  @IsString()
  providerReference?: string;
}

export class ConfirmCodPaymentDto {
  @IsString()
  @IsNotEmpty()
  providerReference: string;

  @IsOptional()
  @IsString()
  note?: string;
}

export class UpdateDeliveryDto {
  @IsIn(['PENDING', 'READY', 'DISPATCHED', 'DELIVERED', 'CANCELLED'])
  status: string;

  @IsOptional()
  @IsString()
  trackingReference?: string;
}

export class CreateReviewDto {
  @IsPositive()
  listingId: number;

  @IsNumber()
  @Min(1)
  @Max(5)
  rating: number;

  @IsOptional()
  @IsString()
  comment?: string;
}

export class ModerateReviewDto {
  @IsIn(['PUBLISHED', 'REJECTED'])
  status: string;
}

export class SearchListingsDto {
  @IsOptional() @IsString() search?: string;
  @IsOptional() @IsString() district?: string;
  @IsOptional() @IsString() state?: string;
  @IsOptional() @IsNumber() @Min(0) minPrice?: number;
  @IsOptional() @IsNumber() @Min(0) maxPrice?: number;
  @IsOptional() @IsIn(['price_asc', 'price_desc', 'newest']) sort?: string;
}
