const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const path = require('path');
const winston = require('winston');
const { Client, LocalAuth } = require('whatsapp-web.js');
const PostgreSQLManager = require('./config/database');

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
let messagesLoaded = false; // Flag to prevent duplicate message loading
let whatsappClientInitializationPromise = null; // Promise to prevent multiple simultaneous initializations

// Import Profile Picture Manager
const ProfilePictureManager = require('./utils/profilePictureManager');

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
      '--disable-gpu',
      '--disable-web-security',
      '--disable-features=VizDisplayCompositor'
    ],
    executablePath: process.env.PUPPETEER_EXECUTABLE_PATH, // Use if you have a specific Chrome/Chromium path
  }
});

// Initialize Profile Picture Manager
const profilePictureManager = new ProfilePictureManager(whatsappClient);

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
    if (!messagesLoaded) {
      setTimeout(async () => {
        try {
          logger.info('WhatsApp ready - initiating message history load...');
          const messages = await loadMessagesFromWhatsApp(null, 100);
          logger.info(`Completed loading ${messages.length} messages from WhatsApp history-1`);
          messagesLoaded = true; // Set flag to prevent duplicate loading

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

// Tambahkan error handling untuk mengatasi ProtocolError
whatsappClient.on('error', (error) => {
  logger.error('WhatsApp client error:', error);
  if (error.message.includes('Protocol error') || error.message.includes('Execution context was destroyed')) {
    logger.info('Attempting to reconnect WhatsApp client...');
    setTimeout(() => {
      if (!whatsappConnected && !whatsappInitializing) {
        whatsappClient.initialize();
      }
    }, 5000); // Coba koneksi ulang setelah 5 detik
  }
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
      // Dapatkan informasi chat untuk menentukan nama kontak atau grup
      const chat = await whatsappClient.getChatById(message.from);

      // Tambahkan informasi kontak atau grup ke objek pesan
      if (chat && chat.isGroup) {
        message.groupName = chat.name;
      } else {
        message.contactName = chat?.name || null;
      }

      // Ambil profile picture URL menggunakan ProfilePictureManager
      try {
        logger.info(`Attempting to get profile picture for ${message.from}`);
        const profilePicUrl = await profilePictureManager.getProfilePicture(message.from);
        logger.info(`Successfully got profile picture for ${message.from}: ${profilePicUrl}`);
        message.profilePicUrl = profilePicUrl;
      } catch (picError) {
        logger.warn(`Could not get profile picture for ${message.from}:`, picError.message);
        message.profilePicUrl = null;
      }

      // Simpan pesan ke database (ini akan mengirim ke klien socket)
      await saveMessageToDatabase(message);
      logger.debug(`Message ${message.id._serialized} saved to database`);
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
          updateFields.push('is_sent = true');
          break;
        case 2: // Message DELIVERED
          updateFields.push('is_sent = true', 'is_delivered = true');
          break;
        case 3: // Message READ
          updateFields.push('is_sent = true', 'is_delivered = true', 'is_read = true');
          break;
      }

      if (updateFields.length > 0) {
        const updateQuery = `UPDATE messages SET ${updateFields.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id_message = $1`;

        await dbManager.run(updateQuery, [message.id._serialized]);
        logger.info(`Message ${message.id._serialized} status updated to ack: ${ack}`);
      }
    } catch (error) {
      logger.error('Error handling message ack:', error.message);
    }
  });

  // Event handler untuk pesan yang dikirim
  whatsappClient.on('message_create', async (message) => {
    logger.debug(`Message created: ${message.body}`);
    try {
      // Simpan pesan yang dikirim oleh user
      if (message.fromMe) {
        logger.info(`Saving sent message from user: ${message.body}`);

        // Dapatkan informasi chat untuk menentukan nama kontak atau grup
        try {
          const chat = await whatsappClient.getChatById(message.to);

          // Tambahkan informasi kontak atau grup ke objek pesan
          if (chat && chat.isGroup) {
            message.groupName = chat.name;
          } else {
            message.contactName = chat?.name || null;
          }

          // Ambil profile picture URL menggunakan ProfilePictureManager
          try {
            logger.info(`Attempting to get profile picture for ${message.to}`);
            const profilePicUrl = await profilePictureManager.getProfilePicture(message.to);
            logger.info(`Successfully got profile picture for ${message.to}: ${profilePicUrl}`);
            message.profilePicUrl = profilePicUrl;
          } catch (picError) {
            logger.warn(`Could not get profile picture for ${message.to}:`, picError.message);
            message.profilePicUrl = null;
          }
        } catch (error) {
          logger.error('Error getting chat info for sent message:', error.message);
        }

        // Simpan pesan ke database (ini akan mengirim ke klien socket)
        await saveMessageToDatabase(message);
        logger.debug(`Sent message ${message.id._serialized} saved to database`);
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
  try {
    logger.debug(`Checking if message ${message.id._serialized} exists in database...`);

    // Cek apakah pesan sudah ada di database
    const checkQuery = 'SELECT id_message FROM messages WHERE id_message = $1';
    const row = await dbManager.get(checkQuery, [message.id._serialized]);

    if (row) {
      // Pesan sudah ada, tidak perlu disimpan lagi
      logger.info(`Message with id ${message.id._serialized} already exists in database, skipping save`);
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

    // Ekstrak informasi kontak dan grup dari pesan
    let contactName = message.contactName || null;
    let groupName = message.groupName || null;

    // Jika informasi kontak/grup belum ada, coba ekstrak dari data pesan
    if (!contactName && !groupName) {
      // Jika pesan dari grup, ambil nama grup
      if (message.from && message.from.includes('@g.us')) {
        groupName = message._data?.notifyName || message._data?.pushname || null;
      } else {
        // Jika pesan dari kontak individual, ambil nama kontak
        contactName = message._data?.notifyName || message._data?.pushname || null;
      }
    }

    // Simpan pesan ke database
    const insertQuery = `INSERT INTO messages (
        id_message,
        from_number,
        to_number,
        contact_name,
        group_name,
        profile_pic_url,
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
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24)`;
    const timestampConverted = new Date((message.timestamp * 1000) + (7 * 60 * 60 * 1000)).toISOString(); // Konversi timestamp Unix ke ISO + 7 jam untuk WIB (Jakarta)
    const result = await dbManager.run(insertQuery, [
      message.id._serialized,
      message.from,
      message.to,
      contactName,
      groupName,
      message.profilePicUrl || null, // Add profile picture URL
      message.body || '',
      message.type,
      message.subtype || null, // subtype untuk pesan seperti quoted message
      //new Date((message.timestamp * 1000) + (7 * 60 * 60 * 1000)).toISOString(), // Konversi timestamp Unix ke ISO + 7 jam untuk WIB (Jakarta)
      timestampConverted,
      message.isRead ? true : false,
      message.fromMe ? true : false,
      message.isSent ? true : false,
      message.isDelivered ? true : false,
      message.isComposing ? true : false,
      message.isPlayed ? true : false,
      hasMedia ? true : false,
      mediaUrl,
      mediaType,
      mediaFilename,
      mediaSize,
      mediaCaption,
      message.id.device,
      'whatsapp'
    ]);

    logger.info(`Message ${message.id._serialized} successfully saved to database`);

    // Kirim pesan ke semua klien socket setelah berhasil disimpan
    // Hanya kirim dari sini untuk menghindari duplikasi
    io.emit('new_message', {
      id: message.id._serialized,
      from: message.from,
      to: message.to,
      contactName: contactName,
      groupName: groupName,
      profilePicUrl: message.profilePicUrl || null,
      body: message.body,
      type: message.type,
      subtype: message.subtype || null,
      timestamp: message.timestamp,
      fromMe: message.fromMe,
      isFromMe: message.fromMe,
      isRead: message.isRead,
      isSent: message.isSent,
      isDelivered: message.isDelivered,
      hasMedia: message.hasMedia || false,
      is_from_me: message.fromMe ? 1 : 0,  // Field tambahan untuk UI
      is_sent: message.isSent ? 1 : 0,
      is_delivered: message.isDelivered ? 1 : 0,
      is_read: message.isRead ? 1 : 0
    });
  } catch (error) {
    // Log error but don't throw if it's a duplicate key violation (message already exists)
    if (error.message.includes('duplicate key value violates unique constraint') || error.message.includes('UNIQUE constraint failed')) {
      logger.info(`Message with id ${message.id._serialized} already exists in database (duplicate key), skipping save`);
      return;
    } else {
      logger.error('Error saving message to database:', error.message);
      throw error;
    }
  }
}

// Fungsi untuk menandai pesan sebagai dihapus
async function markMessageAsDeleted(messageId) {
  try {
    const updateQuery = `UPDATE messages
       SET body = '[pesan dihapus]',
           media_url = NULL,
           media_filename = NULL,
           has_media = false
       WHERE id_message = $1`;

    await dbManager.run(updateQuery, [messageId]);
    logger.info(`Message ${messageId} marked as deleted in database`);

    // Kirim event ke semua klien bahwa pesan telah dihapus
    io.emit('message_deleted', {
      messageId: messageId,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    logger.error('Error marking message as deleted:', error.message);
    throw error;
  }
}

// Fungsi untuk mengambil/memuat pesan dari WhatsApp
async function loadMessagesFromWhatsApp(chatId = null, limit = 100) {
  try {
    logger.info(`Loading messages from WhatsApp${chatId ? ` for chat ${chatId}` : ''}, limit: ${limit}`);

    if (!whatsappConnected) {
      logger.warn('WhatsApp not connected, cannot load messages');
      throw new Error('WhatsApp not connected');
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

    // Ambil semua ID pesan yang sudah ada di database untuk mencegah duplikasi
    const existingMessageIds = new Set();
    try {
      const existingMessages = await dbManager.query('SELECT id_message FROM messages');
      existingMessages.rows.forEach(row => {
        existingMessageIds.add(row.id_message);
      });
      logger.info(`Found ${existingMessageIds.size} existing messages in database to prevent duplicates`);
    } catch (dbError) {
      logger.warn('Could not fetch existing messages for duplicate check:', dbError.message);
    }

    for (const chat of chats) {
      logger.info(`Loading messages from chat: ${chat.id._serialized} (${chat.name || 'Unknown'})`);

      // Ambil pesan dari chat
      const messages = await chat.fetchMessages({ limit: limit });
      logger.info(`Fetched ${messages.length} messages from chat ${chat.id._serialized}`);

      for (const message of messages) {
        processedCount++;
        logger.debug(`Processing message ${processedCount}: ${message.id._serialized} from ${message.from} (type: ${message.type})`);

        // Cek apakah pesan sudah ada di database sebelum memproses
        if (existingMessageIds.has(message.id._serialized)) {
          logger.info(`Message ${message.id._serialized} already exists in database, skipping...`);
          continue;
        }

        // Tambahkan informasi kontak dan grup ke pesan sebelum menyimpan
        // Jika ini pesan dari grup, tambahkan nama grup
        if (chat.isGroup) {
          message.groupName = chat.name;
        } else {
          message.contactName = chat.name;
        }

        // Ambil profile picture URL menggunakan ProfilePictureManager
        try {
          logger.info(`Attempting to get profile picture for ${chat.id._serialized}`);
          const profilePicUrl = await profilePictureManager.getProfilePicture(chat.id._serialized);
          logger.info(`Successfully got profile picture for ${chat.id._serialized}: ${profilePicUrl}`);
          message.profilePicUrl = profilePicUrl;
        } catch (picError) {
          logger.warn(`Could not get profile picture for ${chat.id._serialized}:`, picError.message);
          message.profilePicUrl = null;
        }

        // Simpan pesan ke database jika belum ada
        try {
          await saveMessageToDatabase(message);
          allMessages.push(message);
          savedCount++;
          // Tambahkan ID pesan ke set untuk mencegah duplikasi dalam iterasi ini
          existingMessageIds.add(message.id._serialized);
        } catch (saveError) {
          logger.error(`Error saving message ${message.id._serialized}:`, saveError.message);
        }
      }
    }

    logger.info(`Successfully loaded ${allMessages.length} messages from WhatsApp (processed: ${processedCount}, saved: ${savedCount})`);
    return allMessages;
  } catch (error) {
    logger.error('Error loading messages from WhatsApp:', error.message);
    throw error;
  }
}


// Route untuk favicon agar tidak menghasilkan error 404
app.get('/favicon.ico', (req, res) => {
  res.status(204).send(); // No Content
});

// Middleware
app.use(express.static(path.join(__dirname, 'public')));

// Initialize PostgreSQL Manager
const dbManager = new PostgreSQLManager();

// Initialize database connection
dbManager.initialize()
  .then(() => {
    logger.info('Connected to PostgreSQL database.');
  })
  .catch(err => {
    logger.error('Could not connect to PostgreSQL database:', err.message);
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
app.get('/api/messages', async (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 50;
    const offset = parseInt(req.query.offset) || 0;
    const from = req.query.from || null;
    const to = req.query.to || null;
    const chat = req.query.chat || null; // New parameter to get messages for a specific chat (either from or to)
    const type = req.query.type || null;

    let query = 'SELECT * FROM messages';
    let params = [];
    let whereClause = [];

    if (chat) {
      // Jika parameter chat disediakan, ambil pesan dari atau ke nomor tersebut
      whereClause.push('(from_number = $1 OR to_number = $1)');
      params.push(chat);
    } else {
      // Jika tidak ada parameter chat, gunakan logika lama
      if (from) {
        whereClause.push('from_number = $1');
        params.push(from);
      }

      if (to) {
        const paramIndex = whereClause.length + 1;
        whereClause.push(`to_number = $${paramIndex}`);
        params.push(to);
      }
    }

    if (type) {
      const paramIndex = whereClause.length + 1;
      whereClause.push(`type = $${paramIndex}`);
      params.push(type);
    }

    if (whereClause.length > 0) {
      query += ' WHERE ' + whereClause.join(' AND ');
    }

    const orderLimitOffsetIndex = whereClause.length + 1;
    query += ` ORDER BY timestamp DESC LIMIT $${orderLimitOffsetIndex} OFFSET $${orderLimitOffsetIndex + 1}`;
    params.push(limit, offset);

    const result = await dbManager.query(query, params);

    // Ensure profile_pic_url is included in the response
    const messagesWithProfilePic = result.rows.map(row => ({
      ...row,
      profilePicUrl: row.profile_pic_url || null
    }));

    res.json({
      success: true,
      count: messagesWithProfilePic.length,
      messages: messagesWithProfilePic
    });
  } catch (error) {
    logger.error('Error fetching messages from database:', error.message);
    res.status(500).json({ success: false, error: error.message });
  }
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
  socket.on('start_whatsapp_login', async () => {
    if (whatsappConnected || whatsappInitializing) {
      logger.info('WhatsApp is already connected or initializing');
      if (whatsappInitializing && whatsappClientInitializationPromise) {
        // Wait for the current initialization to complete
        await whatsappClientInitializationPromise.catch(() => {}); // Catch to prevent unhandled rejection
      }
      return;
    }

    // Create a promise to track the initialization
    whatsappClientInitializationPromise = new Promise((resolve, reject) => {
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
        whatsappClientInitializationPromise = null; // Clear the promise
        socket.emit('whatsapp_connected');

        // Setup message handlers hanya sekali
        if (!messageHandlersSetup) {
          setupMessageHandlers();
          messageHandlersSetup = true;

          // Muat history pesan setelah handler siap (hanya jika belum pernah dimuat sebelumnya)
          if (!messagesLoaded) {
            setTimeout(async () => {
              try {
                logger.info('WhatsApp ready - initiating message history load...');
                const messages = await loadMessagesFromWhatsApp(null, 100);
                logger.info(`Completed loading ${messages.length} messages from WhatsApp history-2`);
                messagesLoaded = true; // Set flag to prevent duplicate loading
                resolve(); // Resolve the promise
              } catch (error) {
                logger.error('Error loading message history:', error.message);
                resolve(); // Still resolve to allow other operations
              }
            }, 3000); // Delay 3 detik untuk memastikan koneksi benar-benar siap
          } else {
            resolve(); // Resolve the promise if messages are already loaded
          }
        } else {
          resolve(); // Resolve the promise if handlers are already set up
        }
      });

      // Event ketika autentikasi gagal
      whatsappClient.on('auth_failure', (msg) => {
        logger.error('WhatsApp authentication failed:', msg);
        whatsappConnected = false;
        whatsappInitializing = false;
        whatsappClientInitializationPromise = null; // Clear the promise
        messageHandlersSetup = false; // Reset handler setup flag
        messagesLoaded = false; // Reset message loaded flag
        socket.emit('whatsapp_auth_failure', msg);
        reject(new Error(msg)); // Reject the promise
      });

      // Event ketika terputus
      whatsappClient.on('disconnected', (reason) => {
        logger.info('WhatsApp client disconnected:', reason);
        whatsappConnected = false;
        whatsappInitializing = false;
        whatsappClientInitializationPromise = null; // Clear the promise
        messageHandlersSetup = false; // Reset handler setup flag
        messagesLoaded = false; // Reset message loaded flag
        socket.emit('whatsapp_disconnected', reason);
        reject(new Error(`Disconnected: ${reason}`)); // Reject the promise
      });

      // Event untuk error
      whatsappClient.on('error', (error) => {
        logger.error('WhatsApp client error during login:', error);
        if (error.message.includes('Protocol error') || error.message.includes('Execution context was destroyed')) {
          logger.info('Protocol error detected, resetting client state...');
          whatsappConnected = false;
          whatsappInitializing = false;
          whatsappClientInitializationPromise = null; // Clear the promise
          messageHandlersSetup = false;
          messagesLoaded = false;
          socket.emit('whatsapp_disconnected', 'Protocol error');
          reject(error); // Reject the promise
        }
      });

      // Mulai proses login
      whatsappClient.initialize().catch(err => {
        logger.error('Error initializing WhatsApp client:', err);
        whatsappInitializing = false;
        whatsappClientInitializationPromise = null; // Clear the promise
        reject(err); // Reject the promise
      });
    });

    // Wait for the initialization to complete
    try {
      await whatsappClientInitializationPromise;
    } catch (error) {
      logger.error('WhatsApp initialization failed:', error.message);
    }
  });

  // Event untuk menghentikan proses WhatsApp
  socket.on('stop_whatsapp', async () => {
    logger.info('Stopping WhatsApp client');
    await cleanupWhatsAppProcesses();

    whatsappConnected = false;
    whatsappInitializing = false;
    messageHandlersSetup = false;
    messagesLoaded = false;
    whatsappClientInitializationPromise = null;
    socket.emit('whatsapp_stopped');
  });

  // Event untuk cek session dan mulai proses jika diperlukan
  socket.on('check_session_and_start', async () => {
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
        whatsappClientInitializationPromise = null; // Clear the promise
        socket.emit('whatsapp_connected');

        // Setup message handlers hanya sekali
        if (!messageHandlersSetup) {
          setupMessageHandlers();
          messageHandlersSetup = true;

          // Muat history pesan setelah handler siap (hanya jika belum pernah dimuat sebelumnya)
          if (!messagesLoaded) {
            setTimeout(async () => {
              try {
                logger.info('WhatsApp ready - initiating message history load...');
                const messages = await loadMessagesFromWhatsApp(null, 100);
                logger.info(`Completed loading ${messages.length} messages from WhatsApp history`);
                messagesLoaded = true; // Set flag to prevent duplicate loading
              } catch (error) {
                logger.error('Error loading message history:', error.message);
              }
            }, 3000); // Delay 3 detik untuk memastikan koneksi benar-benar siap
          }
        }
      });

      // Event ketika autentikasi gagal
      whatsappClient.on('auth_failure', (msg) => {
        logger.error('WhatsApp authentication failed:', msg);
        whatsappConnected = false;
        whatsappInitializing = false;
        whatsappClientInitializationPromise = null; // Clear the promise
        messageHandlersSetup = false; // Reset handler setup flag
        messagesLoaded = false; // Reset message loaded flag
        socket.emit('whatsapp_auth_failure', msg);
      });

      // Event ketika terputus
      whatsappClient.on('disconnected', (reason) => {
        logger.info('WhatsApp client disconnected:', reason);
        whatsappConnected = false;
        whatsappInitializing = false;
        whatsappClientInitializationPromise = null; // Clear the promise
        messageHandlersSetup = false; // Reset handler setup flag
        messagesLoaded = false; // Reset message loaded flag
        socket.emit('whatsapp_disconnected', reason);
      });

      // Event untuk error
      whatsappClient.on('error', (error) => {
        logger.error('WhatsApp client error during login:', error);
        if (error.message.includes('Protocol error') || error.message.includes('Execution context was destroyed')) {
          logger.info('Protocol error detected, resetting client state...');
          whatsappConnected = false;
          whatsappInitializing = false;
          whatsappClientInitializationPromise = null; // Clear the promise
          messageHandlersSetup = false;
          messagesLoaded = false;
          socket.emit('whatsapp_disconnected', 'Protocol error');
        }
      });

      // Mulai proses login
      whatsappClient.initialize().catch(err => {
        logger.error('Error initializing WhatsApp client:', err);
        whatsappInitializing = false;
        whatsappClientInitializationPromise = null; // Clear the promise
      });
    } else if (whatsappConnected) {
      // Jika sudah terhubung, kirim status bahwa sudah terhubung
      logger.info('WhatsApp already connected');
      socket.emit('whatsapp_connected');
    } else if (whatsappInitializing) {
      // Jika sedang menginisialisasi, kirim status bahwa sedang menginisialisasi
      if (whatsappClientInitializationPromise) {
        // Wait for the current initialization to complete
        await whatsappClientInitializationPromise.catch(() => {}); // Catch to prevent unhandled rejection
      }
      logger.info('WhatsApp already initializing');
      socket.emit('whatsapp_login_started');
    }
  });

  // Contoh event untuk logging dari client-side
  socket.on('log_event', async (data) => {
    const { level, message } = data;
    logger.log(level, message);
    try {
      // Tambahkan log ke database
      const insertQuery = 'INSERT INTO logs (level, message) VALUES ($1, $2) RETURNING id';

      const result = await dbManager.run(insertQuery, [level, message]);
      const logId = result.rows[0].id;

      logger.info(`Log inserted into DB with ID ${logId}`);
      // Broadcast log baru ke semua klien
      io.emit('new_log', { id: logId, level, message, timestamp: new Date().toISOString() });
    } catch (err) {
      logger.error('Error inserting log into DB:', err.message);
    }
  });

  // Event untuk memuat pesan dari WhatsApp
  socket.on('load_messages_from_whatsapp', async (data) => {
    try {
      const { chatId, limit = 100 } = data || {};
      logger.info(`Socket event: load_messages_from_whatsapp - chatId: ${chatId}, limit: ${limit}`);

      const messages = await loadMessagesFromWhatsApp(chatId, limit);

      // Kirim pesan ke semua klien yang terhubung, bukan hanya ke pengirim
      io.emit('messages_loaded', {
        success: true,
        count: messages.length,
        messages: messages.map(msg => ({
          id: msg.id._serialized,
          from: msg.from,
          to: msg.to,
          contactName: msg.contactName || null,
          groupName: msg.groupName || null,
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

// Function to ensure all WhatsApp-related processes are terminated
async function cleanupWhatsAppProcesses() {
  if (whatsappClient) {
    try {
      // Check if the client exists and has a destroy method
      if (whatsappClient && typeof whatsappClient.destroy === 'function') {
        // whatsapp-web.js destroy method might not always return a promise
        const destroyResult = whatsappClient.destroy();
        // If destroy returns a promise, await it
        if (destroyResult && typeof destroyResult.then === 'function') {
          await destroyResult;
        }
        logger.info('WhatsApp client destroyed');
      }
    } catch (error) {
      logger.error('Error destroying WhatsApp client during shutdown:', error.message || error);
    }
  }

  // Kill any remaining Chrome processes associated with our session
  try {
    const { exec } = require('child_process');
    const sessionPath = 'session/session-wa_crm_session';

    // Use a promise-based approach for exec
    const execPromise = (command) => {
      return new Promise((resolve, reject) => {
        exec(command, (error, stdout, stderr) => {
          if (error) {
            reject(error);
          } else {
            resolve({ stdout, stderr });
          }
        });
      });
    };

    // Find and kill Chrome processes using our session directory
    const result = await execPromise(`pgrep -f "${sessionPath}"`);
    if (result.stdout.trim()) {
      const pids = result.stdout.trim().split('\n');
      for (const pid of pids) {
        if (pid) {
          try {
            process.kill(pid, 'SIGTERM');
            logger.info(`Terminated Chrome process with PID: ${pid}`);
          } catch (killError) {
            logger.warn(`Could not terminate process ${pid}:`, killError.message);
            // Try force kill if SIGTERM fails
            try {
              process.kill(pid, 'SIGKILL');
              logger.info(`Force killed Chrome process with PID: ${pid}`);
            } catch (forceKillError) {
              logger.error(`Could not force kill process ${pid}:`, forceKillError.message);
            }
          }
        }
      }
    }
  } catch (execError) {
    // It's OK if pgrep doesn't find any processes, just log if it's another error
    if (execError.code !== 1) { // code 1 means no processes found
      logger.warn('Error finding Chrome processes to terminate:', execError.message);
    }
  }
}

// Handle graceful shutdown
process.on('SIGINT', async () => {
  logger.info('Received SIGINT, shutting down gracefully...');
  await cleanupWhatsAppProcesses();
  if (dbManager) {
    dbManager.close();
    logger.info('Database connection closed');
  }
  // Give a brief moment for cleanup before exiting
  setTimeout(() => {
    process.exit(0);
  }, 500);
});

process.on('SIGTERM', async () => {
  logger.info('Received SIGTERM, shutting down gracefully...');
  await cleanupWhatsAppProcesses();
  if (dbManager) {
    dbManager.close();
    logger.info('Database connection closed');
  }
  // Give a brief moment for cleanup before exiting
  setTimeout(() => {
    process.exit(0);
  }, 500);
});

// Handle uncaught exceptions and unhandled rejections to ensure cleanup
process.on('uncaughtException', async (error) => {
  logger.error('Uncaught Exception:', error);
  await cleanupWhatsAppProcesses();
  process.exit(1);
});

process.on('unhandledRejection', async (reason, promise) => {
  logger.error('Unhandled Rejection at:', promise, 'reason:', reason);
  await cleanupWhatsAppProcesses();
  process.exit(1);
});

const PORT = process.env.PORT || 4000;
server.listen(PORT, () => {
  logger.info(`Server is running on port ${PORT}`);
});