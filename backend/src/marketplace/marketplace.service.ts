import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { Crop } from '../crops/crop.entity';
import { FarmerProfile } from '../farmer-profiles/farmer-profile.entity';
import { NotificationJob } from '../notifications/notification-job.entity';
import { User, UserRole } from '../users/user.entity';
import {
  MarketplaceListingStatus,
  MarketplaceOrderStatus,
} from './marketplace.enums';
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
import {
  AddCartItemDto,
  AdjustInventoryDto,
  AttachImageDto,
  CheckoutDto,
  ConfirmCodPaymentDto,
  CreatePaymentDto,
  CreateReviewDto,
  ModerateReviewDto,
  CreateListingDto,
  SearchListingsDto,
  UpdateCartItemDto,
  UpdateListingDto,
  UpdateListingStatusDto,
  UpdateDeliveryDto,
  VerifyPaymentDto,
  UpdateOrderStatusDto,
} from './dto/marketplace.dto';

@Injectable()
export class MarketplaceService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(MarketplaceListing)
    private readonly listings: Repository<MarketplaceListing>,
    @InjectRepository(MarketplaceImage)
    private readonly images: Repository<MarketplaceImage>,
    @InjectRepository(MarketplaceInventoryAdjustment)
    private readonly inventoryAdjustments: Repository<MarketplaceInventoryAdjustment>,
    @InjectRepository(MarketplacePayment)
    private readonly payments: Repository<MarketplacePayment>,
    @InjectRepository(MarketplaceDelivery)
    private readonly deliveries: Repository<MarketplaceDelivery>,
    @InjectRepository(MarketplaceReview)
    private readonly reviews: Repository<MarketplaceReview>,
    @InjectRepository(MarketplaceCart)
    private readonly carts: Repository<MarketplaceCart>,
    @InjectRepository(MarketplaceCartItem)
    private readonly cartItems: Repository<MarketplaceCartItem>,
    @InjectRepository(MarketplaceOrder)
    private readonly orders: Repository<MarketplaceOrder>,
    @InjectRepository(MarketplaceOrderItem)
    private readonly orderItems: Repository<MarketplaceOrderItem>,
    @InjectRepository(MarketplaceInventoryReservation)
    private readonly reservations: Repository<MarketplaceInventoryReservation>,
    @InjectRepository(MarketplaceOrderHistory)
    private readonly history: Repository<MarketplaceOrderHistory>,
    @InjectRepository(FarmerProfile)
    private readonly farmerProfiles: Repository<FarmerProfile>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Crop) private readonly crops: Repository<Crop>,
    @InjectRepository(NotificationJob)
    private readonly notificationJobs: Repository<NotificationJob>,
  ) {}

  async search(dto: SearchListingsDto) {
    const query = this.listings
      .createQueryBuilder('listing')
      .leftJoinAndSelect(Crop, 'crop', 'crop.id = listing.crop_id')
      .leftJoinAndSelect(
        FarmerProfile,
        'farmer',
        'farmer.id = listing.farmer_profile_id',
      )
      .where('listing.status = :status', {
        status: MarketplaceListingStatus.ACTIVE,
      })
      .andWhere(
        '(listing.quantity - listing.reserved_quantity - listing.sold_quantity) >= listing.minimum_order_quantity',
      );
    if (dto.search)
      query.andWhere(
        '(crop.crop_name ILIKE :search OR listing.variety ILIKE :search)',
        { search: `%${dto.search}%` },
      );
    if (dto.district)
      query.andWhere('farmer.district ILIKE :district', {
        district: `%${dto.district}%`,
      });
    if (dto.state)
      query.andWhere('farmer.state ILIKE :state', { state: `%${dto.state}%` });
    if (dto.minPrice !== undefined)
      query.andWhere('listing.expected_price >= :minPrice', {
        minPrice: dto.minPrice,
      });
    if (dto.maxPrice !== undefined)
      query.andWhere('listing.expected_price <= :maxPrice', {
        maxPrice: dto.maxPrice,
      });
    query.orderBy(
      dto.sort === 'price_asc'
        ? 'listing.expected_price'
        : dto.sort === 'price_desc'
          ? 'listing.expected_price'
          : 'listing.created_at',
      dto.sort === 'price_asc'
        ? 'ASC'
        : dto.sort === 'price_desc'
          ? 'DESC'
          : 'DESC',
    );
    return query.take(100).getRawMany();
  }

  async createListing(userId: string, dto: CreateListingDto) {
    const farmer = await this.requireFarmer(userId);
    await this.requireCrop(dto.cropId);
    return this.listings.save(
      this.listings.create({
        farmerProfileId: farmer.id,
        cropId: String(dto.cropId),
        quantity: dto.quantity,
        unit: dto.unit,
        expectedPrice: dto.expectedPrice,
        variety: dto.variety ?? null,
        harvestDate: dto.harvestDate ?? null,
        qualityGrade: dto.qualityGrade ?? null,
        minimumOrderQuantity: dto.minimumOrderQuantity ?? 1,
        description: dto.description ?? null,
        pickupAvailable: dto.pickupAvailable ?? true,
        deliveryAvailable: dto.deliveryAvailable ?? false,
        locality: dto.locality ?? null,
        status: MarketplaceListingStatus.ACTIVE,
        reservedQuantity: 0,
        soldQuantity: 0,
      }),
    );
  }

  async updateListing(userId: string, id: string, dto: UpdateListingDto) {
    const listing = await this.ownedListing(userId, id);
    const committed =
      Number(listing.reservedQuantity || 0) + Number(listing.soldQuantity || 0);
    if (dto.quantity !== undefined && Number(dto.quantity) < committed) {
      throw new ConflictException(
        'Inventory cannot be reduced below reserved or sold quantity',
      );
    }
    Object.assign(listing, {
      ...dto,
      status:
        dto.isActive === false
          ? MarketplaceListingStatus.INACTIVE
          : listing.status,
    });
    delete (listing as unknown as { isActive?: boolean }).isActive;
    return this.listings.save(listing);
  }

  async updateListingStatus(
    userId: string,
    id: string,
    dto: UpdateListingStatusDto,
  ) {
    const listing = await this.ownedListing(userId, id);
    if (
      dto.status === MarketplaceListingStatus.SOLD &&
      Number(listing.quantity) - Number(listing.soldQuantity) > 0
    ) {
      throw new BadRequestException(
        'A listing cannot be marked sold while inventory remains',
      );
    }
    listing.status = dto.status as MarketplaceListingStatus;
    return this.listings.save(listing);
  }

  async adjustInventory(userId: string, id: string, dto: AdjustInventoryDto) {
    return this.dataSource.transaction(async (manager) => {
      const farmer = await this.requireFarmer(userId);
      const listing = await manager.findOne(MarketplaceListing, {
        where: { id, farmerProfileId: farmer.id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!listing) throw new NotFoundException('Listing not found');
      const nextQuantity = Number(listing.quantity) + dto.quantityDelta;
      const committed =
        Number(listing.reservedQuantity) + Number(listing.soldQuantity);
      if (nextQuantity < committed) {
        throw new ConflictException(
          'Inventory cannot be reduced below reserved or sold quantity',
        );
      }
      listing.quantity = nextQuantity;
      if (nextQuantity - committed < Number(listing.minimumOrderQuantity)) {
        listing.status = MarketplaceListingStatus.SOLD;
      } else if (listing.status === MarketplaceListingStatus.SOLD) {
        listing.status = MarketplaceListingStatus.ACTIVE;
      }
      await manager.save(listing);
      await manager.save(
        MarketplaceInventoryAdjustment,
        manager.create(MarketplaceInventoryAdjustment, {
          listingId: listing.id,
          quantityDelta: dto.quantityDelta,
          reason: dto.reason,
          changedBy: userId,
        }),
      );
      return listing;
    });
  }

  async attachImage(userId: string, id: string, dto: AttachImageDto) {
    await this.ownedListing(userId, id);
    const files = await this.dataSource.query(
      'SELECT id FROM files WHERE id = $1 AND uploaded_by = $2',
      [dto.fileId, userId],
    );
    if (!files.length) throw new NotFoundException('File not found');
    return this.images.save(
      this.images.create({ listingId: id, fileId: String(dto.fileId) }),
    );
  }

  async removeImage(userId: string, id: string, fileId: string) {
    await this.ownedListing(userId, id);
    await this.images.delete({ listingId: id, fileId });
    return { success: true };
  }

  async listingImages(id: string) {
    return this.images.find({
      where: { listingId: id },
      order: { createdAt: 'ASC' },
    });
  }

  async farmerListings(userId: string) {
    const farmer = await this.requireFarmer(userId);
    const listings = await this.listings.find({
      where: { farmerProfileId: farmer.id },
      order: { createdAt: 'DESC' },
    });
    return Promise.all(
      listings.map(async (l) => {
        const crop = await this.crops.findOne({ where: { id: String(l.cropId) } });
        return {
          ...l,
          crop_crop_name: crop?.cropName || null,
        };
      }),
    );
  }

  async addToCart(userId: string, dto: AddCartItemDto) {
    await this.requireCustomer(userId);
    const listing = await this.availableListing(String(dto.listingId));
    if (dto.quantity < Number(listing.minimumOrderQuantity))
      throw new BadRequestException('Quantity is below the listing minimum');
    let cart = await this.carts.findOne({ where: { customerId: userId } });
    if (!cart)
      cart = await this.carts.save(this.carts.create({ customerId: userId }));
    const existing = await this.cartItems.findOne({
      where: { cartId: cart.id, listingId: listing.id },
    });
    if (existing) existing.quantity = dto.quantity;
    else
      await this.cartItems.save(
        this.cartItems.create({
          cartId: cart.id,
          listingId: listing.id,
          quantity: dto.quantity,
        }),
      );
    return this.getCart(userId);
  }

  async getCart(userId: string) {
    const cart = await this.carts.findOne({ where: { customerId: userId } });
    if (!cart) return { id: null, items: [] };
    const items = await this.cartItems
      .createQueryBuilder('item')
      .leftJoinAndSelect(
        MarketplaceListing,
        'listing',
        'listing.id = item.listing_id',
      )
      .leftJoinAndSelect(Crop, 'crop', 'crop.id = listing.crop_id')
      .where('item.cart_id = :cartId', { cartId: cart.id })
      .getRawMany();
    return { id: cart.id, items };
  }

  async updateCartItem(userId: string, itemId: string, dto: UpdateCartItemDto) {
    const cart = await this.carts.findOne({ where: { customerId: userId } });
    const item =
      cart &&
      (await this.cartItems.findOne({
        where: { id: itemId, cartId: cart.id },
      }));
    if (!item) throw new NotFoundException('Cart item not found');
    const listing = await this.availableListing(item.listingId);
    if (dto.quantity < Number(listing.minimumOrderQuantity)) {
      throw new BadRequestException('Quantity is below the listing minimum');
    }
    item.quantity = dto.quantity;
    await this.cartItems.save(item);
    return this.getCart(userId);
  }

  async removeCartItem(userId: string, itemId: string) {
    const cart = await this.carts.findOne({ where: { customerId: userId } });
    if (!cart) throw new NotFoundException('Cart not found');
    await this.cartItems.delete({ id: itemId, cartId: cart.id });
    return this.getCart(userId);
  }

  async checkout(userId: string, dto: CheckoutDto) {
    await this.requireCustomer(userId);
    return this.dataSource.transaction('SERIALIZABLE', async (manager) => {
      const existing = await manager.findOne(MarketplaceOrder, {
        where: { idempotencyKey: dto.idempotencyKey },
      });
      if (existing) {
        if (existing.customerId !== userId) {
          throw new ConflictException(
            'Idempotency key is already associated with another customer',
          );
        }
        return existing;
      }
      const cart = await manager.findOne(MarketplaceCart, {
        where: { customerId: userId },
      });
      if (!cart) throw new BadRequestException('Cart is empty');
      const items = await manager.find(MarketplaceCartItem, {
        where: { cartId: cart.id },
      });
      if (!items.length) throw new BadRequestException('Cart is empty');
      const lockedListings: MarketplaceListing[] = [];
      for (const item of items) {
        const listing = await manager.findOne(MarketplaceListing, {
          where: { id: item.listingId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!listing || listing.status !== MarketplaceListingStatus.ACTIVE)
          throw new ConflictException('A cart item is no longer available');
        if (Number(item.quantity) < Number(listing.minimumOrderQuantity))
          throw new ConflictException(
            'Cart quantity is below the listing minimum',
          );
        const available =
          Number(listing.quantity) -
          Number(listing.reservedQuantity) -
          Number(listing.soldQuantity);
        if (available < Number(item.quantity))
          throw new ConflictException('Insufficient inventory for a cart item');
        lockedListings.push(listing);
      }
      const farmerIds = [
        ...new Set(lockedListings.map((listing) => listing.farmerProfileId)),
      ];
      if (farmerIds.length !== 1)
        throw new BadRequestException('Checkout supports one farmer per order');
      if (
        dto.fulfilmentMethod === 'delivery' &&
        lockedListings.some((listing) => !listing.deliveryAvailable)
      )
        throw new BadRequestException(
          'Delivery is unavailable for one or more items',
        );
      const subtotal = items.reduce(
        (sum, item, index) =>
          sum +
          Number(item.quantity) * Number(lockedListings[index].expectedPrice),
        0,
      );
      const order = await manager.save(
        MarketplaceOrder,
        manager.create(MarketplaceOrder, {
          orderNumber: `AGR-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          customerId: userId,
          farmerProfileId: farmerIds[0],
          status: MarketplaceOrderStatus.PENDING_FARMER_CONFIRMATION,
          paymentStatus: 'UNPAID',
          fulfilmentMethod: dto.fulfilmentMethod,
          deliveryAddress: dto.deliveryAddress ?? null,
          subtotal,
          idempotencyKey: dto.idempotencyKey,
        }),
      );
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const listing = lockedListings[i];
        listing.reservedQuantity =
          Number(listing.reservedQuantity) + Number(item.quantity);
        await manager.save(listing);
        await manager.save(
          MarketplaceInventoryReservation,
          manager.create(MarketplaceInventoryReservation, {
            listingId: listing.id,
            orderId: order.id,
            quantity: item.quantity,
            status: 'ACTIVE',
          }),
        );
        const crop = await manager.findOne(Crop, {
          where: { id: String(listing.cropId) },
        });
        const cropName = crop?.cropName || `Crop ${listing.cropId}`;
        await manager.save(
          MarketplaceOrderItem,
          manager.create(MarketplaceOrderItem, {
            orderId: order.id,
            listingId: listing.id,
            productName: cropName,
            variety: listing.variety,
            unit: listing.unit,
            quantity: item.quantity,
            unitPrice: listing.expectedPrice,
            lineTotal: Number(item.quantity) * Number(listing.expectedPrice),
          }),
        );
      }
      await manager.save(MarketplaceOrderHistory, {
        orderId: order.id,
        fromStatus: null,
        toStatus: order.status,
        changedBy: userId,
        note: 'Order created',
      });
      await manager.delete(MarketplaceCartItem, { cartId: cart.id });
      await this.enqueueNotification(
        manager,
        farmerIds[0],
        'marketplace_new_order',
        `New marketplace order ${order.orderNumber}`,
        `marketplace_new_order:${order.id}`,
        { orderId: order.id, orderNumber: order.orderNumber },
      );
      return order;
    });
  }

  async listingDetails(id: string) {
    const listing = await this.listings
      .createQueryBuilder('listing')
      .leftJoinAndSelect(Crop, 'crop', 'crop.id = listing.crop_id')
      .leftJoinAndSelect(
        FarmerProfile,
        'farmer',
        'farmer.id = listing.farmer_profile_id',
      )
      .where('listing.id = :id', { id })
      .andWhere('listing.status = :status', {
        status: MarketplaceListingStatus.ACTIVE,
      })
      .getRawOne();
    if (!listing) throw new NotFoundException('Listing not found');
    const images = await this.listingImages(id);
    const reviews = await this.reviews.find({
      where: { listingId: id, status: 'PUBLISHED' },
      order: { createdAt: 'DESC' },
    });
    return { listing, images, reviews };
  }

  async createPayment(userId: string, orderId: string, dto: CreatePaymentDto) {
    const order = await this.orders.findOne({
      where: { id: orderId, customerId: userId },
    });
    if (!order) throw new NotFoundException('Order not found');
    if (['PAID', 'REFUNDED'].includes(order.paymentStatus)) {
      throw new ConflictException('Payment is already finalised');
    }
    let payment = await this.payments.findOne({ where: { orderId } });
    payment = await this.payments.save(
      payment
        ? Object.assign(payment, {
            paymentMethod: dto.paymentMethod,
            status: 'PENDING',
          })
        : this.payments.create({
            orderId,
            paymentMethod: dto.paymentMethod,
            status: 'PENDING',
          }),
    );
    order.paymentStatus = 'PENDING';
    await this.orders.save(order);
    return payment;
  }

  async verifyPayment(userId: string, orderId: string, dto: VerifyPaymentDto) {
    await this.requireAdmin(userId);
    const payment = await this.payments.findOne({ where: { orderId } });
    const order = await this.orders.findOne({ where: { id: orderId } });
    if (!payment || !order)
      throw new NotFoundException('Payment or order not found');
    const resolvedRef = (
      dto.providerReference ??
      payment.providerReference ??
      ''
    ).trim();
    if (dto.status === 'PAID' && !resolvedRef) {
      throw new BadRequestException(
        'providerReference is required to mark payment PAID',
      );
    }
    payment.status = dto.status;
    payment.providerReference = resolvedRef || null;
    payment.verifiedBy = userId;
    order.paymentStatus = dto.status;
    await this.payments.save(payment);
    await this.orders.save(order);
    return payment;
  }

  async confirmCodPayment(
    userId: string,
    orderId: string,
    dto: ConfirmCodPaymentDto,
  ) {
    const ref = (dto.providerReference ?? '').trim();
    if (!ref) {
      throw new BadRequestException('providerReference is required');
    }

    return this.dataSource.transaction(async (manager) => {
      const [user, order] = await Promise.all([
        this.users.findOne({ where: { id: userId } }),
        manager.findOne(MarketplaceOrder, {
          where: { id: orderId },
          lock: { mode: 'pessimistic_write' },
        }),
      ]);
      if (!order) throw new NotFoundException('Order not found');
      const isBuyer = order.customerId === userId;
      const isAdmin = user?.role === 'admin';
      if (!isBuyer && !isAdmin) {
        throw new ForbiddenException(
          'Only the buyer or an administrator may confirm COD payment receipt',
        );
      }
      if (
        order.status !== MarketplaceOrderStatus.DELIVERED &&
        order.status !== MarketplaceOrderStatus.COMPLETED
      ) {
        throw new BadRequestException(
          'COD payment can only be confirmed once the order is delivered or completed',
        );
      }
      if (['PAID', 'REFUNDED'].includes(order.paymentStatus)) {
        throw new ConflictException('Payment is already finalised');
      }

      const payment = await manager.findOne(MarketplacePayment, {
        where: { orderId },
      });
      if (!payment || payment.paymentMethod !== 'cash_on_delivery') {
        throw new BadRequestException(
          'Cash-on-delivery confirmation requires an active cash_on_delivery payment record',
        );
      }

      payment.status = 'PAID';
      payment.providerReference = ref;
      payment.verifiedBy = userId;
      order.paymentStatus = 'PAID';
      await manager.save(payment);
      await manager.save(order);
      return payment;
    });
  }

  async updateDelivery(
    userId: string,
    orderId: string,
    dto: UpdateDeliveryDto,
  ) {
    const order = await this.orders.findOne({ where: { id: orderId } });
    if (!order) throw new NotFoundException('Order not found');
    const farmer = await this.requireFarmer(userId);
    if (farmer.id !== order.farmerProfileId)
      throw new ForbiddenException('You do not own this order');
    let delivery = await this.deliveries.findOne({ where: { orderId } });
    if (!delivery) {
      delivery = this.deliveries.create({
        orderId,
        method: order.fulfilmentMethod,
        status: dto.status,
        address: order.deliveryAddress,
        trackingReference: dto.trackingReference ?? null,
      });
    } else {
      delivery.status = dto.status;
      delivery.trackingReference =
        dto.trackingReference ?? delivery.trackingReference;
    }
    if (dto.status === 'DELIVERED') delivery.confirmedAt = new Date();
    return this.deliveries.save(delivery);
  }

  async createReview(userId: string, orderId: string, dto: CreateReviewDto) {
    await this.requireCustomer(userId);
    const order = await this.orders.findOne({
      where: { id: orderId, customerId: userId },
    });
    if (!order || order.status !== MarketplaceOrderStatus.COMPLETED) {
      throw new BadRequestException(
        'Reviews are only available for completed orders',
      );
    }
    const item = await this.orderItems.findOne({
      where: { orderId, listingId: String(dto.listingId) },
    });
    if (!item)
      throw new ForbiddenException('The listing was not part of this order');
    const existing = await this.reviews.findOne({
      where: { orderId, listingId: String(dto.listingId), customerId: userId },
    });
    if (existing) throw new ConflictException('Review already exists');
    return this.reviews.save(
      this.reviews.create({
        orderId,
        listingId: String(dto.listingId),
        customerId: userId,
        rating: dto.rating,
        comment: dto.comment ?? null,
      }),
    );
  }

  async moderateListing(
    userId: string,
    id: string,
    dto: UpdateListingStatusDto,
  ) {
    await this.requireAdmin(userId);
    const listing = await this.listings.findOne({ where: { id } });
    if (!listing) throw new NotFoundException('Listing not found');
    const remaining =
      Number(listing.quantity) -
      Number(listing.reservedQuantity || 0) -
      Number(listing.soldQuantity || 0);
    if (dto.status === MarketplaceListingStatus.SOLD && remaining > 0) {
      throw new BadRequestException(
        'A listing cannot be marked sold while inventory remains',
      );
    }
    listing.status = dto.status as MarketplaceListingStatus;
    return this.listings.save(listing);
  }

  async adminOrders(userId: string) {
    await this.requireAdmin(userId);
    return this.orders.find({ order: { createdAt: 'DESC' }, take: 200 });
  }

  async moderateReview(userId: string, id: string, dto: ModerateReviewDto) {
    await this.requireAdmin(userId);
    const review = await this.reviews.findOne({ where: { id } });
    if (!review) throw new NotFoundException('Review not found');
    review.status = dto.status;
    return this.reviews.save(review);
  }

  async customerOrders(userId: string) {
    const orders = await this.orders.find({
      where: { customerId: userId },
      order: { createdAt: 'DESC' },
    });

    return Promise.all(
      orders.map(async (o) => {
        const [rawItems, farmer, payment, delivery] = await Promise.all([
          this.orderItems.find({ where: { orderId: o.id } }),
          this.farmerProfiles.findOne({ where: { id: o.farmerProfileId } }),
          this.payments.findOne({ where: { orderId: o.id } }),
          this.deliveries.findOne({ where: { orderId: o.id } }),
        ]);

        const items = await Promise.all(
          (rawItems || []).map(async (item) => {
            let name = item.productName;
            if (name.startsWith('Crop ') && item.listingId) {
              const l = await this.listings.findOne({
                where: { id: item.listingId },
              });
              if (l) {
                const c = await this.crops.findOne({
                  where: { id: String(l.cropId) },
                });
                if (c) name = c.cropName;
              }
            }
            return {
              ...item,
              productName: name,
            };
          }),
        );

        return {
          ...o,
          items: items || [],
          farmer: farmer
            ? {
                id: farmer.id,
                district: farmer.district,
                state: farmer.state,
                village: farmer.village,
              }
            : null,
          payment: payment || null,
          delivery: delivery || null,
        };
      }),
    );
  }

  async farmerOrders(userId: string) {
    const farmer = await this.requireFarmer(userId);
    const orders = await this.orders.find({
      where: { farmerProfileId: farmer.id },
      order: { createdAt: 'DESC' },
    });

    return Promise.all(
      orders.map(async (o) => {
        const [rawItems, customer, payment, delivery] = await Promise.all([
          this.orderItems.find({ where: { orderId: o.id } }),
          this.users.findOne({ where: { id: o.customerId } }),
          this.payments.findOne({ where: { orderId: o.id } }),
          this.deliveries.findOne({ where: { orderId: o.id } }),
        ]);

        const items = await Promise.all(
          (rawItems || []).map(async (item) => {
            let name = item.productName;
            if (name.startsWith('Crop ') && item.listingId) {
              const l = await this.listings.findOne({
                where: { id: item.listingId },
              });
              if (l) {
                const c = await this.crops.findOne({
                  where: { id: String(l.cropId) },
                });
                if (c) name = c.cropName;
              }
            }
            return {
              ...item,
              productName: name,
            };
          }),
        );

        return {
          ...o,
          items: items || [],
          customer: customer
            ? {
                id: customer.id,
                name: customer.name,
                email: customer.email,
                phoneNumber: customer.phoneNumber,
              }
            : null,
          payment: payment || null,
          delivery: delivery || null,
        };
      }),
    );
  }

  async cancelCustomerOrder(userId: string, orderId: string) {
    const order = await this.orders.findOne({
      where: { id: orderId, customerId: userId },
    });
    if (!order) throw new NotFoundException('Order not found');
    if (!['PENDING_FARMER_CONFIRMATION', 'ACCEPTED'].includes(order.status))
      throw new BadRequestException('This order can no longer be cancelled');
    return this.updateOrderStatusForCustomer(
      userId,
      order,
      MarketplaceOrderStatus.CANCELLED,
    );
  }

  async updateOrderStatus(
    userId: string,
    orderId: string,
    dto: UpdateOrderStatusDto,
  ) {
    return this.dataSource.transaction(async (manager) => {
      const order = await manager.findOne(MarketplaceOrder, {
        where: { id: orderId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!order) throw new NotFoundException('Order not found');
      const farmer = await this.farmerProfiles.findOne({ where: { userId } });
      if (!farmer || String(farmer.id) !== String(order.farmerProfileId))
        throw new ForbiddenException('You do not own this order');
      const allowed: Record<string, string[]> = {
        PENDING: ['ACCEPTED', 'REJECTED', 'CONFIRMED'],
        PENDING_FARMER_CONFIRMATION: ['ACCEPTED', 'REJECTED', 'CONFIRMED'],
        CONFIRMED: ['ACCEPTED', 'PROCESSING', 'DISPATCHED', 'READY_FOR_PICKUP', 'DELIVERED', 'COMPLETED', 'CANCELLED'],
        ACCEPTED: ['PROCESSING', 'DISPATCHED', 'READY_FOR_PICKUP', 'DELIVERED', 'COMPLETED', 'CANCELLED'],
        PROCESSING: ['READY_FOR_PICKUP', 'DISPATCHED', 'DELIVERED', 'COMPLETED', 'CANCELLED'],
        READY_FOR_PICKUP: ['COMPLETED', 'DELIVERED', 'CANCELLED'],
        DISPATCHED: ['DELIVERED', 'COMPLETED', 'CANCELLED'],
        DELIVERED: ['COMPLETED'],
      };
      if (!allowed[order.status]?.includes(dto.status))
        throw new BadRequestException(
          `Invalid order transition from ${order.status} to ${dto.status}`,
        );
      const previous = order.status;
      order.status = dto.status as MarketplaceOrderStatus;
      const reservations = await manager.find(MarketplaceInventoryReservation, {
        where: { orderId: order.id, status: 'ACTIVE' },
      });
      if (dto.status === 'ACCEPTED' || dto.status === 'CONFIRMED')
        for (const reservation of reservations) {
          const listing = await manager.findOne(MarketplaceListing, {
            where: { id: reservation.listingId },
            lock: { mode: 'pessimistic_write' },
          });
          if (listing) {
            listing.reservedQuantity =
              Number(listing.reservedQuantity) - Number(reservation.quantity);
            listing.soldQuantity =
              Number(listing.soldQuantity) + Number(reservation.quantity);
            await manager.save(listing);
          }
          reservation.status = 'CONVERTED';
          reservation.releasedAt = new Date();
          await manager.save(reservation);
        }
      if (dto.status === 'REJECTED' || dto.status === 'CANCELLED')
        for (const reservation of reservations) {
          const listing = await manager.findOne(MarketplaceListing, {
            where: { id: reservation.listingId },
            lock: { mode: 'pessimistic_write' },
          });
          if (listing) {
            listing.reservedQuantity =
              Number(listing.reservedQuantity) - Number(reservation.quantity);
            await manager.save(listing);
          }
          reservation.status = 'RELEASED';
          reservation.releasedAt = new Date();
          await manager.save(reservation);
        }
      if (
        dto.status === 'CANCELLED' &&
        previous !== MarketplaceOrderStatus.PENDING_FARMER_CONFIRMATION
      ) {
        await this.restoreConvertedReservations(manager, order.id);
      }

      // Sync delivery record if exists
      const delivery = await manager.findOne(MarketplaceDelivery, {
        where: { orderId: order.id },
      });
      if (delivery) {
        if (dto.status === 'DISPATCHED') delivery.status = 'DISPATCHED';
        if (dto.status === 'READY_FOR_PICKUP') delivery.status = 'READY';
        if (dto.status === 'DELIVERED' || dto.status === 'COMPLETED') {
          delivery.status = 'DELIVERED';
          delivery.confirmedAt = new Date();
        }
        await manager.save(delivery);
      }

      // Delivery completion must not auto-mark payment PAID; COD requires explicit buyer/admin confirmation.
      await manager.save(order);
      await manager.save(MarketplaceOrderHistory, {
        orderId: order.id,
        fromStatus: previous,
        toStatus: order.status,
        changedBy: userId,
        note: dto.note ?? null,
      });
      await this.enqueueNotification(
        manager,
        order.customerId,
        `marketplace_order_${dto.status.toLowerCase()}`,
        `Order ${order.orderNumber} is ${dto.status.toLowerCase()}`,
      );
      return order;
    });
  }

  private async updateOrderStatusForCustomer(
    userId: string,
    order: MarketplaceOrder,
    status: MarketplaceOrderStatus,
  ) {
    return this.dataSource.transaction(async (manager) => {
      const locked = await manager.findOne(MarketplaceOrder, {
        where: { id: order.id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!locked || locked.customerId !== userId)
        throw new ForbiddenException('You do not own this order');
      const reservations = await manager.find(MarketplaceInventoryReservation, {
        where: { orderId: locked.id, status: 'ACTIVE' },
      });
      for (const reservation of reservations) {
        const listing = await manager.findOne(MarketplaceListing, {
          where: { id: reservation.listingId },
          lock: { mode: 'pessimistic_write' },
        });
        if (listing) {
          listing.reservedQuantity =
            Number(listing.reservedQuantity) - Number(reservation.quantity);
          await manager.save(listing);
        }
        reservation.status = 'RELEASED';
        reservation.releasedAt = new Date();
        await manager.save(reservation);
      }
      if (
        locked.status !== MarketplaceOrderStatus.PENDING_FARMER_CONFIRMATION
      ) {
        await this.restoreConvertedReservations(manager, locked.id);
      }
      const previous = locked.status;
      locked.status = status;
      await manager.save(locked);
      await manager.save(MarketplaceOrderHistory, {
        orderId: locked.id,
        fromStatus: previous,
        toStatus: status,
        changedBy: userId,
        note: 'Cancelled by customer',
      });
      await this.enqueueNotification(
        manager,
        locked.farmerProfileId,
        'marketplace_order_cancelled',
        `Order ${locked.orderNumber} was cancelled`,
        `marketplace_order_cancelled:${locked.id}`,
        { orderId: locked.id, orderNumber: locked.orderNumber },
      );
      return locked;
    });
  }

  private async restoreConvertedReservations(
    manager: EntityManager,
    orderId: string,
  ) {
    const reservations = await manager.find(MarketplaceInventoryReservation, {
      where: { orderId, status: 'CONVERTED' },
    });
    for (const reservation of reservations) {
      const listing = await manager.findOne(MarketplaceListing, {
        where: { id: reservation.listingId },
        lock: { mode: 'pessimistic_write' },
      });
      if (listing) {
        listing.soldQuantity = Math.max(
          0,
          Number(listing.soldQuantity) - Number(reservation.quantity),
        );
        await manager.save(listing);
      }
      reservation.status = 'RELEASED';
      reservation.releasedAt = new Date();
      await manager.save(reservation);
    }
  }

  private async ownedListing(userId: string, id: string) {
    const farmer = await this.requireFarmer(userId);
    const listing = await this.listings.findOne({
      where: { id, farmerProfileId: farmer.id },
    });
    if (!listing) throw new NotFoundException('Listing not found');
    return listing;
  }
  private async availableListing(id: string) {
    const listing = await this.listings.findOne({ where: { id } });
    if (!listing || listing.status !== MarketplaceListingStatus.ACTIVE)
      throw new NotFoundException('Listing is not available');
    return listing;
  }
  private async requireFarmer(userId: string) {
    const farmer = await this.farmerProfiles.findOne({ where: { userId } });
    const user = await this.users.findOne({ where: { id: userId } });
    if (!farmer || user?.role !== UserRole.FARMER)
      throw new ForbiddenException('Farmer access required');
    return farmer;
  }
  private async requireCustomer(userId: string) {
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user || user.role !== UserRole.BUYER)
      throw new ForbiddenException('Customer access required');
  }
  private async requireAdmin(userId: string) {
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user || user.role !== UserRole.ADMIN) {
      throw new ForbiddenException('Administrator access required');
    }
  }
  private async requireCrop(id: number) {
    if (!(await this.crops.findOne({ where: { id: String(id) } })))
      throw new BadRequestException('Crop not found');
  }
  private async enqueueNotification(
    manager: EntityManager,
    farmerProfileId: string,
    type: string,
    message: string,
    idempotencyKey?: string,
    extraPayload: Record<string, unknown> = {},
  ) {
    const profile = await manager.findOne(FarmerProfile, {
      where: { id: farmerProfileId },
      select: { id: true, userId: true },
    });
    if (!profile?.userId) return;
    await manager.query(
      `INSERT INTO notification_jobs (
         user_id, notification_type, scheduled_at, execution_status, retry_count, idempotency_key, attempts, payload
       ) VALUES ($1, $2, NOW(), 'pending', 0, $3, '[]'::jsonb, $4::jsonb)
       ON CONFLICT (idempotency_key) DO NOTHING`,
      [
        profile.userId,
        type,
        idempotencyKey || `${type}:${profile.userId}:${Date.now()}`,
        JSON.stringify({ message, farmerProfileId, ...extraPayload }),
      ],
    );
  }
}
