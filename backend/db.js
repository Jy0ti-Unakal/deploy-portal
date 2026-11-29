require('dotenv').config();
const { Pool } = require('pg');

const pool = new Pool({
  host: process.env.DB_HOST,
  port: process.env.DB_PORT,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  max: 10,                       // at most 10 connections in the pool
  idleTimeoutMillis: 30000,      // close connections idle for 30s
  connectionTimeoutMillis: 5000, // fail after 5s instead of hanging forever
});

// If an idle connection dies (e.g. Postgres restarts), log it instead of crashing
pool.on('error', (err) => {
  console.error('Unexpected database error:', err.message);
});

// Quick check used at server startup
async function testConnection() {
  const result = await pool.query('SELECT current_database() AS db, NOW() AS time');
  return result.rows[0];
}

module.exports = {
  pool,
  query: (text, params) => pool.query(text, params),
  testConnection,
};

// Lets you run `node db.js` directly to test
if (require.main === module) {
  testConnection()
    .then((info) => {
      console.log('✅ Connected to:', info.db, 'at', info.time);
      return pool.end();
    })
    .catch((err) => {
      console.error('❌ Connection failed:', err.message);
      process.exit(1);
    });
}