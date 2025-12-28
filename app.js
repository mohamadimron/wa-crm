const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const winston = require('winston');
const { Client, LocalAuth } = require('whatsapp-web.js');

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

// Cek status koneksi saat inisialisasi
whatsappClient.on('ready', () => {
  logger.info('WhatsApp client is ready');
  whatsappConnected = true;
  whatsappInitializing = false;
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

// Inisialisasi WhatsApp client saat server dimulai
// Ini akan memeriksa session yang sudah ada dan otomatis login jika memungkinkan
//whatsappClient.initialize();

// Route untuk favicon agar tidak menghasilkan error 404
app.get('/favicon.ico', (req, res) => {
  res.status(204).send(); // No Content
});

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
  }
});

// Routes
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'index.html'));
});

app.get('/profile', (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'profile.html'));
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

});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  logger.info(`Server is running on port ${PORT}`);
});