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
socket.on('whatsapp_connection_status', (status) => {
    if (status.connected) {
        updateWhatsAppStatus('Terhubung', 'text-green');
        updateModalUI(true); // Update UI modal untuk menunjukkan status terhubung
    } else if (status.initializing) {
        updateWhatsAppStatus('Menyiapkan login...', 'text-yellow');
        updateModalUI(false, true); // Update UI modal untuk menunjukkan sedang menginisialisasi
    } else {
        updateWhatsAppStatus('Tidak terhubung', 'text-red');
        updateModalUI(false); // Update UI modal untuk menunjukkan status tidak terhubung
    }
});

socket.on('whatsapp_login_started', () => {
    updateWhatsAppStatus('Menyiapkan login...', 'text-yellow');
    updateModalUI(false, true); // Update UI modal untuk menunjukkan sedang menginisialisasi
});

socket.on('whatsapp_qr', (qr) => {
    updateWhatsAppStatus('Silakan scan QR Code', 'text-yellow');
    // Hanya tampilkan QR code di container jika modal sedang terbuka
    const modalElement = document.getElementById('barcodeModal');
    if (modalElement && modalElement.classList.contains('show')) {
        displayQRCode(qr);
    }
});

socket.on('whatsapp_connected', () => {
    updateWhatsAppStatus('Terhubung', 'text-green');
    updateModalUI(true); // Update UI modal untuk menunjukkan status terhubung
});

socket.on('whatsapp_auth_failure', (message) => {
    updateWhatsAppStatus('Gagal login: ' + message, 'text-red');
    updateModalUI(false); // Update UI modal untuk menunjukkan status tidak terhubung
});

socket.on('whatsapp_disconnected', (reason) => {
    updateWhatsAppStatus('Terputus: ' + reason, 'text-red');
    updateModalUI(false); // Update UI modal untuk menunjukkan status tidak terhubung
});

socket.on('whatsapp_stopped', () => {
    updateWhatsAppStatus('Tidak terhubung', 'text-red');
    updateModalUI(false); // Update UI modal untuk menunjukkan status tidak terhubung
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
            <div class="text-center mb-4">
                <div class="mb-3">
                    <svg xmlns="http://www.w3.org/2000/svg" class="icon icon-lg text-whatsapp-accent" width="64" height="64" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round">
                        <path stroke="none" d="M0 0h24v24H0z" fill="none"/>
                        <path d="M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0" />
                        <path d="M12 9v4l2 2" />
                    </svg>
                </div>
                <p class="text-muted">Buka WhatsApp di ponsel Anda, ketuk <strong>Menu</strong> atau <strong>Setelan</strong> dan pilih <strong>Perangkat Tertaut</strong>.</p>
                <p class="text-muted">Kemudian arahkan kamera ponsel Anda ke kode QR ini.</p>
            </div>

            <div class="text-center p-4 border rounded bg-gray-50 mb-3">
                <div class="d-inline-block bg-white p-3 rounded">
                    <!-- QR Code placeholder -->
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

// Fungsi untuk memperbarui UI modal sesuai status koneksi
function updateModalUI(connected = false, initializing = false) {
    const connectBtn = document.getElementById('connectBtn');
    const disconnectBtn = document.getElementById('disconnectBtn');
    const qrContainer = document.getElementById('qr-container');

    if (connectBtn && disconnectBtn) {
        if (connected) {
            // Sembunyikan tombol "Mulai Scan" dan tampilkan tombol "Putuskan"
            connectBtn.style.display = 'none';
            disconnectBtn.style.display = 'inline-block';

            // Tampilkan pesan bahwa sudah terhubung
            if (qrContainer) {
                qrContainer.innerHTML = `
                    <div class="text-center">
                        <div class="mb-3">
                            <svg xmlns="http://www.w3.org/2000/svg" class="icon icon-lg text-green" width="64" height="64" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round">
                                <path stroke="none" d="M0 0h24v24H0z" fill="none"/>
                                <path d="M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0" />
                                <path d="M9 12l2 2l4 -4" />
                            </svg>
                        </div>
                        <h3 class="text-success">Terhubung ke WhatsApp</h3>
                        <p class="text-muted">Perangkat Anda telah terhubung dengan aman ke WhatsApp.</p>
                    </div>
                `;
            }
        } else if (initializing) {
            // Tampilkan tombol "Putuskan" dan sembunyikan tombol "Mulai Scan" saat menginisialisasi
            connectBtn.style.display = 'none';
            disconnectBtn.style.display = 'inline-block';

            // Tampilkan pesan bahwa sedang menginisialisasi
            if (qrContainer) {
                qrContainer.innerHTML = `
                    <div class="text-center mb-4">
                        <div class="mb-3">
                            <svg xmlns="http://www.w3.org/2000/svg" class="icon icon-lg text-yellow" width="64" height="64" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round">
                                <path stroke="none" d="M0 0h24v24H0z" fill="none"/>
                                <path d="M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0" />
                                <path d="M12 8v4" />
                                <path d="M12 16h.01" />
                            </svg>
                        </div>
                        <h3 class="text-warning">Menyiapkan Koneksi</h3>
                        <p class="text-muted">Sedang menyiapkan koneksi ke WhatsApp...</p>
                        <div class="text-center mt-3">
                            <div class="spinner-border text-warning" role="status">
                                <span class="visually-hidden">Loading...</span>
                            </div>
                        </div>
                    </div>
                `;
            }
        } else {
            // Tampilkan tombol "Mulai Scan" dan sembunyikan tombol "Putuskan"
            connectBtn.style.display = 'inline-block';
            disconnectBtn.style.display = 'none';

            // Kembalikan placeholder QR code
            if (qrContainer) {
                qrContainer.innerHTML = `
                    <div class="text-center mb-4">
                        <div class="mb-3">
                            <svg xmlns="http://www.w3.org/2000/svg" class="icon icon-lg text-whatsapp-accent" width="64" height="64" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round">
                                <path stroke="none" d="M0 0h24v24H0z" fill="none"/>
                                <path d="M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0" />
                                <path d="M12 9v4l2 2" />
                            </svg>
                        </div>
                        <p class="text-muted">Buka WhatsApp di ponsel Anda, ketuk <strong>Menu</strong> atau <strong>Setelan</strong> dan pilih <strong>Perangkat Tertaut</strong>.</p>
                        <p class="text-muted">Kemudian arahkan kamera ponsel Anda ke kode QR ini.</p>
                    </div>

                    <div class="text-center p-4 border rounded bg-gray-50 mb-3">
                        <div class="d-inline-block bg-white p-3 rounded">
                            <!-- QR Code placeholder -->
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

    // Tambahkan event listener untuk whatsapp-status - saat diklik, cek session dan mulai proses jika diperlukan
    const whatsappStatus = document.getElementById('whatsapp-status');
    if (whatsappStatus) {
        whatsappStatus.addEventListener('click', function(e) {
            // Jangan cegah default behavior, biarkan modal terbuka
            // Kita tetap ingin menampilkan modal untuk pengalaman pengguna yang baik

            // Kirim event ke server untuk cek session dan mulai proses jika diperlukan
            socket.emit('check_session_and_start');
        });
    }

    // Pastikan tombol "Putuskan" disembunyikan secara default
    if (disconnectBtn) {
        disconnectBtn.style.display = 'none';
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