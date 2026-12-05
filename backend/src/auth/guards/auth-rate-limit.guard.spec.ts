import { ExecutionContext, HttpException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthRateLimitGuard } from './auth-rate-limit.guard';

describe('AuthRateLimitGuard', () => {
  it('blocks excessive requests with HTTP 429', () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue({ maxRequests: 2, windowMs: 60_000 }),
    } as unknown as Reflector;
    const guard = new AuthRateLimitGuard(reflector);
    const ctx = {
      getHandler: () => ({}),
      getClass: () => ({}),
      switchToHttp: () => ({
        getRequest: () => ({ ip: '127.0.0.1', route: { path: '/auth/login' } }),
      }),
    } as unknown as ExecutionContext;

    expect(guard.canActivate(ctx)).toBe(true);
    expect(guard.canActivate(ctx)).toBe(true);
    expect(() => guard.canActivate(ctx)).toThrow(HttpException);
  });
});
