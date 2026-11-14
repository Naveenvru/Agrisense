const bcrypt = require('bcrypt');
const { Client } = require('pg');

async function setPw() {
  const hash = await bcrypt.hash('password123', 10);
  const client = new Client({
    host: 'localhost',
    port: 5432,
    database: 'agrisense_db',
    user: 'postgres',
    password: 'Naveen@7259'
  });
  await client.connect();
  const emails = ['ravi@agrisense.test', 'naveen@test.com', 'nm800096@gmail.com', 'priya@freshfoods.test'];
  const res = await client.query('UPDATE users SET password_hash = $1 WHERE email = ANY($2)', [hash, emails]);
  console.log('Successfully updated rows:', res.rowCount);
  await client.end();
}
setPw().catch(console.error);

