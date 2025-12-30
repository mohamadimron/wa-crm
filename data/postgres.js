const { Pool } = require('pg');

// PostgreSQL configuration
const postgresConfig = {
  user: process.env.POSTGRES_USER || 'dbuser',
  host: process.env.POSTGRES_HOST || '192.168.0.105',
  database: process.env.POSTGRES_DB || 'wa-crm',
  password: process.env.POSTGRES_PASSWORD || 'catpussy551011',
  port: process.env.POSTGRES_PORT || 5432,
};

// Create PostgreSQL pool
const pool = new Pool(postgresConfig);

// Test the connection
pool.query('SELECT NOW()', (err, res) => {
  if (err) {
    console.error('PostgreSQL connection error:', err.stack);
  } else {
    console.log('✓ PostgreSQL connected successfully');
  }
});

module.exports = {
  query: (text, params) => pool.query(text, params),
  pool
};