const { Pool } = require('pg');

class PostgreSQLManager {
  constructor() {
    // PostgreSQL configuration
    this.config = {
      user: process.env.POSTGRES_USER || 'dbuser',
      host: process.env.POSTGRES_HOST || '192.168.0.105',
      database: process.env.POSTGRES_DB || 'wa-crm',
      password: process.env.POSTGRES_PASSWORD || 'catpussy551011',
      port: process.env.POSTGRES_PORT || 5432,
    };

    this.pool = new Pool(this.config);
  }

  async initialize() {
    try {
      // Test the connection
      const result = await this.pool.query('SELECT NOW()');
      console.log('✓ PostgreSQL connected successfully');

      // Create messages table if not exists
      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS messages (
          id_message TEXT PRIMARY KEY,
          from_number TEXT,
          to_number TEXT,
          contact_name TEXT,
          group_name TEXT,
          body TEXT,
          type TEXT,
          subtype TEXT,
          timestamp TIMESTAMP,
          is_read BOOLEAN DEFAULT false,
          is_from_me BOOLEAN DEFAULT false,
          is_sent BOOLEAN DEFAULT false,
          is_delivered BOOLEAN DEFAULT false,
          is_composing BOOLEAN DEFAULT false,
          is_played BOOLEAN DEFAULT false,
          has_media BOOLEAN DEFAULT false,
          media_url TEXT,
          media_type TEXT,
          media_filename TEXT,
          media_size INTEGER,
          media_caption TEXT,
          device_id TEXT,
          source TEXT DEFAULT 'whatsapp',
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `);

      // Pastikan kolom-kolom baru sudah ada di tabel
      try {
        // Cek dan tambahkan kolom contact_name jika belum ada
        await this.pool.query(`
          DO $$
          BEGIN
            IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                           WHERE table_name='messages' AND column_name='contact_name') THEN
              ALTER TABLE messages ADD COLUMN contact_name TEXT;
            END IF;
          END $$;
        `);

        // Cek dan tambahkan kolom group_name jika belum ada
        await this.pool.query(`
          DO $$
          BEGIN
            IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                           WHERE table_name='messages' AND column_name='group_name') THEN
              ALTER TABLE messages ADD COLUMN group_name TEXT;
            END IF;
          END $$;
        `);

        // Cek dan tambahkan kolom profile_pic_url jika belum ada
        await this.pool.query(`
          DO $$
          BEGIN
            IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                           WHERE table_name='messages' AND column_name='profile_pic_url') THEN
              ALTER TABLE messages ADD COLUMN profile_pic_url TEXT;
            END IF;
          END $$;
        `);
      } catch (err) {
        console.error('Error checking/adding columns:', err.stack);
      }
      console.log('Messages table ready in PostgreSQL.');

      // Create logs table if not exists
      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS logs (
          id SERIAL PRIMARY KEY,
          level TEXT,
          message TEXT,
          timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `);
      console.log('Logs table ready in PostgreSQL.');
    } catch (err) {
      console.error('PostgreSQL connection error:', err.stack);
      throw err;
    }
  }

  // Query method for SELECT statements
  async query(sql, params = []) {
    const result = await this.pool.query(sql, params);
    return result;
  }

  // Run method for INSERT, UPDATE, DELETE statements
  async run(sql, params = []) {
    const result = await this.pool.query(sql, params);
    return result;
  }

  // Get single row
  async get(sql, params = []) {
    const result = await this.pool.query(sql, params);
    return result.rows[0] || null;
  }

  close() {
    if (this.pool) {
      this.pool.end();
    }
  }
}

module.exports = PostgreSQLManager;