import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy, VerifyCallback } from 'passport-google-oauth20';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class GoogleStrategy extends PassportStrategy(Strategy, 'google') {
  constructor(private configService: ConfigService) {
    super({
      clientID: configService.get<string>('auth.googleClientId') || 'google-client-id-placeholder',
      clientSecret: configService.get<string>('auth.googleClientSecret') || 'google-client-secret-placeholder',
      callbackURL: configService.get<string>('auth.googleCallbackUrl') || 'http://localhost:5000/auth/google/callback',
      scope: ['email', 'profile'],
    });
  }

  async validate(
    accessToken: string,
    refreshToken: string,
    profile: any,
    done: VerifyCallback,
  ): Promise<any> {
    const { id, name, emails, photos } = profile;
    const verifiedEmail =
      profile?._json?.email_verified === true || profile?._json?.verified_email === true;
    if (!id || !verifiedEmail || !emails?.[0]?.value) {
      return done(new UnauthorizedException('Google sign-in requires a Google-verified email address.'));
    }
    const user = {
      googleId: id,
      email: emails && emails[0] ? emails[0].value : '',
      firstName: name ? name.givenName || '' : '',
      lastName: name ? name.familyName || '' : '',
      displayName: profile.displayName || `${name?.givenName || ''} ${name?.familyName || ''}`.trim(),
      picture: photos && photos[0] ? photos[0].value : '',
      accessToken,
    };
    done(null, user);
  }
}
