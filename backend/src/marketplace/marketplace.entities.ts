import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import {
  MarketplaceListingStatus,
  MarketplaceOrderStatus,
} from './marketplace.enums';

@Entity({ name: 'marketplace_listings' })
export class MarketplaceListing {
  @PrimaryGeneratedColumn({ type: 'bigint' }) id: string;
  @Column({ name: 'farmer_profile_id', type: 'bigint' })
  farmerProfileId: string;
  @Column({ name: 'crop_id', type: 'bigint' }) cropId: string;
  @Column({ type: 'numeric', precision: 12, scale: 2 }) quantity: number;
  @Column({ type: 'varchar', length: 50 }) unit: string;
  @Column({ name: 'expected_price', type: 'numeric', precision: 12, scale: 2 })
  expectedPrice: number;
  @Column({ type: 'text', nullable: true }) description: string | null;
  @Column({
    type: 'enum',
    enum: MarketplaceListingStatus,
    enumName: 'listing_status',
  })
  status: MarketplaceListingStatus;
  @Column({ type: 'varchar', length: 255, nullable: true }) variety:
    | string
    | null;
  @Column({ name: 'harvest_date', type: 'date', nullable: true }) harvestDate:
    | string
    | null;
  @Column({
    name: 'quality_grade',
    type: 'varchar',
    length: 100,
    nullable: true,
  })
  qualityGrade: string | null;
  @Column({
    name: 'minimum_order_quantity',
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 1,
  })
  minimumOrderQuantity: number;
  @Column({
    name: 'reserved_quantity',
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
  })
  reservedQuantity: number;
  @Column({
    name: 'sold_quantity',
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
  })
  soldQuantity: number;
  @Column({ name: 'pickup_available', type: 'boolean', default: true })
  pickupAvailable: boolean;
  @Column({ name: 'delivery_available', type: 'boolean', default: false })
  deliveryAvailable: boolean;
  @Column({ type: 'varchar', length: 160, nullable: true }) locality:
    | string
    | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

@Entity({ name: 'marketplace_images' })
export class MarketplaceImage {
  @Column({ name: 'listing_id', type: 'bigint', primary: true })
  listingId: string;

  @Column({ name: 'file_id', type: 'bigint', primary: true })
  fileId: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

@Entity({ name: 'marketplace_inventory_adjustments' })
export class MarketplaceInventoryAdjustment {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  @Column({ name: 'listing_id', type: 'bigint' })
  listingId: string;

  @Column({ name: 'quantity_delta', type: 'numeric', precision: 12, scale: 2 })
  quantityDelta: number;

  @Column({ type: 'varchar', length: 40 })
  reason: string;

  @Column({ name: 'changed_by', type: 'bigint' })
  changedBy: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

@Entity({ name: 'marketplace_carts' })
export class MarketplaceCart {
  @PrimaryGeneratedColumn({ type: 'bigint' }) id: string;
  @Column({ name: 'customer_id', type: 'bigint', unique: true })
  customerId: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

@Entity({ name: 'marketplace_cart_items' })
export class MarketplaceCartItem {
  @PrimaryGeneratedColumn({ type: 'bigint' }) id: string;
  @Column({ name: 'cart_id', type: 'bigint' }) cartId: string;
  @Column({ name: 'listing_id', type: 'bigint' }) listingId: string;
  @Column({ type: 'numeric', precision: 12, scale: 2 }) quantity: number;
}

@Entity({ name: 'marketplace_orders' })
export class MarketplaceOrder {
  @PrimaryGeneratedColumn({ type: 'bigint' }) id: string;
  @Column({ name: 'order_number', type: 'varchar', length: 32, unique: true })
  orderNumber: string;
  @Column({ name: 'customer_id', type: 'bigint' }) customerId: string;
  @Column({ name: 'farmer_profile_id', type: 'bigint' })
  farmerProfileId: string;
  @Column({ type: 'varchar', length: 40 }) status: MarketplaceOrderStatus;
  @Column({
    name: 'payment_status',
    type: 'varchar',
    length: 30,
    default: 'UNPAID',
  })
  paymentStatus: string;
  @Column({ name: 'fulfilment_method', type: 'varchar', length: 20 })
  fulfilmentMethod: 'pickup' | 'delivery';
  @Column({ name: 'delivery_address', type: 'jsonb', nullable: true })
  deliveryAddress: Record<string, string> | null;
  @Column({ type: 'numeric', precision: 14, scale: 2 }) subtotal: number;
  @Column({
    name: 'idempotency_key',
    type: 'varchar',
    length: 100,
    unique: true,
  })
  idempotencyKey: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

@Entity({ name: 'marketplace_order_items' })
export class MarketplaceOrderItem {
  @PrimaryGeneratedColumn({ type: 'bigint' }) id: string;
  @Column({ name: 'order_id', type: 'bigint' }) orderId: string;
  @Column({ name: 'listing_id', type: 'bigint', nullable: true }) listingId:
    | string
    | null;
  @Column({ name: 'product_name', type: 'varchar', length: 255 })
  productName: string;
  @Column({ type: 'varchar', length: 255, nullable: true }) variety:
    | string
    | null;
  @Column({ type: 'varchar', length: 50 }) unit: string;
  @Column({ type: 'numeric', precision: 12, scale: 2 }) quantity: number;
  @Column({ name: 'unit_price', type: 'numeric', precision: 14, scale: 2 })
  unitPrice: number;
  @Column({ name: 'line_total', type: 'numeric', precision: 14, scale: 2 })
  lineTotal: number;
}

@Entity({ name: 'marketplace_inventory_reservations' })
export class MarketplaceInventoryReservation {
  @PrimaryGeneratedColumn({ type: 'bigint' }) id: string;
  @Column({ name: 'listing_id', type: 'bigint' }) listingId: string;
  @Column({ name: 'order_id', type: 'bigint' }) orderId: string;
  @Column({ type: 'numeric', precision: 12, scale: 2 }) quantity: number;
  @Column({ type: 'varchar', length: 20, default: 'ACTIVE' }) status: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
  @Column({ name: 'released_at', type: 'timestamptz', nullable: true })
  releasedAt: Date | null;
}

@Entity({ name: 'marketplace_order_history' })
export class MarketplaceOrderHistory {
  @PrimaryGeneratedColumn({ type: 'bigint' }) id: string;
  @Column({ name: 'order_id', type: 'bigint' }) orderId: string;
  @Column({ name: 'from_status', type: 'varchar', length: 40, nullable: true })
  fromStatus: string | null;
  @Column({ name: 'to_status', type: 'varchar', length: 40 }) toStatus: string;
  @Column({ name: 'changed_by', type: 'bigint', nullable: true }) changedBy:
    | string
    | null;
  @Column({ type: 'text', nullable: true }) note: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

@Entity({ name: 'marketplace_payments' })
export class MarketplacePayment {
  @PrimaryGeneratedColumn({ type: 'bigint' }) id: string;
  @Column({ name: 'order_id', type: 'bigint', unique: true }) orderId: string;
  @Column({ name: 'payment_method', type: 'varchar', length: 30 })
  paymentMethod: string;
  @Column({ type: 'varchar', length: 30, default: 'UNPAID' }) status: string;
  @Column({
    name: 'provider_reference',
    type: 'varchar',
    length: 120,
    nullable: true,
  })
  providerReference: string | null;
  @Column({ name: 'verified_by', type: 'bigint', nullable: true }) verifiedBy:
    | string
    | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

@Entity({ name: 'marketplace_deliveries' })
export class MarketplaceDelivery {
  @PrimaryGeneratedColumn({ type: 'bigint' }) id: string;
  @Column({ name: 'order_id', type: 'bigint', unique: true }) orderId: string;
  @Column({ type: 'varchar', length: 20 }) method: string;
  @Column({ type: 'varchar', length: 30, default: 'PENDING' }) status: string;
  @Column({ name: 'address', type: 'jsonb', nullable: true }) address: Record<
    string,
    string
  > | null;
  @Column({
    name: 'tracking_reference',
    type: 'varchar',
    length: 120,
    nullable: true,
  })
  trackingReference: string | null;
  @Column({ name: 'confirmed_at', type: 'timestamptz', nullable: true })
  confirmedAt: Date | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

@Entity({ name: 'marketplace_reviews' })
export class MarketplaceReview {
  @PrimaryGeneratedColumn({ type: 'bigint' }) id: string;
  @Column({ name: 'order_id', type: 'bigint' }) orderId: string;
  @Column({ name: 'listing_id', type: 'bigint' }) listingId: string;
  @Column({ name: 'customer_id', type: 'bigint' }) customerId: string;
  @Column({ type: 'int' }) rating: number;
  @Column({ type: 'text', nullable: true }) comment: string | null;
  @Column({ type: 'varchar', length: 20, default: 'PUBLISHED' }) status: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
