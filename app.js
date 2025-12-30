const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const winston = require('winston');
const { Client, LocalAuth } = require('whatsapp-web.js');

// Setup Winston Logger
const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.errors({ stack: true }),
    winston.format.splat(),
    winston.format.json()
  ),
  defaultMeta: { service: 'dashboard-app' },
  transports: [
    new winston.transports.File({ filename: path.join(__dirname, 'logs', 'error.log'), level: 'error' }),
    new winston.transports.File({ filename: path.join(__dirname, 'logs', 'combined.log') }),
    new winston.transports.Console({
      format: winston.format.simple()
    })
  ]
});

const app = express();
const server = http.createServer(app);
const io = socketIo(server);

// Status koneksi WhatsApp
let whatsappConnected = false;
let whatsappInitializing = false;

// Inisialisasi WhatsApp client
const whatsappClient = new Client({
  authStrategy: new LocalAuth({
     clientId: 'wa_crm_session',
    dataPath: 'session'
  }),
  puppeteer: {
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-accelerated-2d-canvas',
      '--no-first-run',
      '--no-zygote',
      '--disable-gpu'
    ]
  }
});

// Flag untuk memastikan handler hanya di-setup sekali
let messageHandlersSetup = false;

// Cek status koneksi saat inisialisasi
whatsappClient.on('ready', () => {
  logger.info('WhatsApp client is ready');
  whatsappConnected = true;
  whatsappInitializing = false;

  // Setup message handlers hanya sekali
  if (!messageHandlersSetup) {
    setupMessageHandlers();
    messageHandlersSetup = true;

    // Muat history pesan setelah handler siap
    setTimeout(async () => {
      try {
        logger.info('WhatsApp ready - initiating message history load...');
        const messages = await loadMessagesFromWhatsApp(null, 100);
        logger.info(`Completed loading ${messages.length} messages from WhatsApp history`);

        // Kirim event ke semua klien bahwa pesan telah dimuat
        io.emit('messages_loaded', {
          success: true,
          count: messages.length,
          messages: messages.map(msg => ({
            id: msg.id._serialized,
            from: msg.from,
            to: msg.to,
            body: msg.body,
            type: msg.type,
            timestamp: msg.timestamp,
            fromMe: msg.fromMe,
            hasMedia: msg.hasMedia || false
          }))
        });
      } catch (error) {
        logger.error('Error loading message history:', error.message);

        // Kirim event error ke klien
        io.emit('messages_loaded', {
          success: false,
          error: error.message
        });
      }
    }, 3000); // Delay 3 detik untuk memastikan koneksi benar-benar siap
  }
});

whatsappClient.on('disconnected', (reason) => {
  logger.info('WhatsApp client disconnected:', reason);
  whatsappConnected = false;
  whatsappInitializing = false;
});

whatsappClient.on('auth_failure', (msg) => {
  logger.error('WhatsApp authentication failed:', msg);
  whatsappConnected = false;
  whatsappInitializing = false;
});

// Tambahkan logging untuk event lainnya
whatsappClient.on('loading_screen', (percent) => {
  logger.info('Loading WhatsApp Web:', percent);
});

whatsappClient.on('change_state', (state) => {
  logger.info('WhatsApp client state changed:', state);
});

// Fungsi untuk setup handler event messages
function setupMessageHandlers() {
  logger.info('Setting up message handlers...');

  // Hapus listener yang sudah ada untuk mencegah duplikasi
  whatsappClient.removeAllListeners('message');
  whatsappClient.removeAllListeners('message_ack');
  whatsappClient.removeAllListeners('message_create');
  whatsappClient.removeAllListeners('message_revoke_everyone');
  whatsappClient.removeAllListeners('message_revoke_me');

  // Event handler untuk menerima pesan baru
  whatsappClient.on('message', async (message) => {
    logger.info(`Received message from ${message.from}: ${message.body}`);
    try {
      await saveMessageToDatabase(message);
      logger.debug(`Message ${message.id._serialized} saved to database`);
      // Broadcast pesan ke semua klien socket
      io.emit('new_message', {
        id: message.id._serialized,
        from: message.from,
        to: message.to,
        body: message.body,
        type: message.type,
        timestamp: message.timestamp,
        fromMe: message.fromMe,
        is_sent: message.fromMe ? 1 : 0,
        hasMedia: message.hasMedia || false
      });
      logger.info(`New message event emitted to all clients: ${message.id._serialized}`);
    } catch (error) {
      logger.error('Error handling received message:', error.message);
    }
  });

  // Event handler untuk pesan yang sedang diproses
  whatsappClient.on('message_ack', async (message, ack) => {
    logger.debug(`Message ack received: ${message.id._serialized}, ack: ${ack}`);

    // Update status pesan di database berdasarkan ACK
    try {
      let updateFields = [];
      let params = [];

      switch(ack) {
        case 1: // Message SENT
          updateFields.push('is_sent = 1');
          break;
        case 2: // Message DELIVERED
          updateFields.push('is_sent = 1', 'is_delivered = 1');
          break;
        case 3: // Message READ
          updateFields.push('is_sent = 1', 'is_delivered = 1', 'is_read = 1');
          break;
      }

      if (updateFields.length > 0) {
        const updateQuery = `UPDATE messages SET ${updateFields.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id_message = ?`;
        params.push(message.id._serialized);

        db.run(updateQuery, params, function(err) {
          if (err) {
            if (err.message.includes('has no column named')) {
              logger.warn(`Table structure mismatch in message_ack: ${err.message}, attempting to update table...`);

              // Tambahkan kolom-kolom yang hilang
              addMissingColumns();

              // Coba update dengan kolom dasar
              let basicUpdateFields = [];
              if (ack >= 1) basicUpdateFields.push('is_sent = 1'); // SENT
              if (ack >= 2) basicUpdateFields.push('is_delivered = 1'); // DELIVERED
              if (ack >= 3) basicUpdateFields.push('is_read = 1'); // READ

              if (basicUpdateFields.length > 0) {
                const basicUpdateQuery = `UPDATE messages SET ${basicUpdateFields.join(', ')} WHERE id_message = ?`;
                db.run(basicUpdateQuery, [message.id._serialized], function(basicErr) {
                  if (basicErr) {
                    logger.error('Error updating message status (basic query):', basicErr.message);
                  } else {
                    logger.info(`Message ${message.id._serialized} status updated to ack: ${ack} (using basic query)`);
                  }
                });
              }
            } else {
              logger.error('Error updating message status:', err.message);
            }
          } else {
            logger.info(`Message ${message.id._serialized} status updated to ack: ${ack}`);
          }
        });
      }
    } catch (error) {
      logger.error('Error handling message ack:', error.message);
    }
  });

  // Event handler untuk pesan yang dikirim
  whatsappClient.on('message_create', (message) => {
    logger.debug(`Message created: ${message.body}`);
    try {
      // Simpan pesan yang dikirim oleh user
      if (message.fromMe) {
        logger.info(`Saving sent message from user: ${message.body}`);
        saveMessageToDatabase(message);

        // Kirim pesan ke klien
        io.emit('new_message', {
          id: message.id._serialized,
          from: message.from,
          to: message.to,
          body: message.body,
          type: message.type,
          timestamp: message.timestamp,
          fromMe: message.fromMe,
          is_sent: message.fromMe ? 1 : 0,
          hasMedia: message.hasMedia || false
        });
      }
    } catch (error) {
      logger.error('Error handling created message:', error.message);
    }
  });

  // Event handler untuk pesan yang dihapus
  whatsappClient.on('message_revoke_everyone', async (after, before) => {
    logger.info(`Message revoked by everyone: ${after.id._serialized}`);
    // Tandai pesan sebagai dihapus di database
    if (before) {
      try {
        await markMessageAsDeleted(before.id._serialized);
      } catch (error) {
        logger.error('Error handling revoked message:', error.message);
      }
    }
  });

  // Event handler untuk pesan yang dihapus oleh sender
  whatsappClient.on('message_revoke_me', (message) => {
    logger.info(`Message revoked by me: ${message.id._serialized}`);
    // Tandai pesan sebagai dihapus di database
    try {
      markMessageAsDeleted(message.id._serialized);
    } catch (error) {
      logger.error('Error handling revoked message (me):', error.message);
    }
  });

  logger.info('Message handlers set up successfully');
}

// Fungsi untuk menyimpan pesan ke database
async function saveMessageToDatabase(message) {
  return new Promise((resolve, reject) => {
    logger.debug(`Checking if message ${message.id._serialized} exists in database...`);

    // Cek apakah pesan sudah ada di database
    const checkQuery = 'SELECT id_message FROM messages WHERE id_message = ?';
    db.get(checkQuery, [message.id._serialized], (err, row) => {
      if (err) {
        logger.error('Error checking message existence:', err.message);
        reject(err);
        return;
      }

      if (row) {
        // Pesan sudah ada, tidak perlu disimpan lagi
        logger.info(`Message with id ${message.id._serialized} already exists in database, skipping save`);
        resolve();
        return;
      }

      logger.info(`Saving new message ${message.id._serialized} to database...`);

      // Ambil informasi media jika ada
      let mediaUrl = null;
      let mediaType = null;
      let mediaFilename = null;
      let mediaSize = null;
      let mediaCaption = null;
      let hasMedia = false;

      if (message.hasMedia) {
        hasMedia = true;
        mediaType = message.type;
        mediaFilename = message.filename || null;
        mediaSize = message.size || null;
        mediaCaption = message.caption || message.body || null;
      }

      // Coba simpan pesan ke database dengan semua kolom
      const insertQuery = `
        INSERT INTO messages (
          id_message,
          from_number,
          to_number,
          body,
          type,
          subtype,
          timestamp,
          is_read,
          is_from_me,
          is_sent,
          is_delivered,
          is_composing,
          is_played,
          has_media,
          media_url,
          media_type,
          media_filename,
          media_size,
          media_caption,
          device_id,
          source
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `;

      const stmt = db.prepare(insertQuery);
      stmt.run([
        message.id._serialized,
        message.from,
        message.to,
        message.body || '',
        message.type,
        message.subtype || null, // subtype untuk pesan seperti quoted message
        new Date(message.timestamp * 1000).toISOString(), // Konversi timestamp Unix ke ISO
        message.isRead ? 1 : 0,
        message.fromMe ? 1 : 0,
        message.isSent ? 1 : 0,
        message.isDelivered ? 1 : 0,
        message.isComposing ? 1 : 0,
        message.isPlayed ? 1 : 0,
        hasMedia ? 1 : 0,
        mediaUrl,
        mediaType,
        mediaFilename,
        mediaSize,
        mediaCaption,
        message.id.device,
        'whatsapp'
      ], function(err) {
        if (err) {
          // Jika error karena kolom tidak ditemukan, coba dengan query yang lebih sederhana
          if (err.message.includes('has no column named')) {
            logger.warn('Table structure mismatch detected, attempting to update table and retry...');

            // Tambahkan kolom-kolom yang hilang
            addMissingColumns();

            // Tunggu sebentar agar kolom selesai ditambahkan, lalu coba lagi
            setTimeout(() => {
              // Gunakan query yang lebih sederhana tanpa kolom tambahan
              const simpleInsertQuery = `
                INSERT INTO messages (
                  id_message,
                  from_number,
                  to_number,
                  body,
                  type,
                  timestamp,
                  is_read,
                  is_from_me,
                  is_sent,
                  has_media,
                  media_url,
                  media_type,
                  media_filename,
                  device_id,
                  source
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              `;

              const simpleStmt = db.prepare(simpleInsertQuery);
              simpleStmt.run([
                message.id._serialized,
                message.from,
                message.to,
                message.body || '',
                message.type,
                new Date(message.timestamp * 1000).toISOString(), // Konversi timestamp Unix ke ISO
                message.isRead ? 1 : 0,
                message.fromMe ? 1 : 0,
                message.isSent ? 1 : 0,
                hasMedia ? 1 : 0,
                mediaUrl,
                mediaType,
                mediaFilename,
                message.id.device,
                'whatsapp'
              ], function(simpleErr) {
                if (simpleErr) {
                  logger.error('Error inserting message into database (simple query):', simpleErr.message);
                  reject(simpleErr);
                } else {
                  logger.info(`Message ${message.id._serialized} successfully saved to database with ID: ${this.lastID} (using simple query)`);

                  // Kirim pesan ke semua klien socket setelah berhasil disimpan
                  io.emit('new_message', {
                    id: message.id._serialized,
                    from: message.from,
                    to: message.to,
                    body: message.body,
                    type: message.type,
                    subtype: message.subtype || null,
                    timestamp: message.timestamp,
                    fromMe: message.fromMe,
                    isFromMe: message.fromMe,
                    isRead: message.isRead,
                    isSent: message.isSent,
                    isDelivered: message.isDelivered,
                    hasMedia: message.hasMedia || false
                  });

                  resolve();
                }
              });
              simpleStmt.finalize();
            }, 1000); // Tunggu 1 detik agar kolom ditambahkan
          } else {
            logger.error('Error inserting message into database:', err.message);
            reject(err);
          }
        } else {
          logger.info(`Message ${message.id._serialized} successfully saved to database with ID: ${this.lastID}`);

          // Kirim pesan ke semua klien socket setelah berhasil disimpan
          io.emit('new_message', {
            id: message.id._serialized,
            from: message.from,
            to: message.to,
            body: message.body,
            type: message.type,
            subtype: message.subtype || null,
            timestamp: message.timestamp,
            fromMe: message.fromMe,
            isFromMe: message.fromMe,
            isRead: message.isRead,
            isSent: message.isSent,
            isDelivered: message.isDelivered,
            hasMedia: message.hasMedia || false
          });

          resolve();
        }
      });
      stmt.finalize();
    });
  });
}

// Fungsi untuk menandai pesan sebagai dihapus
async function markMessageAsDeleted(messageId) {
  return new Promise((resolve, reject) => {
    const updateQuery = `
      UPDATE messages
      SET body = '[pesan dihapus]',
          media_url = NULL,
          media_filename = NULL,
          has_media = 0
      WHERE id_message = ?
    `;

    db.run(updateQuery, [messageId], function(err) {
      if (err) {
        logger.error('Error marking message as deleted:', err.message);
        reject(err);
      } else {
        logger.info(`Message ${messageId} marked as deleted in database`);
        resolve();
      }
    });
  });
}

// Fungsi untuk mengambil/memuat pesan dari WhatsApp
async function loadMessagesFromWhatsApp(chatId = null, limit = 100) {
  return new Promise(async (resolve, reject) => {
    try {
      logger.info(`Loading messages from WhatsApp${chatId ? ` for chat ${chatId}` : ''}, limit: ${limit}`);

      if (!whatsappConnected) {
        logger.warn('WhatsApp not connected, cannot load messages');
        reject(new Error('WhatsApp not connected'));
        return;
      }

      let chats;
      if (chatId) {
        logger.info(`Loading messages from specific chat: ${chatId}`);
        // Ambil pesan dari chat tertentu
        const chat = await whatsappClient.getChatById(chatId);
        chats = [chat];
      } else {
        logger.info('Loading messages from all chats');
        // Ambil semua chat
        chats = await whatsappClient.getChats();
      }

      let allMessages = [];
      let processedCount = 0;
      let savedCount = 0;

      for (const chat of chats) {
        logger.info(`Loading messages from chat: ${chat.id._serialized} (${chat.name || 'Unknown'})`);

        // Ambil pesan dari chat
        const messages = await chat.fetchMessages({ limit: limit });
        logger.info(`Fetched ${messages.length} messages from chat ${chat.id._serialized}`);

        for (const message of messages) {
          processedCount++;
          logger.debug(`Processing message ${processedCount}: ${message.id._serialized} from ${message.from} (type: ${message.type})`);

          // Simpan pesan ke database jika belum ada
          try {
            await saveMessageToDatabase(message);
            allMessages.push(message);
            savedCount++;
          } catch (saveError) {
            logger.error(`Error saving message ${message.id._serialized}:`, saveError.message);
          }
        }
      }

      logger.info(`Successfully loaded ${allMessages.length} messages from WhatsApp (processed: ${processedCount}, saved: ${savedCount})`);
      resolve(allMessages);
    } catch (error) {
      logger.error('Error loading messages from WhatsApp:', error.message);
      reject(error);
    }
  });
}


// Route untuk favicon agar tidak menghasilkan error 404
app.get('/favicon.ico', (req, res) => {
  res.status(204).send(); // No Content
});

// Middleware
app.use(express.static(path.join(__dirname, 'public')));

// SQLite Setup
const dbPath = path.join(__dirname, 'data', 'db.sqlite');
const db = new sqlite3.Database(dbPath, (err) => {
  if (err) {
    logger.error('Could not connect to SQLite database:', err.message);
  } else {
    logger.info('Connected to SQLite database.');
    // Buat tabel contoh jika belum ada
    db.run(`CREATE TABLE IF NOT EXISTS logs (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              level TEXT,
              message TEXT,
              timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
            )`, (err) => {
      if (err) {
        logger.error('Error creating logs table:', err.message);
      } else {
        logger.info('Logs table ready.');
      }
    });

    // Buat tabel messages jika belum ada
    db.run(`CREATE TABLE IF NOT EXISTS messages (
              id_message TEXT PRIMARY KEY,
              from_number TEXT,
              to_number TEXT,
              body TEXT,
              type TEXT,
              subtype TEXT,
              timestamp DATETIME,
              is_read BOOLEAN DEFAULT 0,
              is_from_me BOOLEAN DEFAULT 0,
              is_sent BOOLEAN DEFAULT 0,
              is_delivered BOOLEAN DEFAULT 0,
              is_composing BOOLEAN DEFAULT 0,
              is_played BOOLEAN DEFAULT 0,
              has_media BOOLEAN DEFAULT 0,
              media_url TEXT,
              media_type TEXT,
              media_filename TEXT,
              media_size INTEGER,
              media_caption TEXT,
              device_id TEXT,
              source TEXT DEFAULT 'whatsapp',
              created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
              updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )`, (err) => {
      if (err) {
        logger.error('Error creating messages table:', err.message);
      } else {
        logger.info('Messages table ready.');

        // Cek dan tambahkan kolom-kolom yang mungkin hilang di tabel yang sudah ada
        addMissingColumns();
      }
    });

    // Fungsi untuk menambahkan kolom-kolom yang hilang
    function addMissingColumns() {
      const columnsToAdd = [
        { name: 'subtype', type: 'TEXT' },
        { name: 'is_from_me', type: 'BOOLEAN DEFAULT 0' },
        { name: 'is_delivered', type: 'BOOLEAN DEFAULT 0' },
        { name: 'is_composing', type: 'BOOLEAN DEFAULT 0' },
        { name: 'is_played', type: 'BOOLEAN DEFAULT 0' },
        { name: 'media_size', type: 'INTEGER' },
        { name: 'media_caption', type: 'TEXT' },
        { name: 'updated_at', type: 'DATETIME DEFAULT CURRENT_TIMESTAMP' }
      ];

      columnsToAdd.forEach(column => {
        db.run(`ALTER TABLE messages ADD COLUMN ${column.name} ${column.type}`, (err) => {
          if (err && err.message.includes('duplicate column name')) {
            // Kolom sudah ada, tidak apa-apa
            logger.debug(`Column ${column.name} already exists in messages table`);
          } else if (err) {
            logger.warn(`Error adding column ${column.name} to messages table:`, err.message);
          } else {
            logger.info(`Column ${column.name} added to messages table`);
          }
        });
      });
    }
  }
});

// Routes
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'index.html'));
});

app.get('/profile', (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'profile.html'));
});

// API endpoint untuk mengambil pesan dari WhatsApp
app.get('/api/messages/load', async (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 100;
    const chatId = req.query.chatId || null;

    logger.info(`API request to load messages - chatId: ${chatId}, limit: ${limit}`);

    const messages = await loadMessagesFromWhatsApp(chatId, limit);

    res.json({
      success: true,
      count: messages.length,
      messages: messages.map(msg => ({
        id: msg.id._serialized,
        from: msg.from,
        to: msg.to,
        body: msg.body,
        type: msg.type,
        timestamp: msg.timestamp,
        fromMe: msg.fromMe,
        hasMedia: msg.hasMedia || false
      }))
    });
  } catch (error) {
    logger.error('Error in /api/messages/load:', error.message);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

// API endpoint untuk mengambil pesan dari database
app.get('/api/messages', (req, res) => {
  const limit = parseInt(req.query.limit) || 50;
  const offset = parseInt(req.query.offset) || 0;
  const from = req.query.from || null;
  const to = req.query.to || null;
  const type = req.query.type || null;

  let query = 'SELECT * FROM messages';
  let params = [];
  let whereClause = [];

  if (from) {
    whereClause.push('from_number = ?');
    params.push(from);
  }

  if (to) {
    whereClause.push('to_number = ?');
    params.push(to);
  }

  if (type) {
    whereClause.push('type = ?');
    params.push(type);
  }

  if (whereClause.length > 0) {
    query += ' WHERE ' + whereClause.join(' AND ');
  }

  query += ' ORDER BY timestamp DESC LIMIT ? OFFSET ?';
  params.push(limit, offset);

  db.all(query, params, (err, rows) => {
    if (err) {
      logger.error('Error fetching messages from database:', err.message);
      res.status(500).json({ success: false, error: err.message });
      return;
    }

    res.json({
      success: true,
      count: rows.length,
      messages: rows
    });
  });
});

// 404 Error Handler - harus ditempatkan setelah semua routes
app.get('*', (req, res) => {
  res.status(404).sendFile(path.join(__dirname, 'views', '404.html'));
});

// Socket.IO
io.on('connection', (socket) => {
  logger.info('New client connected via Socket.IO');

  // Kirim status koneksi saat klien terhubung
  socket.emit('whatsapp_connection_status', {
    connected: whatsappConnected,
    initializing: whatsappInitializing
  });

  socket.on('disconnect', () => {
    logger.info('Client disconnected from Socket.IO');
  });

  // Event untuk memulai proses login WhatsApp
  socket.on('start_whatsapp_login', () => {
    if (whatsappConnected || whatsappInitializing) {
      logger.info('WhatsApp is already connected or initializing');
      return;
    }

    logger.info('Starting WhatsApp login process');
    whatsappInitializing = true;

    // Kirim event ke client bahwa proses login dimulai
    socket.emit('whatsapp_login_started');

    // Hapus event listener sebelumnya untuk mencegah penumpukan
    whatsappClient.removeAllListeners();

    // Event ketika QR code siap
    whatsappClient.on('qr', (qr) => {
      logger.info('QR Code received');
      socket.emit('whatsapp_qr', qr);
    });

    // Event ketika client siap
    whatsappClient.on('ready', () => {
      logger.info('WhatsApp client is ready');
      whatsappConnected = true;
      whatsappInitializing = false;
      socket.emit('whatsapp_connected');

      // Setup message handlers hanya sekali
      if (!messageHandlersSetup) {
        setupMessageHandlers();
        messageHandlersSetup = true;

        // Muat history pesan setelah handler siap
        setTimeout(async () => {
          try {
            logger.info('WhatsApp ready - initiating message history load...');
            const messages = await loadMessagesFromWhatsApp(null, 100);
            logger.info(`Completed loading ${messages.length} messages from WhatsApp history`);
          } catch (error) {
            logger.error('Error loading message history:', error.message);
          }
        }, 3000); // Delay 3 detik untuk memastikan koneksi benar-benar siap
      }
    });

    // Event ketika autentikasi gagal
    whatsappClient.on('auth_failure', (msg) => {
      logger.error('WhatsApp authentication failed:', msg);
      whatsappConnected = false;
      whatsappInitializing = false;
      socket.emit('whatsapp_auth_failure', msg);
    });

    // Event ketika terputus
    whatsappClient.on('disconnected', (reason) => {
      logger.info('WhatsApp client disconnected:', reason);
      whatsappConnected = false;
      whatsappInitializing = false;
      socket.emit('whatsapp_disconnected', reason);
    });

    // Mulai proses login
    whatsappClient.initialize();
  });

  // Event untuk menghentikan proses WhatsApp
  socket.on('stop_whatsapp', () => {
    logger.info('Stopping WhatsApp client');
    whatsappClient.destroy();
    whatsappConnected = false;
    whatsappInitializing = false;
    socket.emit('whatsapp_stopped');
  });

  // Event untuk cek session dan mulai proses jika diperlukan
  socket.on('check_session_and_start', () => {
    logger.info('Checking session and starting if needed');

    // Kirim status koneksi saat ini
    socket.emit('whatsapp_connection_status', {
      connected: whatsappConnected,
      initializing: whatsappInitializing
    });

    // Jika belum terhubung dan tidak sedang menginisialisasi, mulai proses
    if (!whatsappConnected && !whatsappInitializing) {
      logger.info('WhatsApp not connected, starting initialization');
      whatsappInitializing = true;

      // Kirim event ke client bahwa proses login dimulai
      socket.emit('whatsapp_login_started');

      // Hapus event listener sebelumnya untuk mencegah penumpukan
      whatsappClient.removeAllListeners();

      // Event ketika QR code siap
      whatsappClient.on('qr', (qr) => {
        logger.info('QR Code received');
        socket.emit('whatsapp_qr', qr);
      });

      // Event ketika client siap
      whatsappClient.on('ready', () => {
        logger.info('WhatsApp client is ready');
        whatsappConnected = true;
        whatsappInitializing = false;
        socket.emit('whatsapp_connected');

        // Setup message handlers hanya sekali
        if (!messageHandlersSetup) {
          setupMessageHandlers();
          messageHandlersSetup = true;

          // Muat history pesan setelah handler siap
          setTimeout(async () => {
            try {
              logger.info('WhatsApp ready - initiating message history load...');
              const messages = await loadMessagesFromWhatsApp(null, 100);
              logger.info(`Completed loading ${messages.length} messages from WhatsApp history`);
            } catch (error) {
              logger.error('Error loading message history:', error.message);
            }
          }, 3000); // Delay 3 detik untuk memastikan koneksi benar-benar siap
        }
      });

      // Event ketika autentikasi gagal
      whatsappClient.on('auth_failure', (msg) => {
        logger.error('WhatsApp authentication failed:', msg);
        whatsappConnected = false;
        whatsappInitializing = false;
        socket.emit('whatsapp_auth_failure', msg);
      });

      // Event ketika terputus
      whatsappClient.on('disconnected', (reason) => {
        logger.info('WhatsApp client disconnected:', reason);
        whatsappConnected = false;
        whatsappInitializing = false;
        socket.emit('whatsapp_disconnected', reason);
      });

      // Mulai proses login
      whatsappClient.initialize();
    } else if (whatsappConnected) {
      // Jika sudah terhubung, kirim status bahwa sudah terhubung
      logger.info('WhatsApp already connected');
      socket.emit('whatsapp_connected');
    } else if (whatsappInitializing) {
      // Jika sedang menginisialisasi, kirim status bahwa sedang menginisialisasi
      logger.info('WhatsApp already initializing');
      socket.emit('whatsapp_login_started');
    }
  });

  // Contoh event untuk logging dari client-side
  socket.on('log_event', (data) => {
    const { level, message } = data;
    logger.log(level, message);
    // Tambahkan log ke database SQLite
    const stmt = db.prepare('INSERT INTO logs (level, message) VALUES (?, ?)');
    stmt.run([level, message], function(err) {
      if (err) {
        logger.error('Error inserting log into DB:', err.message);
      } else {
        logger.info(`Log inserted into DB with ID ${this.lastID}`);
        // Broadcast log baru ke semua klien
        io.emit('new_log', { id: this.lastID, level, message, timestamp: new Date().toISOString() });
      }
    });
    stmt.finalize();
  });

  // Event untuk memuat pesan dari WhatsApp
  socket.on('load_messages_from_whatsapp', async (data) => {
    try {
      const { chatId, limit = 100 } = data || {};
      logger.info(`Socket event: load_messages_from_whatsapp - chatId: ${chatId}, limit: ${limit}`);

      const messages = await loadMessagesFromWhatsApp(chatId, limit);

      socket.emit('messages_loaded', {
        success: true,
        count: messages.length,
        messages: messages.map(msg => ({
          id: msg.id._serialized,
          from: msg.from,
          to: msg.to,
          body: msg.body,
          type: msg.type,
          timestamp: msg.timestamp,
          fromMe: msg.fromMe,
          hasMedia: msg.hasMedia || false
        }))
      });
    } catch (error) {
      logger.error('Error in load_messages_from_whatsapp socket event:', error.message);
      socket.emit('messages_loaded', {
        success: false,
        error: error.message
      });
    }
  });

});

const PORT = process.env.PORT || 4000;
server.listen(PORT, () => {
  logger.info(`Server is running on port ${PORT}`);
});