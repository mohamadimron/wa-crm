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

// Tambahkan listener untuk event WhatsApp
socket.on('whatsapp_login_started', () => {
    updateWhatsAppStatus('Menyiapkan login...', 'text-yellow');
    showQRPlaceholder();
});

socket.on('whatsapp_qr', (qr) => {
    updateWhatsAppStatus('Silakan scan QR Code', 'text-yellow');
    displayQRCode(qr);
});

socket.on('whatsapp_connected', () => {
    updateWhatsAppStatus('Terhubung', 'text-green');
    hideQRCode();
});

socket.on('whatsapp_auth_failure', (message) => {
    updateWhatsAppStatus('Gagal login: ' + message, 'text-red');
    hideQRCode();
});

socket.on('whatsapp_disconnected', (reason) => {
    updateWhatsAppStatus('Terputus: ' + reason, 'text-red');
    hideQRCode();
});

socket.on('whatsapp_stopped', () => {
    updateWhatsAppStatus('Tidak terhubung', 'text-red');
    hideQRCode();
});

// Fungsi untuk memperbarui status WhatsApp
function updateWhatsAppStatus(status, className) {
    const statusElement = document.querySelector('#whatsapp-status .badge');
    const iconElement = document.querySelector('#whatsapp-status .icon');

    if (statusElement) {
        statusElement.textContent = status;
        statusElement.className = `badge badge-outline ${className}`;
    }

    if (iconElement) {
        iconElement.className = `icon ${className.replace('text-', '')}`;
    }
}

// Fungsi untuk menampilkan placeholder QR Code
function showQRPlaceholder() {
    const qrContainer = document.getElementById('qr-container');
    if (qrContainer) {
        qrContainer.innerHTML = `
            <div class="text-center p-4 border rounded bg-gray-50 mb-3">
                <div class="d-inline-block bg-white p-3 rounded">
                    <div class="qr-placeholder d-flex flex-column align-items-center justify-content-center" style="width: 200px; height: 200px; background-color: white; border: 1px solid #ddd;">
                        <div class="qr-pattern mb-2">
                            <div class="qr-dot bg-dark" style="width: 20px; height: 20px;"></div>
                            <div class="qr-dot bg-dark" style="width: 20px; height: 20px;"></div>
                            <div class="qr-dot bg-dark" style="width: 20px; height: 20px;"></div>
                        </div>
                        <div class="qr-center">
                            <svg xmlns="http://www.w3.org/2000/svg" class="icon text-whatsapp-accent" width="48" height="48" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round">
                                <path stroke="none" d="M0 0h24v24H0z" fill="none"/>
                                <path d="M3 12a9 9 0 1 0 18 0a9 9 0 0 0 -18 0" />
                                <path d="M8 14v-4a4 4 0 0 1 8 0v4" />
                                <path d="M10 9l4 0" />
                            </svg>
                        </div>
                    </div>
                </div>
            </div>
        `;
    }
}

// Fungsi untuk menampilkan QR Code
function displayQRCode(qr) {
    const qrContainer = document.getElementById('qr-container');
    if (qrContainer) {
        // Kita akan menampilkan QR code sebagai gambar base64 atau menggunakan library QR Code
        qrContainer.innerHTML = `
            <div class="text-center p-4 border rounded bg-gray-50 mb-3">
                <div class="d-inline-block bg-white p-3 rounded">
                    <img src="https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(qr)}"
                         alt="QR Code"
                         style="width: 200px; height: 200px;" />
                </div>
            </div>
        `;
    }
}

// Fungsi untuk menyembunyikan QR Code
function hideQRCode() {
    const qrContainer = document.getElementById('qr-container');
    if (qrContainer) {
        qrContainer.innerHTML = '';
    }
}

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

    // Tambahkan event listener untuk tombol connect
    const connectBtn = document.getElementById('connectBtn');
    if (connectBtn) {
        connectBtn.addEventListener('click', function() {
            socket.emit('start_whatsapp_login');
        });
    }

    // Tambahkan event listener untuk tombol stop
    const disconnectBtn = document.getElementById('disconnectBtn');
    if (disconnectBtn) {
        disconnectBtn.addEventListener('click', function() {
            socket.emit('stop_whatsapp');
        });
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