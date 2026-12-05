import { registerAs } from '@nestjs/config';

const WEAK_PLACEHOLDER_SECRETS = new Set([
  'your_secret_key',
  'your_jwt_secret_here',
  'secret',
  'changeme',
  'change_me',
  'default_secret',
  'dev_secret',
  'jwt_secret',
]);

export function validateJwtSecret(rawSecret: string | undefined): string {
  const secret = (rawSecret ?? '').trim();
  if (!secret) {
    throw new Error(
      'JWT_SECRET environment variable is required and cannot be empty.',
    );
  }
  if (secret.length < 32) {
    throw new Error(
      'JWT_SECRET must be at least 32 characters long.',
    );
  }
  if (WEAK_PLACEHOLDER_SECRETS.has(secret.toLowerCase())) {
    throw new Error(
      'JWT_SECRET uses an insecure placeholder value and must be rotated.',
    );
  }
  return secret;
}

export default registerAs('auth', () => ({
  jwtSecret: validateJwtSecret(process.env.JWT_SECRET),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '24h',
  googleClientId: process.env.GOOGLE_CLIENT_ID || 'google-client-id-placeholder',
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || 'google-client-secret-placeholder',
  googleCallbackUrl: process.env.GOOGLE_CALLBACK_URL || 'http://localhost:5000/auth/google/callback',
  port: parseInt(process.env.PORT || '5000', 10),
}));
