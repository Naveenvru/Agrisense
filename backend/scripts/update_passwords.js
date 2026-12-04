const bcrypt = require('bcrypt');
const { Client } = require('pg');
require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });

async function resetSelectedPasswords() {
  const required = ['DB_PASSWORD', 'RESET_PASSWORD', 'TARGET_USER_EMAILS'];
  for (const key of required) {
    if (!process.env[key]) {
      throw new Error(`${key} must be explicitly set before running this password reset script.`);
    }
  }

  const emails = process.env.TARGET_USER_EMAILS
    .split(',')
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);

  if (emails.length === 0) {
    throw new Error('TARGET_USER_EMAILS must contain at least one email address.');
  }

  const passwordHash = await bcrypt.hash(process.env.RESET_PASSWORD, 12);
  const client = new Client({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 5432),
    database: process.env.DB_NAME || 'agrisense_db',
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD,
  });

  try {
    await client.connect();
    const result = await client.query(
      'UPDATE users SET password_hash = $1 WHERE email = ANY($2)',
      [passwordHash, emails],
    );
    console.log('Updated password hashes for selected users:', result.rowCount);
  } finally {
    await client.end();
  }
}

resetSelectedPasswords().catch((error) => {
  console.error('Password reset failed:', error.message);
  process.exitCode = 1;
});
