import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { RegisterDto } from './register.dto';
import { UserRole } from '../../users/user.entity';

describe('RegisterDto', () => {
  it('allows farmer and buyer roles', async () => {
    for (const role of [UserRole.FARMER, UserRole.BUYER]) {
      const dto = plainToInstance(RegisterDto, {
        name: 'Test User',
        email: `${role}@example.com`,
        password: 'StrongPassword!9',
        role,
      });
      const errors = await validate(dto);
      expect(errors).toHaveLength(0);
    }
  });

  it('rejects admin role on public registration', async () => {
    const dto = plainToInstance(RegisterDto, {
      name: 'Admin Wannabe',
      email: 'admin-attempt@example.com',
      password: 'StrongPassword!9',
      role: UserRole.ADMIN,
    });
    const errors = await validate(dto);
    expect(errors.length).toBeGreaterThan(0);
  });
});
