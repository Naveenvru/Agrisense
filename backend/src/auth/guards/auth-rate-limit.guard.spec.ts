import { ExecutionContext, TooManyRequestsException } from '@nestjs/common';
import { AuthRateLimitGuard } from './auth-rate-limit.guard';

function contextFor(path: string, ip = '127.0.0.1'): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ route: { path }, ip }),
    }),
  } as unknown as ExecutionContext;
}

describe('AuthRateLimitGuard', () => {
  it('allows ten login attempts and rejects the eleventh in a window', () => {
    const guard = new AuthRateLimitGuard();
    const context = contextFor('login');

    for (let i = 0; i < 10; i += 1) {
      expect(guard.canActivate(context)).toBe(true);
    }

    expect(() => guard.canActivate(context)).toThrow(TooManyRequestsException);
  });

  it('allows five registrations and rejects the sixth in a window', () => {
    const guard = new AuthRateLimitGuard();
    const context = contextFor('register');

    for (let i = 0; i < 5; i += 1) {
      expect(guard.canActivate(context)).toBe(true);
    }

    expect(() => guard.canActivate(context)).toThrow(TooManyRequestsException);
  });

  it('tracks clients independently', () => {
    const guard = new AuthRateLimitGuard();
    const firstClient = contextFor('login', '192.0.2.1');
    const secondClient = contextFor('login', '192.0.2.2');

    for (let i = 0; i < 10; i += 1) guard.canActivate(firstClient);

    expect(guard.canActivate(secondClient)).toBe(true);
  });
});
