import { LandParcelsService } from './land-parcels.service';

describe('LandParcelsService profile resolution', () => {
  it('resolves or creates a farmer profile atomically for a list request', async () => {
    const query = jest.fn()
      .mockResolvedValueOnce([{ id: '77' }])
      .mockResolvedValueOnce([]);
    const service = new LandParcelsService({} as any, { query } as any);

    await expect(service.findAllByUser('42')).resolves.toEqual([]);

    expect(query).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('ON CONFLICT (user_id) DO UPDATE'),
      ['42'],
    );
    expect(query).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('FROM farmer_land_parcels WHERE farmer_profile_id = $1'),
      ['77'],
    );
  });
});
