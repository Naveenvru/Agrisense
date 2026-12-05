import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

export const AUTH_RATE_LIMIT_KEY = 'auth_rate_limit';

export interface AuthRateLimitOptions {
  maxRequests: number;
  windowMs: number;
}

export const AuthRateLimit = (maxRequests = 15, windowMs = 60_000) =>
  SetMetadata(AUTH_RATE_LIMIT_KEY, { maxRequests, windowMs });

@Injectable()
export class AuthRateLimitGuard implements CanActivate {
  private readonly buckets = new Map<string, number[]>();

  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const options = this.reflector.getAllAndOverride<AuthRateLimitOptions>(
      AUTH_RATE_LIMIT_KEY,
      [context.getHandler(), context.getClass()],
    ) || { maxRequests: 20, windowMs: 60_000 };

    const req = context.switchToHttp().getRequest();
    const ip = req?.ip || req?.socket?.remoteAddress || 'unknown';
    const route = req?.route?.path || req?.originalUrl || 'auth';
    const key = `${ip}:${route}`;
    const now = Date.now();
    const windowStart = now - options.windowMs;

    const recent = (this.buckets.get(key) || []).filter((ts) => ts > windowStart);
    if (recent.length >= options.maxRequests) {
      throw new HttpException(
        'Too many authentication attempts. Please try again later.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    recent.push(now);
    this.buckets.set(key, recent);
    return true;
  }
}
