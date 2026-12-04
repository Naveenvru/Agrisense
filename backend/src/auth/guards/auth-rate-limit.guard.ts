import {
  CanActivate,
  ExecutionContext,
  Injectable,
  TooManyRequestsException,
} from '@nestjs/common';

type AttemptWindow = { count: number; resetAt: number };

@Injectable()
export class AuthRateLimitGuard implements CanActivate {
  private readonly attempts = new Map<string, AttemptWindow>();
  private readonly windowMs = 15 * 60 * 1000;

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest();
    const route = String(request.route?.path || request.path || 'auth');
    const ip = String(request.ip || request.socket?.remoteAddress || 'unknown');
    const isRegistration = route.includes('register');
    const limit = isRegistration ? 5 : 10;
    const key = `${ip}:${route}`;
    const now = Date.now();

    // Opportunistically discard expired entries to bound memory usage.
    for (const [entryKey, entry] of this.attempts) {
      if (entry.resetAt <= now) this.attempts.delete(entryKey);
    }

    const current = this.attempts.get(key);
    if (!current || current.resetAt <= now) {
      this.attempts.set(key, { count: 1, resetAt: now + this.windowMs });
      return true;
    }

    if (current.count >= limit) {
      throw new TooManyRequestsException('Too many authentication attempts. Please try again in 15 minutes.');
    }

    current.count += 1;
    return true;
  }
}
