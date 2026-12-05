import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { MarketplaceService } from './marketplace.service';
import { MarketplaceListingStatus, MarketplaceOrderStatus } from './marketplace.enums';

describe('MarketplaceService', () => {
  const listing = {
    id: '1',
    farmerProfileId: '10',
    quantity: 100,
    reservedQuantity: 10,
    soldQuantity: 20,
    minimumOrderQuantity: 5,
    status: MarketplaceListingStatus.ACTIVE,
  };

  const createService = () => {
    const repository = {
      findOne: jest.fn().mockResolvedValue({ ...listing }),
      save: jest.fn((value) => Promise.resolve(value)),
    };
    const farmerProfiles = {
      findOne: jest.fn().mockResolvedValue({ id: '10', userId: '7' }),
    };
    const users = {
      findOne: jest.fn().mockResolvedValue({ role: 'farmer' }),
    };
    const carts = {
      findOne: jest.fn(),
    };
    const cartItems = {
      findOne: jest.fn(),
      save: jest.fn(),
    };
    const dataSource = { transaction: jest.fn() };
    return {
      service: new MarketplaceService(
        dataSource as never,
        repository as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        carts as never,
        cartItems as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        farmerProfiles as never,
        users as never,
        {} as never,
        {} as never,
      ),
      repository,
      farmerProfiles,
    };
  };

  it('rejects marking a listing sold while inventory remains', async () => {
    const { service } = createService();
    await expect(
      service.updateListingStatus('7', '1', {
        status: MarketplaceListingStatus.SOLD,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects inventory reductions below committed stock', async () => {
    const { service } = createService();
    const manager = {
      findOne: jest.fn().mockResolvedValue({ ...listing }),
    };
    const dataSource = (
      service as unknown as { dataSource: { transaction: jest.Mock } }
    ).dataSource;
    dataSource.transaction.mockImplementation(
      async (callback: (mgr: any) => unknown) =>
        callback(manager),
    );

    await expect(
      service.adjustInventory('7', '1', {
        quantityDelta: -80,
        reason: 'spoilage',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects cart quantities below the listing minimum', async () => {
    const { service } = createService();
    const cartItems = (
      service as unknown as {
        cartItems: { findOne: jest.Mock; save: jest.Mock };
      }
    ).cartItems;
    cartItems.findOne.mockResolvedValue({
      id: '2',
      cartId: '3',
      listingId: '1',
    });
    const carts = (
      service as unknown as {
        carts: { findOne: jest.Mock };
      }
    ).carts;
    carts.findOne.mockResolvedValue({ id: '3', customerId: '8' });

    await expect(
      service.updateCartItem('8', '2', { quantity: 1 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('does not mark COD payment PAID automatically when seller delivers an order', async () => {
    const { service } = createService();
    const order = {
      id: 'ord-1',
      orderNumber: 'ORD-1',
      farmerProfileId: '10',
      customerId: 'buyer-1',
      status: MarketplaceOrderStatus.DISPATCHED,
      paymentStatus: 'PENDING',
    };
    const payment = { id: 'pay-1', orderId: 'ord-1', paymentMethod: 'cash_on_delivery', status: 'PENDING' };
    const manager = {
      findOne: jest.fn(async (entity: any) => {
        if (entity?.name === 'MarketplaceOrder') return order;
        if (entity?.name === 'MarketplacePayment') return payment;
        return null;
      }),
      find: jest.fn().mockResolvedValue([]),
      save: jest.fn(async (val) => val),
    };
    (service as any).dataSource.transaction.mockImplementation(async (cb: any) => cb(manager));

    const updated = await service.updateOrderStatus('7', 'ord-1', {
      status: MarketplaceOrderStatus.DELIVERED,
    });

    expect(updated.paymentStatus).toBe('PENDING');
    expect(payment.status).toBe('PENDING');
  });

  it('rejects seller confirmation of COD payment', async () => {
    const { service } = createService();
    const order = {
      id: 'ord-1',
      farmerProfileId: '10',
      customerId: 'buyer-1',
      status: MarketplaceOrderStatus.DELIVERED,
      paymentStatus: 'PENDING',
    };
    const manager = {
      findOne: jest.fn().mockResolvedValue(order),
    };
    (service as any).dataSource.transaction.mockImplementation(async (cb: any) => cb(manager));

    await expect(
      service.confirmCodPayment('7', 'ord-1', { providerReference: 'COD-123' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('allows buyer to confirm COD payment after delivery with providerReference', async () => {
    const { service } = createService();
    (service as any).users.findOne.mockResolvedValue({ id: 'buyer-1', role: 'buyer' });
    const order = {
      id: 'ord-1',
      customerId: 'buyer-1',
      status: MarketplaceOrderStatus.DELIVERED,
      paymentStatus: 'PENDING',
    };
    const payment = {
      id: 'pay-1',
      orderId: 'ord-1',
      paymentMethod: 'cash_on_delivery',
      status: 'PENDING',
      providerReference: null as string | null,
      verifiedBy: null as string | null,
    };
    const manager = {
      findOne: jest.fn(async (entity: any) => {
        if (entity?.name === 'MarketplaceOrder') return order;
        if (entity?.name === 'MarketplacePayment') return payment;
        return null;
      }),
      save: jest.fn(async (val) => val),
    };
    (service as any).dataSource.transaction.mockImplementation(async (cb: any) => cb(manager));

    const res = await service.confirmCodPayment('buyer-1', 'ord-1', {
      providerReference: 'CASH-RECEIPT-01',
    });

    expect(res.status).toBe('PAID');
    expect(res.providerReference).toBe('CASH-RECEIPT-01');
    expect(res.verifiedBy).toBe('buyer-1');
    expect(order.paymentStatus).toBe('PAID');
  });
});
