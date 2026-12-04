import { UnauthorizedException } from '@nestjs/common';
import { AuthService } from './auth.service';

describe('AuthService OAuth exchange codes', () => {
  const user = {
    id: '42',
    email: 'farmer@example.test',
    name: 'Test Farmer',
    role: 'farmer',
    isActive: true,
    passwordHash: null,
    tokenVersion: 0,
  };

  const createService = () => {
    const usersService = {
      findOneById: jest.fn().mockResolvedValue(user),
    };
    const jwtService = {
      sign: jest.fn().mockReturnValue('application-jwt'),
    };
    const service = new AuthService(
      usersService as any,
      jwtService as any,
      {} as any,
    );
    return { service, usersService, jwtService };
  };

  it('exchanges a valid code once and returns a session without passwordHash', async () => {
    const { service, usersService } = createService();
    const code = service.createOAuthExchangeCode(user as any);

    const result = await service.exchangeOAuthCode(code);

    expect(result.accessToken).toBe('application-jwt');
    expect(result.user).toMatchObject({ id: user.id, email: user.email });
    expect(result.user).not.toHaveProperty('passwordHash');
    expect(usersService.findOneById).toHaveBeenCalledWith(user.id);
    await expect(service.exchangeOAuthCode(code)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects unknown codes', async () => {
    const { service } = createService();

    await expect(service.exchangeOAuthCode('not-a-real-code')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('rejects expired codes', async () => {
    const { service } = createService();
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000);
    const code = service.createOAuthExchangeCode(user as any);
    now.mockReturnValue(62_000);

    await expect(service.exchangeOAuthCode(code)).rejects.toBeInstanceOf(UnauthorizedException);
    now.mockRestore();
  });
});
