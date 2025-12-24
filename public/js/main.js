// File: public/js/main.js
// Buat socket connection
const socket = io();

// Array untuk menyimpan log yang diterima sebelum DOM siap
let pendingLogs = [];

// Tambahkan listener segera, tapi simpan data ke array sementara jika DOM belum siap
socket.on('new_log', (logData) => {
    // Cek apakah DOM sudah dimuat
    if (document.readyState === 'loading' || !document.getElementById('log-output')) {
        // Simpan ke array sementara jika DOM belum siap atau elemen tidak ada
        pendingLogs.push(logData);
    } else {
        // Tambahkan langsung jika DOM sudah siap dan elemen tersedia
        addLogEntry(logData);
    }
});

// Tunggu DOM selesai dimuat sebelum menginisialisasi elemen log
document.addEventListener('DOMContentLoaded', function() {
    const logContainer = document.getElementById('log-output');

    if (logContainer) {
        // Kirim log bahwa client terhubung
        socket.emit('log_event', { level: 'info', message: 'Client connected and loaded page.' });

        // Proses log yang tertunda
        pendingLogs.forEach(logData => {
            addLogEntry(logData);
        });
        // Kosongkan array setelah diproses
        pendingLogs = [];
    }
});

// Fungsi untuk menambahkan log secara aman
function addLogEntry(logData) {
    const logContainer = document.getElementById('log-output');
    if (logContainer && logContainer.appendChild) {
        const logEntry = document.createElement('div');
        logEntry.className = 'alert alert-info';
        logEntry.textContent = `[${logData.timestamp}] ${logData.level.toUpperCase()}: ${logData.message}`;
        logContainer.appendChild(logEntry);
        // Batasi jumlah log yang ditampilkan
        const maxLogs = 10;
        if (logContainer.children.length > maxLogs) {
            logContainer.removeChild(logContainer.firstChild);
        }
    }
}

console.log('Main.js loaded and socket connected.');