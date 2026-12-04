import authConfig from './auth.config';

describe('auth configuration', () => {
  const originalSecret = process.env.JWT_SECRET;

  afterEach(() => {
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
  });

  it('rejects a missing JWT secret', () => {
    delete process.env.JWT_SECRET;
    expect(() => authConfig()).toThrow(/JWT_SECRET is required/);
  });

  it('rejects a short JWT secret', () => {
    process.env.JWT_SECRET = 'too-short';
    expect(() => authConfig()).toThrow(/at least 32 characters/);
  });

  it('rejects the documented example placeholder', () => {
    process.env.JWT_SECRET = 'replace_with_a_random_secret_at_least_32_chars';
    expect(() => authConfig()).toThrow(/JWT_SECRET is required/);
  });

  it('accepts a sufficiently long configured secret', () => {
    process.env.JWT_SECRET = 'a-random-test-secret-that-is-at-least-32-characters-long';
    expect(authConfig().jwtSecret).toBe(process.env.JWT_SECRET);
  });
});
