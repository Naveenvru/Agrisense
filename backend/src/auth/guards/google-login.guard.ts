import {
  ExecutionContext,
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthGuard } from '@nestjs/passport';
import * as crypto from 'crypto';

const LOGIN_STATE_TTL_MS = 10 * 60 * 1000;
const MAX_TRACKED_NONCES = 2000;
const consumedLoginNonces = new Map<string, number>();

export function isGoogleOAuthConfigured(configService?: ConfigService): boolean {
  const clientId = (
    configService?.get<string>('auth.googleClientId') ??
    process.env.GOOGLE_CLIENT_ID ??
    ''
  ).trim();
  const clientSecret = (
    configService?.get<string>('auth.googleClientSecret') ??
    process.env.GOOGLE_CLIENT_SECRET ??
    ''
  ).trim();
  return Boolean(
    clientId &&
      clientSecret &&
      !clientId.includes('placeholder') &&
      !clientSecret.includes('placeholder'),
  );
}

function resolveStateSecret(configService?: ConfigService): string {
  const configured =
    configService?.get<string>('auth.jwtSecret') ??
    process.env.JWT_SECRET ??
    '';
  if (configured.trim()) return configured.trim();
  return crypto.createHash('sha256').update('agrisense-oauth-fallback').digest('hex');
}

function pruneConsumed(now: number): void {
  for (const [nonce, expiresAt] of consumedLoginNonces.entries()) {
    if (expiresAt <= now) consumedLoginNonces.delete(nonce);
  }
  while (consumedLoginNonces.size >= MAX_TRACKED_NONCES) {
    const oldest = consumedLoginNonces.keys().next().value;
    if (!oldest) break;
    consumedLoginNonces.delete(oldest);
  }
}

export function issueOAuthLoginState(configService?: ConfigService): string {
  const now = Date.now();
  pruneConsumed(now);
  const expiresAtMs = now + LOGIN_STATE_TTL_MS;
  const nonce = crypto.randomBytes(24).toString('hex');
  const sig = crypto
    .createHmac('sha256', resolveStateSecret(configService))
    .update(`${expiresAtMs}.${nonce}`)
    .digest('hex');
  return `login.${expiresAtMs}.${nonce}.${sig}`;
}

export function verifyAndConsumeOAuthLoginState(
  state: unknown,
  configService?: ConfigService,
): boolean {
  if (typeof state !== 'string') return false;
  const parts = state.split('.');
  if (parts.length !== 4 || parts[0] !== 'login') return false;
  const [, rawExpires, nonce, providedSig] = parts;
  if (
    !/^\d+$/.test(rawExpires) ||
    !/^[a-f0-9]{48}$/i.test(nonce) ||
    !/^[a-f0-9]{64}$/i.test(providedSig)
  ) {
    return false;
  }
  const expiresAtMs = Number(rawExpires);
  const now = Date.now();
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= now || expiresAtMs > now + LOGIN_STATE_TTL_MS + 5_000) {
    return false;
  }
  const expectedSig = crypto
    .createHmac('sha256', resolveStateSecret(configService))
    .update(`${expiresAtMs}.${nonce}`)
    .digest('hex');
  try {
    if (
      !crypto.timingSafeEqual(
        Buffer.from(providedSig, 'hex'),
        Buffer.from(expectedSig, 'hex'),
      )
    ) {
      return false;
    }
  } catch {
    return false;
  }
  pruneConsumed(now);
  if (consumedLoginNonces.has(nonce)) {
    return false;
  }
  consumedLoginNonces.set(nonce, expiresAtMs);
  return true;
}

@Injectable()
export class GoogleLoginGuard extends AuthGuard('google') {
  constructor(@Optional() private readonly configService?: ConfigService) {
    super();
  }

  getAuthenticateOptions(context: ExecutionContext) {
    if (!isGoogleOAuthConfigured(this.configService)) {
      throw new ServiceUnavailableException(
        'Google OAuth is not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.',
      );
    }
    const state = issueOAuthLoginState(this.configService);
    const res = context.switchToHttp().getResponse();
    if (res && typeof res.cookie === 'function') {
      res.cookie('agrisense_oauth_state', state, {
        httpOnly: true,
        sameSite: 'lax',
        maxAge: LOGIN_STATE_TTL_MS,
      });
    }
    return { state };
  }
}
