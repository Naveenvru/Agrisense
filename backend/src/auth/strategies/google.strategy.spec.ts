import { UnauthorizedException } from '@nestjs/common';
import { GoogleStrategy } from './google.strategy';

describe('GoogleStrategy profile validation', () => {
  it('rejects a Google profile without a verified email', async () => {
    const done = jest.fn();

    await GoogleStrategy.prototype.validate.call(
      {},
      'provider-access-token',
      '',
      {
        id: 'google-user-1',
        _json: { verified_email: false },
        emails: [{ value: 'unverified@example.test' }],
      },
      done,
    );

    expect(done).toHaveBeenCalledWith(expect.any(UnauthorizedException));
  });

  it('accepts a Google profile with a verified email', async () => {
    const done = jest.fn();

    await GoogleStrategy.prototype.validate.call(
      {},
      'provider-access-token',
      '',
      {
        id: 'google-user-2',
        _json: { verified_email: true },
        emails: [{ value: 'verified@example.test' }],
        name: { givenName: 'Test', familyName: 'Farmer' },
        displayName: 'Test Farmer',
        photos: [],
      },
      done,
    );

    expect(done).toHaveBeenCalledWith(
      null,
      expect.objectContaining({
        googleId: 'google-user-2',
        email: 'verified@example.test',
      }),
    );
  });
});
