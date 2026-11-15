import { AcquisitionLockService } from './acquisition-lock.service';

describe('AcquisitionLockService', () => {
  it('shares one in-flight acquisition for concurrent identical keys', async () => {
    const lock = new AcquisitionLockService();
    let runs = 0;
    const operation = async () => {
      runs++;
      await new Promise((resolve) => setTimeout(resolve, 5));
      return 'shared';
    };

    const values = await Promise.all([
      lock.run('weather:region-x:current', operation),
      lock.run('weather:region-x:current', operation),
    ]);

    expect(values).toEqual(['shared', 'shared']);
    expect(runs).toBe(1);
  });

  it('releases a failed lock so a later request can retry', async () => {
    const lock = new AcquisitionLockService();
    await expect(lock.run('market:region-x:tomato', async () => {
      throw new Error('provider failed');
    })).rejects.toThrow('provider failed');

    await expect(lock.run('market:region-x:tomato', async () => 'retried')).resolves.toBe('retried');
  });
});
