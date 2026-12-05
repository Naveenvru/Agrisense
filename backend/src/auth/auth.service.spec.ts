import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';
import { UserRole } from '../users/user.entity';

describe('AuthService', () => {
  const createService = () => {
    const usersService = {
      findOneByEmail: jest.fn(),
      findOneByGoogleId: jest.fn(),
      findOneById: jest.fn(),
      create: jest.fn(async (data) => ({ id: '1', tokenVersion: 0, ...data })),
      update: jest.fn(async (id, data) => ({ id, ...data })),
      updateLastLogin: jest.fn(),
    };
    const jwtService = { sign: jest.fn(() => 'signed-jwt') };
    const notificationsService = { getPreferences: jest.fn() };
    return {
      service: new AuthService(
        usersService as any,
        jwtService as any,
        notificationsService as any,
      ),
      usersService,
    };
  };

  it('rejects public registration for admin role', async () => {
    const { service } = createService();
    await expect(
      service.register({
        name: 'Bad Actor',
        email: 'admin@example.com',
        password: 'Password123!',
        role: UserRole.ADMIN as any,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('does not bypass password verification for demo passwords', async () => {
    const { service, usersService } = createService();
    const realHash = await bcrypt.hash('ActualSecret99!', 4);
    usersService.findOneByEmail.mockResolvedValue({
      id: '5',
      email: 'farmer@example.com',
      passwordHash: realHash,
      role: UserRole.FARMER,
      isActive: true,
    });

    await expect(
      service.login({ email: 'farmer@example.com', password: 'Password@123' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('issues single-use OAuth exchange codes that cannot be replayed', async () => {
    const { service, usersService } = createService();
    const user = {
      id: '9',
      email: 'oauth@example.com',
      role: UserRole.FARMER,
      isActive: true,
      tokenVersion: 0,
      passwordHash: null,
    } as any;
    usersService.findOneById.mockResolvedValue(user);

    const code = service.createOAuthExchangeCode(user);
    const exchanged = await service.exchangeOAuthCode(code);
    expect(exchanged.accessToken).toBe('signed-jwt');

    await expect(service.exchangeOAuthCode(code)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});
