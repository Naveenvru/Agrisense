import { UnauthorizedException } from '@nestjs/common';
import { GoogleStrategy } from './google.strategy';

describe('GoogleStrategy', () => {
  const strategy = new GoogleStrategy({
    get: jest.fn((key: string) => {
      if (key === 'auth.googleClientId') return 'client-id';
      if (key === 'auth.googleClientSecret') return 'client-secret';
      return 'http://localhost:5000/auth/google/callback';
    }),
  } as any);

  it('rejects profiles without verified email', async () => {
    const done = jest.fn();
    await strategy.validate(
      'tok',
      'ref',
      {
        id: 'g-1',
        emails: [{ value: 'farmer@example.com', verified: false }],
        _json: { email_verified: false },
      },
      done,
    );
    expect(done).toHaveBeenCalledWith(expect.any(UnauthorizedException), false);
  });

  it('accepts profiles with email_verified = true', async () => {
    const done = jest.fn();
    await strategy.validate(
      'tok',
      'ref',
      {
        id: 'g-2',
        displayName: 'Verified Farmer',
        emails: [{ value: 'verified@example.com', verified: true }],
        _json: { email_verified: true },
      },
      done,
    );
    expect(done).toHaveBeenCalledWith(
      null,
      expect.objectContaining({
        googleId: 'g-2',
        email: 'verified@example.com',
        emailVerified: true,
      }),
    );
  });
});
