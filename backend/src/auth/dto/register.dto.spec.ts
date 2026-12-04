import { validate } from 'class-validator';
import { RegisterDto } from './register.dto';

describe('RegisterDto public role validation', () => {
  const createDto = (role: string): RegisterDto =>
    Object.assign(new RegisterDto(), {
      name: 'Test User',
      email: 'test@example.com',
      password: 'Password123!',
      role,
    });

  it.each(['farmer', 'buyer'])('accepts the %s role', async (role) => {
    const errors = await validate(createDto(role));

    expect(errors).toHaveLength(0);
  });

  it('rejects the admin role', async () => {
    const errors = await validate(createDto('admin'));
    const roleError = errors.find((error) => error.property === 'role');

    expect(roleError).toBeDefined();
    expect(roleError?.constraints).toHaveProperty('isIn');
  });

  it('rejects unknown roles', async () => {
    const errors = await validate(createDto('superuser'));
    const roleError = errors.find((error) => error.property === 'role');

    expect(roleError).toBeDefined();
    expect(roleError?.constraints).toHaveProperty('isIn');
  });
});
