const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const winston = require('winston');

const app = express();
const server = http.createServer(app);
const io = socketIo(server);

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

  socket.on('disconnect', () => {
    logger.info('Client disconnected from Socket.IO');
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