import { validateJwtSecret } from './auth.config';

describe('validateJwtSecret', () => {
  it('rejects missing, short, and placeholder secrets', () => {
    expect(() => validateJwtSecret(undefined)).toThrow();
    expect(() => validateJwtSecret('')).toThrow();
    expect(() => validateJwtSecret('short-secret')).toThrow();
    expect(() => validateJwtSecret('your_secret_key')).toThrow();
  });

  it('accepts strong secrets of at least 32 characters', () => {
    const strong = 'a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6';
    expect(validateJwtSecret(strong)).toBe(strong);
  });
});
