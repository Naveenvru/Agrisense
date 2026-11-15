import { BadRequestException, ConflictException } from '@nestjs/common';
import { MarketplaceService } from './marketplace.service';
import { MarketplaceListingStatus } from './marketplace.enums';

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
      async (callback: (manager: typeof manager) => unknown) =>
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
});
