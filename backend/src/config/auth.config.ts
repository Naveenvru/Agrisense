import { registerAs } from '@nestjs/config';

export default registerAs('auth', () => {
  // ConfigModule loads the .env file before invoking registered config factories.
  const jwtSecret = process.env.JWT_SECRET?.trim();
  if (
    !jwtSecret ||
    jwtSecret.length < 32 ||
    /^(your_secret|change_me|replace_me|replace[_-]?with)/i.test(jwtSecret)
  ) {
    throw new Error(
      'JWT_SECRET is required and must be at least 32 characters of unpredictable random data.',
    );
  }

  return {
    jwtSecret,
    jwtExpiresIn: process.env.JWT_EXPIRES_IN || '24h',
    googleClientId: process.env.GOOGLE_CLIENT_ID || 'google-client-id-placeholder',
    googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || 'google-client-secret-placeholder',
    googleCallbackUrl:
      process.env.GOOGLE_CALLBACK_URL || 'http://localhost:5000/auth/google/callback',
    port: parseInt(process.env.PORT || '5000', 10),
  };
});
