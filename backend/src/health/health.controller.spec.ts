import { HealthController } from './health.controller';

describe('HealthController', () => {
  it('reports ready only when PostgreSQL and MongoDB respond', async () => {
    const postgres = { query: jest.fn().mockResolvedValue([{ '?column?': 1 }]) };
    const ping = jest.fn().mockResolvedValue({ ok: 1 });
    const mongo = {
      readyState: 1,
      db: { admin: () => ({ ping }) },
    };
    const response = { status: jest.fn() };
    const controller = new HealthController(postgres as any, mongo as any);

    await expect(controller.readiness(response as any)).resolves.toMatchObject({
      status: 'ready',
      checks: { postgres: 'up', mongodb: 'up' },
    });
    expect(response.status).toHaveBeenCalledWith(200);
    expect(postgres.query).toHaveBeenCalledWith('SELECT 1');
    expect(ping).toHaveBeenCalledTimes(1);
  });

  it('returns 503 without exposing connection errors when a dependency is down', async () => {
    const postgres = { query: jest.fn().mockRejectedValue(new Error('secret connection detail')) };
    const mongo = { readyState: 0, db: undefined };
    const response = { status: jest.fn() };
    const controller = new HealthController(postgres as any, mongo as any);

    const result = await controller.readiness(response as any);

    expect(result).toMatchObject({
      status: 'degraded',
      checks: { postgres: 'down', mongodb: 'down' },
    });
    expect(JSON.stringify(result)).not.toContain('secret connection detail');
    expect(response.status).toHaveBeenCalledWith(503);
  });
});
