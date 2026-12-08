import { Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy, VerifyCallback } from 'passport-google-oauth20';
import { ConfigService } from '@nestjs/config';
import { isGoogleOAuthConfigured } from '../guards/google-login.guard';

@Injectable()
export class GoogleStrategy extends PassportStrategy(Strategy, 'google') {
  readonly isConfigured: boolean;

  constructor(private configService: ConfigService) {
    const clientID = configService.get<string>('auth.googleClientId')?.trim();
    const clientSecret = configService.get<string>('auth.googleClientSecret')?.trim();
    const configured = isGoogleOAuthConfigured(configService);
    super({
      clientID: clientID || 'unconfigured-google-client-id',
      clientSecret: clientSecret || 'unconfigured-google-client-secret',
      callbackURL: configService.get<string>('auth.googleCallbackUrl') || 'http://localhost:5000/auth/google/callback',
      scope: ['email', 'profile'],
    });
    this.isConfigured = configured;
  }

  async validate(
    accessToken: string,
    refreshToken: string,
    profile: any,
    done: VerifyCallback,
  ): Promise<any> {
    if (!this.isConfigured) {
      return done(
        new ServiceUnavailableException('Google OAuth is not configured on this server.'),
        false,
      );
    }
    const { id, name, emails, photos } = profile || {};
    const primaryEmail = emails?.[0];
    const email = primaryEmail?.value ? String(primaryEmail.value).trim() : '';
    const rawVerified =
      primaryEmail?.verified ??
      profile?._json?.email_verified ??
      profile?.email_verified;
    const emailVerified = rawVerified === true || rawVerified === 'true';

    if (!email || !emailVerified) {
      return done(
        new UnauthorizedException('Google account email is not verified.'),
        false,
      );
    }

    const user = {
      googleId: id,
      email,
      emailVerified: true,
      firstName: name ? name.givenName || '' : '',
      lastName: name ? name.familyName || '' : '',
      displayName: profile.displayName || `${name?.givenName || ''} ${name?.familyName || ''}`.trim(),
      picture: photos && photos[0] ? photos[0].value : '',
      accessToken,
    };
    done(null, user);
  }
}
