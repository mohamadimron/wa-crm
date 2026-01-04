// File: public/js/main.js
console.log('Main.js loaded - starting initialization');

// Buat socket connection
const socket = io();
console.log('Socket connection created:', socket ? 'SUCCESS' : 'FAILED');

// Flag untuk mencegah multiple initialization
let isAppInitialized = false;

// Track chat yang sedang aktif
let activeChatId = null;

// Track WhatsApp connection status
let whatsappConnected = false;

// Track if messages have been loaded from WhatsApp
let messagesLoadedFromWhatsApp = false;

// Array untuk menyimpan log yang diterima sebelum DOM siap
let pendingLogs = [];
console.log('Pending logs array initialized');

// Check if DOM is already loaded
console.log('Document ready state:', document.readyState);
if (document.readyState === 'loading') {
    console.log('Document still loading, waiting for DOMContentLoaded');
} else {
    console.log('Document already loaded, initialization will happen in DOMContentLoaded');
    // Jika document sudah siap, panggil langsung - TAPI KITA HINDARI DUPLIKASI
    // initializeApp(); // Commented out to prevent duplicate calls with DOMContentLoaded
}

// Fungsi untuk inisialisasi aplikasi
function initializeApp() {
    if (isAppInitialized) {
        console.log('App already initialized, skipping duplicate initialization');
        return;
    }

    isAppInitialized = true;
    console.log('initializeApp called');
    // Muat pesan-pesan dari database saat halaman dimuat
    setTimeout(() => {
        console.log('Loading all messages from database from initializeApp...');
        loadAllMessagesFromDatabase();
    }, 1000); // Delay 1 detik untuk memastikan koneksi socket sudah siap
}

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
        whatsappConnected = true; // Update global connection status
    } else if (status.initializing) {
        updateWhatsAppStatus('Menyiapkan login...', 'text-yellow');
        updateModalUI(false, true); // Update UI modal untuk menunjukkan sedang menginisialisasi
        whatsappConnected = false; // Update global connection status
    } else {
        updateWhatsAppStatus('Tidak terhubung', 'text-red');
        updateModalUI(false); // Update UI modal untuk menunjukkan status tidak terhubung
        whatsappConnected = false; // Update global connection status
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
    whatsappConnected = true; // Update global connection status

    console.log('WhatsApp connected - messages will be loaded via messages_loaded event');

    // Tampilkan loading indicator untuk menunjukkan bahwa pesan sedang dimuat dari WhatsApp
    showLoadingIndicator();
});

socket.on('whatsapp_auth_failure', (message) => {
    updateWhatsAppStatus('Gagal login: ' + message, 'text-red');
    updateModalUI(false); // Update UI modal untuk menunjukkan status tidak terhubung
    whatsappConnected = false; // Update global connection status
});

socket.on('whatsapp_disconnected', (reason) => {
    updateWhatsAppStatus('Terputus: ' + reason, 'text-red');
    updateModalUI(false); // Update UI modal untuk menunjukkan status tidak terhubung
    whatsappConnected = false; // Update global connection status
});

socket.on('whatsapp_stopped', () => {
    updateWhatsAppStatus('Tidak terhubung', 'text-red');
    updateModalUI(false); // Update UI modal untuk menunjukkan status tidak terhubung
    whatsappConnected = false; // Update global connection status
});

// Tambahkan listener untuk pesan baru dari WhatsApp
socket.on('new_message', (message) => {
    console.log('Received new message from socket:', message);
    // Tambahkan pesan baru ke UI
    addMessageToChat(message);
    // Update chat list jika perlu
    updateChatListWithNewMessage(message);
});

// Tambahkan listener untuk pesan yang dimuat dari WhatsApp
socket.on('messages_loaded', (data) => {
    console.log('Messages loaded from WhatsApp:', data);
    if (data.success) {
        console.log('Displaying', data.messages.length, 'messages from WhatsApp');
        // Tampilkan pesan-pesan yang dimuat ke UI
        displayMessagesFromWhatsApp(data.messages);
        // Juga update chat list
        updateChatListFromMessages(data.messages);

        // Set flag bahwa pesan telah dimuat dari WhatsApp
        messagesLoadedFromWhatsApp = true;

        // Sembunyikan loading indicator setelah pesan berhasil dimuat
        hideLoadingIndicator();

        // Tidak perlu muat ulang dari database karena pesan dari WhatsApp sudah disimpan ke database
        // dan kita hanya ingin menampilkan pesan dari WhatsApp untuk keakuratan data
        console.log('Messages from WhatsApp successfully loaded, saved to database, and displayed in UI');
    } else {
        console.error('Error loading messages:', data.error);
        // Jika gagal load dari WhatsApp, coba load dari database sebagai fallback
        console.log('Loading messages from database as fallback...');
        loadAllMessagesFromDatabase();
    }
});

// Tambahkan listener untuk pesan yang dihapus
socket.on('message_deleted', (data) => {
    console.log('Message deleted event received:', data);
    // Update UI untuk menandai pesan sebagai dihapus
    updateMessageAsDeleted(data.messageId);
});

// Fungsi untuk update chat list dari pesan-pesan
function updateChatListFromMessages(messages) {
    console.log('Updating chat list from messages:', messages.length, 'messages');

    // Urutkan pesan berdasarkan timestamp terbaru
    messages.sort((a, b) => {
        // Handle both Unix timestamp (number) and ISO string (from database)
        const timeA = typeof a.timestamp === 'number' ? a.timestamp : new Date(a.timestamp).getTime() / 1000;
        const timeB = typeof b.timestamp === 'number' ? b.timestamp : new Date(b.timestamp).getTime() / 1000;
        return timeB - timeA;
    });

    // Buat daftar chat unik dengan logika yang konsisten dengan displayAllMessages
    const uniqueChats = new Map();
    messages.forEach(message => {
        // Tentukan nomor kontak terkait (dari from_number atau to_number)
        let contactNumber = message.from_number || message.from;
        let otherNumber = message.to_number || message.to;

        // Gunakan nomor yang bukan dari kita sebagai identifier chat
        let chatIdentifier;
        if (message.is_from_me || message.isFromMe || message.fromMe) {
            chatIdentifier = otherNumber;
        } else {
            chatIdentifier = contactNumber;
        }

        // Jika chatIdentifier tidak valid, coba gunakan fallback
        if (!chatIdentifier) {
            chatIdentifier = contactNumber || otherNumber;
        }

        if (!uniqueChats.has(chatIdentifier)) {
            uniqueChats.set(chatIdentifier, {
                message: message,
                contactName: message.contact_name || null
            });
        } else {
            // Update jika pesan ini lebih baru
            const currentMessage = uniqueChats.get(chatIdentifier).message;
            const currentTime = typeof currentMessage.timestamp === 'number' ? currentMessage.timestamp : new Date(currentMessage.timestamp).getTime() / 1000;
            const newTime = typeof message.timestamp === 'number' ? message.timestamp : new Date(message.timestamp).getTime() / 1000;

            if (newTime > currentTime) {
                uniqueChats.set(chatIdentifier, {
                    message: message,
                    contactName: message.contact_name || uniqueChats.get(chatIdentifier).contactName
                });
            }
        }
    });

    console.log('Unique chats found:', uniqueChats.size);

    // Tampilkan chat list
    const chatListContainer = document.querySelector('.chat-column');
    if (chatListContainer) {
        console.log('Found chat list container, checking for existing items...');
        // Tambahkan setiap chat ke list jika belum ada
        uniqueChats.forEach((chatData, chatId) => {
            const existingItem = document.querySelector(`[data-chat-number="${chatId}"]`);
            if (!existingItem) {
                console.log('Creating new chat list item for:', chatId);
                createNewChatListItem(chatData.message);
            } else {
                console.log('Chat list item already exists for:', chatId);
            }
        });
    } else {
        console.error('Chat list container not found!');
    }
}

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

// Fungsi untuk menambahkan pesan baru ke chat UI
function addMessageToChat(message) {
    const chatContainer = document.getElementById('chat-container');
    if (!chatContainer) {
        console.error('Chat container not found');
        return;
    }

    // Tentukan nomor kontak terkait (dari from_number atau to_number)
    let contactNumber = message.from_number || message.from;
    let otherNumber = message.to_number || message.to;

    // Gunakan nomor yang bukan dari kita sebagai identifier chat
    // Jika pesan dari kita, maka kontaknya adalah to_number
    // Jika pesan ke kita, maka kontaknya adalah from_number
    let messageChatIdentifier;
    if (message.is_from_me || message.isFromMe || message.fromMe) {
        messageChatIdentifier = otherNumber;
    } else {
        messageChatIdentifier = contactNumber;
    }

    // Format timestamp - data dari socket menggunakan Unix timestamp, dari database menggunakan ISO string
    let timestamp;
    if (typeof message.timestamp === 'number') {
        // Jika timestamp adalah number (dari socket), konversi dari Unix timestamp
        timestamp = new Date(message.timestamp * 1000);
    } else {
        // Jika timestamp adalah string (dari database), buat Date object langsung
        timestamp = new Date(message.timestamp);
    }

     const timeString = timestamp.toLocaleTimeString('en-US', {
                hour: '2-digit',
                minute: '2-digit',
                hour12: true, // Mengaktifkan format 12 jam (AM/PM)
                timeZone: 'Asia/Jakarta'
            });

    // Buat elemen pesan sesuai dengan struktur UI
    const messageElement = document.createElement('div');
    // Gunakan is_from_me field dari database untuk menentukan kelas
    const isFromMe = message.is_from_me === 1 || message.isFromMe === true || message.fromMe === true;
    messageElement.className = isFromMe ? 'message-sent' : 'message-received';

    // Tambahkan ID pesan untuk identifikasi saat penghapusan
    if (message.id) {
        messageElement.setAttribute('data-message-id', message.id);
    } else if (message.id_message) {
        messageElement.setAttribute('data-message-id', message.id_message);
    } else if (message._serialized) {
        messageElement.setAttribute('data-message-id', message._serialized);
    }

    // Tambahkan informasi kontak di header pesan untuk mengetahui dari siapa pesan ini
    const contactInfo = isFromMe ?
        `Ke: ${message.to_number || message.to || 'Unknown'}` :
        `Dari: ${message.from_number || message.from || 'Unknown'}`;

    // Tambahkan status centang ganda atau centang tunggal berdasarkan status pesan
    let statusIcon = '';
    if (isFromMe) {
        // Tampilkan status berdasarkan apakah pesan terkirim, diterima, atau dibaca
        if (message.is_read === 1 || message.isRead === true) {
            // Dua centang biru (dibaca)
            statusIcon = '<span class="message-status"><svg xmlns="http://www.w3.org/2000/svg" class="icon icon-filled text-primary" width="12" height="12" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round"><path stroke="none" d="M0 0h24v24H0z" fill="none"/><path d="M17 3a1 1 0 0 1 .117 1.993l-.117 .007h-12a1 1 0 0 1 -.117 -1.993l.117 -.007h12zm2 4a1 1 0 0 1 .117 1.993l-.117 .007h-14a1 1 0 0 1 -.117 -1.993l.117 -.007h14zm-7 4a1 1 0 0 1 .117 1.993l-.117 .007h-7a1 1 0 0 1 -.117 -1.993l.117 -.007h7zm7 4a1 1 0 0 1 .117 1.993l-.117 .007h-14a1 1 0 0 1 -.117 -1.993l.117 -.007h14zm-7 4a1 1 0 0 1 .117 1.993l-.117 .007h-7a1 1 0 0 1 -.117 -1.993l.117 -.007h7z" /></svg></span>';
        } else if (message.is_delivered === 1 || message.isDelivered === true) {
            // Dua centang abu-abu (terkirim)
            statusIcon = '<span class="message-status"><svg xmlns="http://www.w3.org/2000/svg" class="icon icon-filled" width="12" height="12" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round"><path stroke="none" d="M0 0h24v24H0z" fill="none"/><path d="M17 3a1 1 0 0 1 .117 1.993l-.117 .007h-12a1 1 0 0 1 -.117 -1.993l.117 -.007h12zm2 4a1 1 0 0 1 .117 1.993l-.117 .007h-14a1 1 0 0 1 -.117 -1.993l.117 -.007h14zm-7 4a1 1 0 0 1 .117 1.993l-.117 .007h-7a1 1 0 0 1 -.117 -1.993l.117 -.007h7zm7 4a1 1 0 0 1 .117 1.993l-.117 .007h-14a1 1 0 0 1 -.117 -1.993l.117 -.007h14zm-7 4a1 1 0 0 1 .117 1.993l-.117 .007h-7a1 1 0 0 1 -.117 -1.993l.117 -.007h7z" /></svg></span>';
        } else if (message.is_sent === 1 || message.isSent === true) {
            // Satu centang abu-abu (terkirim ke server)
            statusIcon = '<span class="message-status"><svg xmlns="http://www.w3.org/2000/svg" class="icon icon-filled" width="12" height="12" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round"><path stroke="none" d="M0 0h24v24H0z" fill="none"/><path d="M17 3a1 1 0 0 1 .117 1.993l-.117 .007h-12a1 1 0 0 1 -.117 -1.993l.117 -.007h12zm2 4a1 1 0 0 1 .117 1.993l-.117 .007h-14a1 1 0 0 1 -.117 -1.993l.117 -.007h14z" /></svg></span>';
        } else {
            // Centang kosong (belum terkirim)
            statusIcon = '<span class="message-status"><svg xmlns="http://www.w3.org/2000/svg" class="icon" width="12" height="12" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round"><path stroke="none" d="M0 0h24v24H0z" fill="none"/><path d="M17 3a1 1 0 0 1 .117 1.993l-.117 .007h-12a1 1 0 0 1 -.117 -1.993l.117 -.007h12zm2 4a1 1 0 0 1 .117 1.993l-.117 .007h-14a1 1 0 0 1 -.117 -1.993l.117 -.007h14z" /></svg></span>';
        }
    }

    // Tampilkan pesan berdasarkan type-nya
    let messageContent = '';
    if (message.type === 'image' || message.type === 'video' || message.type === 'document' || message.type === 'ptt' || message.type === 'sticker') {
        // Untuk pesan media, tampilkan informasi media
        const mediaTypeLabel = message.type === 'image' ? '📷 Gambar' :
                              message.type === 'video' ? '🎬 Video' :
                              message.type === 'document' ? '📄 Dokumen' :
                              message.type === 'ptt' ? '🎤 Pesan Suara' :
                              message.type === 'sticker' ? '💟 Stiker' : '📎 Media';
        messageContent = `
            <div class="message-media">
                <div class="media-info" style="font-size: 0.8rem; font-weight: bold; margin-bottom: 5px; color: #6c757d;">${contactInfo}</div>
                <div class="media-preview">
                    <svg xmlns="http://www.w3.org/2000/svg" class="icon" width="24" height="24" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round">
                        <path stroke="none" d="M0 0h24v24H0z" fill="none"/>
                        <path d="M15 8h.01" />
                        <path d="M12 20h-5a3 3 0 0 1 -3 -3v-10a3 3 0 0 1 3 -3h8a3 3 0 0 1 3 3v5" />
                        <path d="M4 15l4 -4c.928 -.893 2.392 -.893 3.32 0l3 3" />
                        <path d="M14 14l1 -1c.928 -.893 2.392 -.893 3.32 0l2 2" />
                        <path d="M3 17l3 3l3 -3" />
                    </svg>
                    <div class="media-type">${mediaTypeLabel}</div>
                </div>
                <div class="media-caption">${message.body || ''}</div>
            </div>
        `;
    } else {
        // Untuk pesan teks biasa
        messageContent = `
            <div class="message-contact-info" style="font-size: 0.8rem; font-weight: bold; margin-bottom: 5px; color: #6c757d;">${contactInfo}</div>
            <div class="message-text">${message.body}</div>
        `;
    }

    messageElement.innerHTML = `
        ${messageContent}
        <div class="message-footer d-flex align-items-center">
            <span class="message-time text-muted" style="font-size: 0.7rem;">${timeString}</span>
            ${statusIcon}
        </div>
    `;

    // Tambahkan ke container - selalu tambahkan pesan baru ke chat container untuk real-time update
    chatContainer.appendChild(messageElement);

    // Scroll ke bawah untuk menampilkan pesan terbaru
    chatContainer.scrollTop = chatContainer.scrollHeight;
}

// Fungsi untuk memperbarui chat list dengan pesan baru
function updateChatListWithNewMessage(message) {
    console.log('Updating chat list with new message:', message);

    // Tentukan nomor kontak terkait (dari from_number atau to_number)
    let contactNumber = message.from_number || message.from;
    let otherNumber = message.to_number || message.to;

    // Gunakan nomor yang bukan dari kita sebagai identifier chat
    let chatIdentifier;
    if (message.is_from_me || message.isFromMe || message.fromMe) {
        chatIdentifier = otherNumber;
    } else {
        chatIdentifier = contactNumber;
    }

    // Jika chatIdentifier tidak valid, coba gunakan fallback
    if (!chatIdentifier) {
        chatIdentifier = contactNumber || otherNumber;
    }

    console.log('Chat identifier:', chatIdentifier);

    const chatListItems = document.querySelectorAll('.chat-list-item');
    console.log('Found', chatListItems.length, 'existing chat list items');

    // Cari apakah chat sudah ada di list
    let existingChatItem = null;
    for (const item of chatListItems) {
        const itemNumber = item.getAttribute('data-chat-number');
        console.log('Checking item with number:', itemNumber);
        if (itemNumber === chatIdentifier) {
            existingChatItem = item;
            console.log('Found existing chat item for:', chatIdentifier);
            break;
        }
    }

    if (existingChatItem) {
        console.log('Updating existing chat item');
        // Update pesan terakhir di chat list - menggunakan selector yang benar sesuai dengan struktur di createNewChatListItem
        const lastMessageElement = existingChatItem.querySelector('.last-message.text-truncate');
        if (lastMessageElement) {
            lastMessageElement.textContent = message.body.substring(0, 50) + (message.body.length > 50 ? '...' : '');
            console.log('Updated last message text:', message.body.substring(0, 50) + (message.body.length > 50 ? '...' : ''));
        }

        // Update nama kontak/grup jika informasi tersedia
        const nameElement = existingChatItem.querySelector('strong');
        if (nameElement && (message.contactName || message.groupName)) {
            const displayName = message.groupName || message.contactName;
            nameElement.textContent = displayName;

            // Juga update avatar dengan nama yang baru
            const avatarElement = existingChatItem.querySelector('.avatar');
            if (avatarElement) {
                // Gunakan profile picture URL jika tersedia, jika tidak gunakan UI Avatars
                const profilePicUrl = message.profilePicUrl || `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=0D8ABC&color=fff&size=32`;
                avatarElement.style.backgroundImage = `url('${profilePicUrl}')`;
            }
        }

        // Update timestamp - handle both Unix timestamp (number) and ISO string with better accuracy
        const timestampElement = existingChatItem.querySelector('.text-muted');
        if (timestampElement) {
            let timestamp;
            if (typeof message.timestamp === 'number') {
                // Jika timestamp adalah number (dari socket), konversi dari Unix timestamp
                // Gunakan timezone lokal pengguna untuk akurasi waktu
                timestamp = new Date(message.timestamp * 1000);
            } else {
                // Jika timestamp adalah string (dari database), buat Date object langsung
                timestamp = new Date(message.timestamp);
            }         

            const timeString = timestamp.toLocaleTimeString('en-US', {
                hour: '2-digit',
                minute: '2-digit',
                hour12: true, // Mengaktifkan format 12 jam (AM/PM)
                timeZone: 'Asia/Jakarta'
            });

            timestampElement.textContent = timeString;
            console.log('Updated timestamp:', timeString, 'for message at:', timestamp.toISOString());
        }

        // Update unread count badge
        const unreadBadge = existingChatItem.querySelector('.unread-count');
        if (unreadBadge && !message.fromMe) { // Hanya tambah jika pesan dari orang lain
            let currentCount = parseInt(unreadBadge.textContent) || 0;
            unreadBadge.textContent = currentCount + 1;
            console.log('Updated unread count to:', currentCount + 1);
        }

        // Pindahkan ke atas (jadi aktif)
        const chatListContainer = document.querySelector('.chat-column');
        if (chatListContainer) {
            chatListContainer.insertBefore(existingChatItem, chatListContainer.firstChild);
            console.log('Moved chat item to top');
        }
    } else {
        console.log('Creating new chat list item for:', chatIdentifier);
        // Buat item chat baru di list
        createNewChatListItem(message);
    }
}

// Fungsi untuk membuat item chat baru di list
function createNewChatListItem(message) {
    console.log('Creating new chat list item for message:', message);

    const chatListContainer = document.querySelector('.chat-column');
    if (!chatListContainer) {
        console.error('Chat list container not found');
        return;
    }

    // Tentukan nomor kontak terkait (dari from_number atau to_number)
    let contactNumber = message.from_number || message.from;
    let otherNumber = message.to_number || message.to;

    // Gunakan nomor yang bukan dari kita sebagai identifier chat
    let chatIdentifier;
    if (message.is_from_me || message.isFromMe || message.fromMe) {
        chatIdentifier = otherNumber;
    } else {
        chatIdentifier = contactNumber;
    }

    // Jika chatIdentifier tidak valid, coba gunakan fallback
    if (!chatIdentifier) {
        chatIdentifier = contactNumber || otherNumber;
    }

    // Gunakan informasi nama kontak/grup jika tersedia, jika tidak gunakan nomor
    let displayName = message.contactName || message.groupName || chatIdentifier;

    // Format nomor WhatsApp (hapus kode negara dan tambahkan +)
    let formattedNumber = chatIdentifier;
    if (formattedNumber.startsWith('62')) {
        formattedNumber = '+' + formattedNumber;
    } else if (formattedNumber.startsWith('0')) {
        formattedNumber = '+62' + formattedNumber.substring(1);
    }

    // Jika ini grup, gunakan nama grup sebagai display name
    if (message.groupName) {
        displayName = message.groupName;
    }

    console.log('Formatted number:', formattedNumber);
    console.log('Display name:', displayName);

    // Gunakan profile picture URL jika tersedia, jika tidak gunakan UI Avatars
    const profilePicUrl = message.profilePicUrl || `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=0D8ABC&color=fff&size=32`;

    // Format timestamp - handle both Unix timestamp (number) and ISO string
    let timestamp;
    if (typeof message.timestamp === 'number') {
        // Jika timestamp adalah number (dari socket), konversi dari Unix timestamp
        timestamp = new Date(message.timestamp * 1000);
    } else {
        // Jika timestamp adalah string (dari database), buat Date object langsung
        timestamp = new Date(message.timestamp);
    }
    const timeString = timestamp.toLocaleTimeString('id-ID', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false  // Gunakan format 24 jam untuk konsistensi
    });

    console.log('Formatted timestamp:', timeString);

    // Buat elemen chat list item sesuai dengan struktur UI yang ada
    const chatItem = document.createElement('div');
    chatItem.className = 'chat-list-item';
    chatItem.setAttribute('data-chat-number', chatIdentifier);

    chatItem.innerHTML = `
        <div class="row align-items-center">
            <div class="col-auto position-relative">
                <span class="avatar avatar-sm" style="background-image: url('${profilePicUrl}')"></span>
                <span class="badge badge-outline text-green position-absolute top-0 start-100 translate-middle rounded-pill unread-count">0</span>
            </div>
            <div class="col">
                <div class="d-flex justify-content-between align-items-center">
                    <div class="d-flex flex-column">
                        <strong class="contact-name text-truncate" style="max-width: 200px;">${displayName}</strong>
                        <div class="last-message text-truncate">${message.body.substring(0, 50) + (message.body.length > 50 ? '...' : '')}</div>
                    </div>
                    <div class="text-end">
                        <small class="timestamp text-muted">${timeString}</small>
                    </div>
                </div>
            </div>
        </div>
    `;

    // Tambahkan event listener untuk klik
    chatItem.addEventListener('click', function() {
        console.log('Chat item clicked, sender:', chatIdentifier);
        // Hapus kelas active dari semua item
        document.querySelectorAll('.chat-list-item').forEach(item => {
            item.classList.remove('active');
        });

        // Tambahkan kelas active ke item ini
        this.classList.add('active');

        // Tampilkan detail chat di tengah
        showChatDetails(chatIdentifier, displayName);

        // Load messages untuk chat ini (clear dulu sebelum load data baru)
        loadMessagesForChat(chatIdentifier);
    });

    // Tambahkan ke awal dari container
    chatListContainer.insertBefore(chatItem, chatListContainer.firstChild);
    console.log('New chat item added to container');
}

// Fungsi untuk menampilkan detail chat
function showChatDetails(chatId, chatName) {
    const chatHeader = document.querySelector('.chat-header');
    if (chatHeader) {
        chatHeader.innerHTML = `
            <div class="row align-items-center">
                <div class="col-auto">
                    <span class="avatar avatar-sm me-2" style="background-image: url(https://ui-avatars.com/api/?name=${encodeURIComponent(chatName)}&background=0D8ABC&color=fff&size=32)"></span>
                </div>
                <div class="col">
                    <h3 class="card-title m-0">${chatName}</h3>
                    <div class="text-muted" style="font-size: 0.8rem;">Online</div>
                </div>
                <div class="col-auto">
                    <div class="btn-list gap-2">
                        <button class="btn btn-icon btn-sm btn-outline-secondary">
                            <svg xmlns="http://www.w3.org/2000/svg" class="icon" width="24" height="24" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round">
                                <path stroke="none" d="M0 0h24v24H0z" fill="none"></path>
                                <path d="M5 12h14"></path>
                                <path d="M12 5v14"></path>
                            </svg>
                        </button>
                        <button class="btn btn-icon btn-sm btn-outline-secondary">
                            <svg xmlns="http://www.w3.org/2000/svg" class="icon" width="24" height="24" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round">
                                <path stroke="none" d="M0 0h24v24H0z" fill="none"></path>
                                <path d="M10.325 4.317c.426 -1.756 2.924 -1.756 3.35 0a1.724 1.724 0 0 0 2.573 1.066c1.543 -.94 3.31 .826 2.37 2.37a1.724 1.724 0 0 0 1.065 2.572c1.756 .426 1.756 2.924 0 3.35a1.724 1.724 0 0 0 -1.066 2.573c.94 1.543 -.826 3.31 -2.37 2.37a1.724 1.724 0 0 0 -2.572 1.065c-.426 1.756 -2.924 1.756 -3.35 0a1.724 1.724 0 0 0 -2.573 -1.066c-1.543 .94 -3.31 -.826 -2.37 -2.37a1.724 1.724 0 0 0 -1.065 -2.572c-1.756 -.426 -1.756 -2.924 0 -3.35a1.724 1.724 0 0 0 1.066 -2.573c-.94 -1.543 .826 -3.31 2.37 -2.37c1 .608 2.296 .07 2.572 -1.065z"></path>
                                <path d="M9 12a3 3 0 1 0 6 0a3 3 0 0 0 -6 0"></path>
                            </svg>
                        </button>
                    </div>
                </div>
            </div>
        `;
    }
}

// Fungsi untuk memuat pesan-pesan untuk chat tertentu
function loadMessagesForChat(chatId) {
    console.log('Loading messages for chat:', chatId);

    // Set active chat ID
    activeChatId = chatId;

    // Clear dulu UI chat sebelum load data baru
    const chatContainer = document.getElementById('chat-container');
    if (chatContainer) {
        chatContainer.innerHTML = '<div class="text-center text-muted p-3"><div class="spinner-border spinner-border-sm me-2" role="status"></div> Memuat pesan...</div>';
    }

    // Load messages dari database untuk chat tertentu - ambil pesan dari dan ke nomor ini
    fetch(`/api/messages?chat=${encodeURIComponent(chatId)}&limit=50`)
        .then(response => {
            console.log('API response for chat messages:', response.status);
            return response.json();
        })
        .then(data => {
            console.log('Messages data for chat:', data);
            if (data.success) {
                console.log('Displaying', data.messages.length, 'messages in chat');

                // Urutkan pesan berdasarkan timestamp secara kronologis (lama ke baru)
                const sortedMessages = [...data.messages].sort((a, b) => {
                    const timeA = typeof a.timestamp === 'number' ? a.timestamp : new Date(a.timestamp).getTime() / 1000;
                    const timeB = typeof b.timestamp === 'number' ? b.timestamp : new Date(b.timestamp).getTime() / 1000;
                    return timeA - timeB; // Urutkan dari lama ke baru (kronologis)
                });

                displayMessagesInChat(sortedMessages);
            } else {
                console.error('Error loading messages:', data.error);
                // Tampilkan pesan kosong jika tidak ada pesan
                if (chatContainer) {
                    chatContainer.innerHTML = '<div class="text-center text-muted p-3">Tidak ada pesan dalam percakapan ini</div>';
                }
            }
        })
        .catch(error => {
            console.error('Error fetching messages:', error);
            // Tampilkan pesan error jika terjadi kesalahan
            if (chatContainer) {
                chatContainer.innerHTML = '<div class="text-center text-danger p-3">Gagal memuat pesan</div>';
            }
        });
}

// Fungsi untuk menampilkan pesan-pesan di chat container
function displayMessagesInChat(messages) {
    console.log('Displaying messages in chat container:', messages.length, 'messages');

    const chatContainer = document.getElementById('chat-container');
    if (!chatContainer) {
        console.error('Chat container not found');
        return;
    }

    // Kosongkan container
    chatContainer.innerHTML = '';

    if (!messages || messages.length === 0) {
        chatContainer.innerHTML = '<div class="text-center text-muted p-3">Tidak ada pesan dalam percakapan ini</div>';
        return;
    }

    // Urutkan pesan berdasarkan timestamp
    messages.sort((a, b) => {
        // Handle both Unix timestamp (number) and ISO string (from database)
        const timeA = typeof a.timestamp === 'number' ? a.timestamp : new Date(a.timestamp).getTime() / 1000;
        const timeB = typeof b.timestamp === 'number' ? b.timestamp : new Date(b.timestamp).getTime() / 1000;
        return timeA - timeB; // Urutkan dari terlama ke terbaru untuk ditampilkan
    });

    console.log('Sorted messages:', messages);

    // Tambahkan setiap pesan ke container
    messages.forEach(message => {
        console.log('Processing message:', message);
        // Konversi timestamp dari format database ke Date object
        let timestamp;
        if (typeof message.timestamp === 'number') {
            // Jika timestamp adalah number (dari socket), konversi dari Unix timestamp
            timestamp = new Date(message.timestamp * 1000);
        } else {
            // Jika timestamp adalah string (dari database), buat Date object langsung
            timestamp = new Date(message.timestamp);
        }

        const timeString = timestamp.toLocaleTimeString('en-US', {
            hour: '2-digit',
            minute: '2-digit',
            hour12: true // Mengaktifkan format 12 jam (AM/PM)
            //timeZone: 'Asia/Jakarta'
        });

        const messageElement = document.createElement('div');
        // Gunakan is_from_me field dari database untuk menentukan kelas
        const isFromMe = message.is_from_me === 1 || message.isFromMe === true || message.fromMe === true;
        messageElement.className = isFromMe ? 'message-sent' : 'message-received';

        // Tambahkan ID pesan untuk identifikasi saat penghapusan
        if (message.id) {
            messageElement.setAttribute('data-message-id', message.id);
        } else if (message.id_message) {
            messageElement.setAttribute('data-message-id', message.id_message);
        } else if (message._serialized) {
            messageElement.setAttribute('data-message-id', message._serialized);
        }

        // Tambahkan status centang ganda atau centang tunggal berdasarkan status pesan
        let statusIcon = '';
        if (isFromMe) {
            // Tampilkan status berdasarkan apakah pesan terkirim, diterima, atau dibaca
            if (message.is_read === 1 || message.isRead === true) {
                // Dua centang biru (dibaca)
                statusIcon = '<span class="message-status"><svg xmlns="http://www.w3.org/2000/svg" class="icon icon-filled text-primary" width="12" height="12" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round"><path stroke="none" d="M0 0h24v24H0z" fill="none"/><path d="M17 3a1 1 0 0 1 .117 1.993l-.117 .007h-12a1 1 0 0 1 -.117 -1.993l.117 -.007h12zm2 4a1 1 0 0 1 .117 1.993l-.117 .007h-14a1 1 0 0 1 -.117 -1.993l.117 -.007h14zm-7 4a1 1 0 0 1 .117 1.993l-.117 .007h-7a1 1 0 0 1 -.117 -1.993l.117 -.007h7zm7 4a1 1 0 0 1 .117 1.993l-.117 .007h-14a1 1 0 0 1 -.117 -1.993l.117 -.007h14zm-7 4a1 1 0 0 1 .117 1.993l-.117 .007h-7a1 1 0 0 1 -.117 -1.993l.117 -.007h7z" /></svg></span>';
            } else if (message.is_delivered === 1 || message.isDelivered === true) {
                // Dua centang abu-abu (terkirim)
                statusIcon = '<span class="message-status"><svg xmlns="http://www.w3.org/2000/svg" class="icon icon-filled" width="12" height="12" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round"><path stroke="none" d="M0 0h24v24H0z" fill="none"/><path d="M17 3a1 1 0 0 1 .117 1.993l-.117 .007h-12a1 1 0 0 1 -.117 -1.993l.117 -.007h12zm2 4a1 1 0 0 1 .117 1.993l-.117 .007h-14a1 1 0 0 1 -.117 -1.993l.117 -.007h14zm-7 4a1 1 0 0 1 .117 1.993l-.117 .007h-7a1 1 0 0 1 -.117 -1.993l.117 -.007h7zm7 4a1 1 0 0 1 .117 1.993l-.117 .007h-14a1 1 0 0 1 -.117 -1.993l.117 -.007h14zm-7 4a1 1 0 0 1 .117 1.993l-.117 .007h-7a1 1 0 0 1 -.117 -1.993l.117 -.007h7z" /></svg></span>';
            } else if (message.is_sent === 1 || message.isSent === true) {
                // Satu centang abu-abu (terkirim ke server)
                statusIcon = '<span class="message-status"><svg xmlns="http://www.w3.org/2000/svg" class="icon icon-filled" width="12" height="12" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round"><path stroke="none" d="M0 0h24v24H0z" fill="none"/><path d="M17 3a1 1 0 0 1 .117 1.993l-.117 .007h-12a1 1 0 0 1 -.117 -1.993l.117 -.007h12zm2 4a1 1 0 0 1 .117 1.993l-.117 .007h-14a1 1 0 0 1 -.117 -1.993l.117 -.007h14z" /></svg></span>';
            } else {
                // Centang kosong (belum terkirim)
                statusIcon = '<span class="message-status"><svg xmlns="http://www.w3.org/2000/svg" class="icon" width="12" height="12" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round"><path stroke="none" d="M0 0h24v24H0z" fill="none"/><path d="M17 3a1 1 0 0 1 .117 1.993l-.117 .007h-12a1 1 0 0 1 -.117 -1.993l.117 -.007h12zm2 4a1 1 0 0 1 .117 1.993l-.117 .007h-14a1 1 0 0 1 -.117 -1.993l.117 -.007h14z" /></svg></span>';
            }
        }

        // Tampilkan pesan berdasarkan type-nya
        let messageContent = '';
        if (message.type === 'image' || message.type === 'video' || message.type === 'document' || message.type === 'ptt' || message.type === 'sticker') {
            // Untuk pesan media, tampilkan informasi media
            const mediaTypeLabel = message.type === 'image' ? '📷 Gambar' :
                                  message.type === 'video' ? '🎬 Video' :
                                  message.type === 'document' ? '📄 Dokumen' :
                                  message.type === 'ptt' ? '🎤 Pesan Suara' :
                                  message.type === 'sticker' ? '💟 Stiker' : '📎 Media';
            messageContent = `
                <div class="message-media">
                    <div class="media-preview">
                        <svg xmlns="http://www.w3.org/2000/svg" class="icon" width="24" height="24" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round">
                            <path stroke="none" d="M0 0h24v24H0z" fill="none"/>
                            <path d="M15 8h.01" />
                            <path d="M12 20h-5a3 3 0 0 1 -3 -3v-10a3 3 0 0 1 3 -3h8a3 3 0 0 1 3 3v5" />
                            <path d="M4 15l4 -4c.928 -.893 2.392 -.893 3.32 0l3 3" />
                            <path d="M14 14l1 -1c.928 -.893 2.392 -.893 3.32 0l2 2" />
                            <path d="M3 17l3 3l3 -3" />
                        </svg>
                        <div class="media-type">${mediaTypeLabel}</div>
                    </div>
                    <div class="media-caption">${message.body || ''}</div>
                </div>
            `;
        } else {
            // Untuk pesan teks biasa
            messageContent = `<div class="message-text">${message.body}</div>`;
        }

        messageElement.innerHTML = `
            ${messageContent}
            <div class="message-footer d-flex align-items-center">
                <span class="message-time text-muted" style="font-size: 0.7rem;">${timeString}</span>
                ${statusIcon}
            </div>
        `;

        chatContainer.appendChild(messageElement);
        console.log('Added message element to container');
    });

    // Scroll ke bawah
    chatContainer.scrollTop = chatContainer.scrollHeight;
    console.log('Scrolled to bottom of chat container');
}

// Fungsi untuk menampilkan pesan-pesan dari WhatsApp
function displayMessagesFromWhatsApp(messages) {
    console.log('Displaying messages from WhatsApp. Total messages:', messages.length);

    if (!messages || messages.length === 0) {
        console.log('No messages to display');
        return;
    }

    // Urutkan pesan berdasarkan timestamp (lama ke baru untuk tampilan kronologis)
    messages.sort((a, b) => {
        // Handle both Unix timestamp (number) and ISO string (from database)
        const timeA = typeof a.timestamp === 'number' ? a.timestamp : new Date(a.timestamp).getTime() / 1000;
        const timeB = typeof b.timestamp === 'number' ? b.timestamp : new Date(b.timestamp).getTime() / 1000;
        return timeA - timeB;
    });

    // Update chat list dan tampilkan pesan
    const processedChats = new Set();

    messages.forEach(message => {
        // Update chat list jika belum diproses
        if (!processedChats.has(message.from)) {
            createNewChatListItem(message);
            processedChats.add(message.from);
        }
    });

    // Tampilkan semua pesan di single view (all messages in main chat area)
    displayAllMessagesInSingleView(messages);
    console.log('Messages from WhatsApp processed and displayed in single view');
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
    console.log('|checking if dom loaded when refresh page|');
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

    console.log('DOM loaded, initializing chat UI...');

    // Tampilkan loading indicator saat halaman pertama kali dimuat
    showLoadingIndicator();

    // Set timeout sebagai fallback jika messages_loaded event tidak diterima dalam waktu tertentu
    // Ini menangani kasus ketika WhatsApp terhubung tetapi tidak ada pesan yang dimuat dari WhatsApp
    // Loading dari WhatsApp bisa memakan waktu lama karena mengambil dari server WhatsApp
    setTimeout(() => {
        if (!messagesLoadedFromWhatsApp) {
            console.log('Messages not loaded from WhatsApp within timeout (15 seconds), loading from database as fallback...');
            loadAllMessagesFromDatabase();
        }
    }, 15000); // Increased timeout to 15 seconds to give more time for WhatsApp to load messages

    // Tambahkan event listener untuk tombol connect
    const connectBtn = document.getElementById('connectBtn');
    if (connectBtn) {
        connectBtn.addEventListener('click', function() {
            console.log('Connect button clicked');
            socket.emit('start_whatsapp_login');
        });
    }

    // Tambahkan event listener untuk tombol stop
    const disconnectBtn = document.getElementById('disconnectBtn');
    if (disconnectBtn) {
        disconnectBtn.addEventListener('click', function() {
            console.log('Disconnect button clicked');
            socket.emit('stop_whatsapp');
        });
    }

    // Tambahkan event listener untuk whatsapp-status - saat diklik, cek session dan mulai proses jika diperlukan
    const whatsappStatus = document.getElementById('whatsapp-status');
    if (whatsappStatus) {
        whatsappStatus.addEventListener('click', function(e) {
            console.log('WhatsApp status clicked');
            // Jangan cegah default behavior, biarkan modal terbuka
            // Kita tetap ingin menampilkan modal untuk pengalaman pengguna yang baik

            // Kirim event ke server untuk cek session dan mulai proses jika diperlukan
            socket.emit('check_session_and_start');
        });
    }

    // Kirim event untuk cek status koneksi saat halaman dimuat
    // Ini akan memastikan bahwa status koneksi ditampilkan dengan benar saat halaman di-refresh
    socket.emit('check_session_and_start');

    // Pastikan tombol "Putuskan" disembunyikan secara default
    if (disconnectBtn) {
        disconnectBtn.style.display = 'none';
    }
});

// Fungsi untuk memuat semua pesan dari database
function loadAllMessagesFromDatabase() {
    console.log('Fetching messages from database API...');

    // Tampilkan loading indicator di chat list
    showLoadingIndicator();

    // Increase the limit to fetch more messages (or remove limit to get all)
    fetch('/api/messages?limit=1000')
        .then(response => {
            console.log('API response received:', response.status);
            return response.json();
        })
        .then(data => {
            console.log('Messages data received:', data);
            if (data.success) {
                console.log('Displaying', data.messages.length, 'messages in UI');
                // Tampilkan pesan-pesan di UI
                displayAllMessages(data.messages);
            } else {
                console.error('Error loading messages from database:', data.error);
                // Tampilkan pesan error
                showErrorMessage('Gagal memuat pesan: ' + (data.error || 'Unknown error'));
            }
        })
        .catch(error => {
            console.error('Error fetching messages from database:', error);
            // Tampilkan pesan error
            showErrorMessage('Gagal memuat pesan: ' + error.message);
        })
        .finally(() => {
            // Sembunyikan loading indicator setelah selesai
            hideLoadingIndicator();
        });
}

// Fungsi untuk menampilkan loading indicator
function showLoadingIndicator() {
    const chatListContainer = document.querySelector('.chat-column');
    if (chatListContainer) {
        chatListContainer.innerHTML = `
            <div class="text-center p-4">
                <div class="spinner-border text-primary mb-3" role="status">
                    <span class="visually-hidden">Memuat...</span>
                </div>
                <p class="text-muted mb-0">Memuat pesan...</p>
            </div>
        `;
    }
}

// Fungsi untuk menyembunyikan loading indicator
function hideLoadingIndicator() {
    // Loading indicator akan diganti saat data dimuat, jadi tidak perlu disembunyikan secara eksplisit
    // Kecuali jika kita ingin efek transisi
}

// Fungsi untuk menampilkan pesan error
function showErrorMessage(message) {
    const chatListContainer = document.querySelector('.chat-column');
    if (chatListContainer) {
        chatListContainer.innerHTML = `
            <div class="text-center p-4">
                <div class="mb-3">
                    <svg xmlns="http://www.w3.org/2000/svg" class="icon icon-lg text-danger" width="48" height="48" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round">
                        <path stroke="none" d="M0 0h24v24H0z" fill="none"/>
                        <path d="M12 9v2m0 4v.01" />
                        <path d="M5 19h14a2 2 0 0 0 1.84 -2.75l-7.1 -12.25a2 2 0 0 0 -3.5 0l-7.1 12.25a2 2 0 0 0 1.75 2.75" />
                    </svg>
                </div>
                <p class="text-danger mb-0">${message}</p>
                <button class="btn btn-outline-primary btn-sm mt-2" onclick="loadAllMessagesFromDatabase()">
                    Coba Lagi
                </button>
            </div>
        `;
    }
}

// Fungsi untuk menampilkan semua pesan di UI
function displayAllMessages(messages) {
    console.log('Displaying all messages in UI. Total messages:', messages.length);

    if (!messages || messages.length === 0) {
        console.log('No messages to display');
        return;
    }

    // Urutkan pesan berdasarkan timestamp terbaru
    messages.sort((a, b) => {
        // Handle both Unix timestamp (number) and ISO string (from database)
        const timeA = typeof a.timestamp === 'number' ? a.timestamp : new Date(a.timestamp).getTime() / 1000;
        const timeB = typeof b.timestamp === 'number' ? b.timestamp : new Date(b.timestamp).getTime() / 1000;
        return timeB - timeA;
    });

    // Kelompokkan pesan berdasarkan nomor HP unik (baik dari from_number maupun to_number)
    const groupedChats = new Map();
    messages.forEach(message => {
        // Tentukan nomor kontak terkait (dari from_number atau to_number)
        let contactNumber = message.from_number || message.from;
        let otherNumber = message.to_number || message.to;

        // Gunakan nomor yang bukan dari kita sebagai identifier chat
        // Jika pesan dari kita, maka kontaknya adalah to_number
        // Jika pesan ke kita, maka kontaknya adalah from_number
        let chatIdentifier;
        if (message.is_from_me || message.isFromMe || message.fromMe) {
            chatIdentifier = otherNumber;
        } else {
            chatIdentifier = contactNumber;
        }

        // Jika chatIdentifier tidak valid, coba gunakan fallback
        if (!chatIdentifier) {
            chatIdentifier = contactNumber || otherNumber;
        }

        if (!groupedChats.has(chatIdentifier)) {
            groupedChats.set(chatIdentifier, {
                messages: [],
                lastMessage: null,
                contactName: null
            });
        }

        // Tambahkan pesan ke grup
        groupedChats.get(chatIdentifier).messages.push(message);

        // Update last message jika pesan ini lebih baru
        const currentLast = groupedChats.get(chatIdentifier).lastMessage;
        if (!currentLast ||
            (typeof message.timestamp === 'number' ? message.timestamp : new Date(message.timestamp).getTime() / 1000) >
            (typeof currentLast.timestamp === 'number' ? currentLast.timestamp : new Date(currentLast.timestamp).getTime() / 1000)) {
            groupedChats.get(chatIdentifier).lastMessage = message;
        }

        // Update contact name jika tersedia
        if (message.contact_name && !groupedChats.get(chatIdentifier).contactName) {
            groupedChats.get(chatIdentifier).contactName = message.contact_name;
        }
    });

    console.log('Grouped chats found:', groupedChats.size);

    // Konversi map ke array dan urutkan berdasarkan timestamp pesan terakhir (terbaru dulu)
    const sortedChats = Array.from(groupedChats.entries()).sort((a, b) => {
        const lastMessageA = a[1].lastMessage;
        const lastMessageB = b[1].lastMessage;

        // Ambil timestamp dari masing-masing pesan terakhir
        const timeA = lastMessageA ? (typeof lastMessageA.timestamp === 'number' ? lastMessageA.timestamp : new Date(lastMessageA.timestamp).getTime() / 1000) : 0;
        const timeB = lastMessageB ? (typeof lastMessageB.timestamp === 'number' ? lastMessageB.timestamp : new Date(lastMessageB.timestamp).getTime() / 1000) : 0;

        // Urutkan dari terbaru ke terlama (descending)
        return timeB - timeA;
    });

    console.log('Sorted chats by latest message timestamp:', sortedChats);

    // Tampilkan chat list
    const chatListContainer = document.querySelector('.chat-column');
    if (chatListContainer) {
        console.log('Found chat list container, clearing and adding messages...');
        // Kosongkan container
        chatListContainer.innerHTML = '';

        // Tambahkan setiap chat ke list
        sortedChats.forEach(([chatIdentifier, chatData]) => {
            console.log('Adding chat to list:', chatIdentifier);

            const lastMessage = chatData.lastMessage;
            const contactName = chatData.contactName;

            // Gunakan contact_name jika tersedia, jika tidak gunakan nomor
            let displayName = contactName || chatIdentifier;

            // Format nomor WhatsApp jika displayName adalah nomor
            let formattedNumber = displayName;
            if (!contactName && typeof displayName === 'string') {
                if (formattedNumber.startsWith('62')) {
                    formattedNumber = '+' + formattedNumber;
                } else if (formattedNumber.startsWith('0')) {
                    formattedNumber = '+62' + formattedNumber.substring(1);
                }
                displayName = formattedNumber;
            }

            // Format timestamp
            let timestamp;
            if (typeof lastMessage.timestamp === 'number') {
                // Jika timestamp adalah number (dari socket), konversi dari Unix timestamp
                timestamp = new Date(lastMessage.timestamp * 1000);
            } else {
                // Jika timestamp adalah string (dari database), buat Date object langsung
                timestamp = new Date(lastMessage.timestamp);
            }
            const timeString = timestamp.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

            // Gunakan profile picture URL jika tersedia, jika tidak gunakan UI Avatars
            const profilePicUrl = lastMessage.profilePicUrl || `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=0D8ABC&color=fff&size=32`;

            // Buat elemen chat list item sesuai dengan struktur UI yang ada
            const chatItem = document.createElement('div');
            chatItem.className = 'chat-list-item';
            chatItem.setAttribute('data-chat-number', chatIdentifier);

            chatItem.innerHTML = `
                <div class="row align-items-center">
                    <div class="col-auto position-relative">
                        <span class="avatar avatar-sm" style="background-image: url('${profilePicUrl}')"></span>
                        <span class="badge badge-outline text-green position-absolute top-0 start-100 translate-middle rounded-pill unread-count">0</span>
                    </div>
                    <div class="col">
                        <div class="d-flex justify-content-between align-items-center">
                            <div class="d-flex flex-column">
                                <strong class="contact-name text-truncate" style="max-width: 200px;">${displayName}</strong>
                                <div class="last-message text-truncate">${lastMessage.body.substring(0, 50) + (lastMessage.body.length > 50 ? '...' : '')}</div>
                            </div>
                            <div class="text-end">
                                <small class="timestamp text-muted">${timeString}</small>
                            </div>
                        </div>
                    </div>
                </div>
            `;

            // Tambahkan event listener untuk klik
            chatItem.addEventListener('click', function() {
                console.log('Chat item clicked:', chatIdentifier);
                // Hapus kelas active dari semua item
                document.querySelectorAll('.chat-list-item').forEach(item => {
                    item.classList.remove('active');
                });

                // Tambahkan kelas active ke item ini
                this.classList.add('active');

                // Tampilkan detail chat di tengah
                showChatDetails(chatIdentifier, displayName);

                // Load messages untuk chat ini (ambil pesan dari dan ke nomor ini)
                loadMessagesForChat(chatIdentifier);
            });

            // Tambahkan ke container
            chatListContainer.appendChild(chatItem);
        });

        console.log('All chat items added to container');
    } else {
        console.error('Chat list container not found!');
    }

    // Juga tampilkan semua pesan di chat container utama (untuk menampilkan semua pesan sekaligus)
    displayAllMessagesInSingleView(messages);
}

// Fungsi untuk menampilkan semua pesan dalam satu tampilan (tanpa grouping)
function displayAllMessagesInSingleView(messages) {
    console.log('Displaying all messages in single view. Total messages:', messages.length);

    if (!messages || messages.length === 0) {
        console.log('No messages to display');
        return;
    }

    // Urutkan pesan berdasarkan timestamp (lama ke baru untuk tampilan kronologis)
    messages.sort((a, b) => {
        // Handle both Unix timestamp (number) and ISO string (from database)
        const timeA = typeof a.timestamp === 'number' ? a.timestamp : new Date(a.timestamp).getTime() / 1000;
        const timeB = typeof b.timestamp === 'number' ? b.timestamp : new Date(b.timestamp).getTime() / 1000;
        return timeA - timeB;
    });

    console.log('Sorted messages for single view:', messages);

    // Tampilkan semua pesan di chat container utama
    const chatContainer = document.getElementById('chat-container');
    if (!chatContainer) {
        console.error('Chat container not found');
        return;
    }

    // Kosongkan container
    chatContainer.innerHTML = '';

    // Tambahkan setiap pesan ke container
    messages.forEach(message => {
        console.log('Processing message for single view:', message);
        // Konversi timestamp dari format database ke Date object
        let timestamp;
        if (typeof message.timestamp === 'number') {
            // Jika timestamp adalah number (dari socket), konversi dari Unix timestamp
            timestamp = new Date(message.timestamp * 1000);
        } else {
            // Jika timestamp adalah string (dari database), buat Date object langsung
            timestamp = new Date(message.timestamp);
        }
            const timeString = timestamp.toLocaleTimeString('en-US', {
            hour: '2-digit',
            minute: '2-digit',
            hour12: true // Mengaktifkan format 12 jam (AM/PM)
            //timeZone: 'Asia/Jakarta'
        });

        const messageElement = document.createElement('div');
        // Gunakan is_from_me field dari database untuk menentukan kelas
        const isFromMe = message.is_from_me === 1 || message.isFromMe === true || message.fromMe === true;
        messageElement.className = isFromMe ? 'message-sent' : 'message-received';

        // Tambahkan ID pesan untuk identifikasi saat penghapusan
        if (message.id) {
            messageElement.setAttribute('data-message-id', message.id);
        } else if (message.id_message) {
            messageElement.setAttribute('data-message-id', message.id_message);
        } else if (message._serialized) {
            messageElement.setAttribute('data-message-id', message._serialized);
        }

        // Tambahkan informasi kontak di header pesan untuk mengetahui dari siapa pesan ini
        const contactInfo = isFromMe ?
            `Ke: ${message.to_number || message.to || 'Unknown'}` :
            `Dari: ${message.from_number || message.from || 'Unknown'}`;

        // Tambahkan status centang ganda atau centang tunggal berdasarkan status pesan
        let statusIcon = '';
        if (isFromMe) {
            // Tampilkan status berdasarkan apakah pesan terkirim, diterima, atau dibaca
            if (message.is_read === 1 || message.isRead === true) {
                // Dua centang biru (dibaca)
                statusIcon = '<span class="message-status"><svg xmlns="http://www.w3.org/2000/svg" class="icon icon-filled text-primary" width="12" height="12" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round"><path stroke="none" d="M0 0h24v24H0z" fill="none"/><path d="M17 3a1 1 0 0 1 .117 1.993l-.117 .007h-12a1 1 0 0 1 -.117 -1.993l.117 -.007h12zm2 4a1 1 0 0 1 .117 1.993l-.117 .007h-14a1 1 0 0 1 -.117 -1.993l.117 -.007h14zm-7 4a1 1 0 0 1 .117 1.993l-.117 .007h-7a1 1 0 0 1 -.117 -1.993l.117 -.007h7zm7 4a1 1 0 0 1 .117 1.993l-.117 .007h-14a1 1 0 0 1 -.117 -1.993l.117 -.007h14zm-7 4a1 1 0 0 1 .117 1.993l-.117 .007h-7a1 1 0 0 1 -.117 -1.993l.117 -.007h7z" /></svg></span>';
            } else if (message.is_delivered === 1 || message.isDelivered === true) {
                // Dua centang abu-abu (terkirim)
                statusIcon = '<span class="message-status"><svg xmlns="http://www.w3.org/2000/svg" class="icon icon-filled" width="12" height="12" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round"><path stroke="none" d="M0 0h24v24H0z" fill="none"/><path d="M17 3a1 1 0 0 1 .117 1.993l-.117 .007h-12a1 1 0 0 1 -.117 -1.993l.117 -.007h12zm2 4a1 1 0 0 1 .117 1.993l-.117 .007h-14a1 1 0 0 1 -.117 -1.993l.117 -.007h14zm-7 4a1 1 0 0 1 .117 1.993l-.117 .007h-7a1 1 0 0 1 -.117 -1.993l.117 -.007h7zm7 4a1 1 0 0 1 .117 1.993l-.117 .007h-14a1 1 0 0 1 -.117 -1.993l.117 -.007h14zm-7 4a1 1 0 0 1 .117 1.993l-.117 .007h-7a1 1 0 0 1 -.117 -1.993l.117 -.007h7z" /></svg></span>';
            } else if (message.is_sent === 1 || message.isSent === true) {
                // Satu centang abu-abu (terkirim ke server)
                statusIcon = '<span class="message-status"><svg xmlns="http://www.w3.org/2000/svg" class="icon icon-filled" width="12" height="12" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round"><path stroke="none" d="M0 0h24v24H0z" fill="none"/><path d="M17 3a1 1 0 0 1 .117 1.993l-.117 .007h-12a1 1 0 0 1 -.117 -1.993l.117 -.007h12zm2 4a1 1 0 0 1 .117 1.993l-.117 .007h-14a1 1 0 0 1 -.117 -1.993l.117 -.007h14z" /></svg></span>';
            } else {
                // Centang kosong (belum terkirim)
                statusIcon = '<span class="message-status"><svg xmlns="http://www.w3.org/2000/svg" class="icon" width="12" height="12" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round"><path stroke="none" d="M0 0h24v24H0z" fill="none"/><path d="M17 3a1 1 0 0 1 .117 1.993l-.117 .007h-12a1 1 0 0 1 -.117 -1.993l.117 -.007h12zm2 4a1 1 0 0 1 .117 1.993l-.117 .007h-14a1 1 0 0 1 -.117 -1.993l.117 -.007h14z" /></svg></span>';
            }
        }

        // Tampilkan pesan berdasarkan type-nya
        let messageContent = '';
        if (message.type === 'image' || message.type === 'video' || message.type === 'document' || message.type === 'ptt' || message.type === 'sticker') {
            // Untuk pesan media, tampilkan informasi media
            const mediaTypeLabel = message.type === 'image' ? '📷 Gambar' :
                                  message.type === 'video' ? '🎬 Video' :
                                  message.type === 'document' ? '📄 Dokumen' :
                                  message.type === 'ptt' ? '🎤 Pesan Suara' :
                                  message.type === 'sticker' ? '💟 Stiker' : '📎 Media';
            messageContent = `
                <div class="message-media">
                    <div class="media-info" style="font-size: 0.8rem; font-weight: bold; margin-bottom: 5px; color: #6c757d;">${contactInfo}</div>
                    <div class="media-preview">
                        <svg xmlns="http://www.w3.org/2000/svg" class="icon" width="24" height="24" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round">
                            <path stroke="none" d="M0 0h24v24H0z" fill="none"/>
                            <path d="M15 8h.01" />
                            <path d="M12 20h-5a3 3 0 0 1 -3 -3v-10a3 3 0 0 1 3 -3h8a3 3 0 0 1 3 3v5" />
                            <path d="M4 15l4 -4c.928 -.893 2.392 -.893 3.32 0l3 3" />
                            <path d="M14 14l1 -1c.928 -.893 2.392 -.893 3.32 0l2 2" />
                            <path d="M3 17l3 3l3 -3" />
                        </svg>
                        <div class="media-type">${mediaTypeLabel}</div>
                    </div>
                    <div class="media-caption">${message.body || ''}</div>
                </div>
            `;
        } else {
            // Untuk pesan teks biasa
            messageContent = `
                <div class="message-contact-info" style="font-size: 0.8rem; font-weight: bold; margin-bottom: 5px; color: #6c757d;">${contactInfo}</div>
                <div class="message-text">${message.body}</div>
            `;
        }

        messageElement.innerHTML = `
            ${messageContent}
            <div class="message-footer d-flex align-items-center">
                <span class="message-time text-muted" style="font-size: 0.7rem;">${timeString}</span>
                ${statusIcon}
            </div>
        `;

        chatContainer.appendChild(messageElement);
        console.log('Added message element to single view container');
    });

    // Scroll ke bawah
    chatContainer.scrollTop = chatContainer.scrollHeight;
    console.log('Scrolled to bottom of chat container in single view');
}

// Fungsi untuk memperbarui pesan di UI sebagai pesan yang dihapus
function updateMessageAsDeleted(messageId) {
    console.log('Updating message as deleted in UI:', messageId);

    // Cari elemen pesan di chat container utama
    const chatContainer = document.getElementById('chat-container');
    if (chatContainer) {
        // Cari elemen pesan berdasarkan ID (kita perlu menyimpan ID pesan di elemen DOM)
        // Karena saat ini ID pesan tidak disimpan di elemen DOM, kita perlu mencari dengan pendekatan lain
        // Kita akan mencari elemen pesan dan menandainya sebagai dihapus

        const messageElements = chatContainer.querySelectorAll('[data-message-id]');
        messageElements.forEach(element => {
            if (element.getAttribute('data-message-id') === messageId) {
                // Tandai pesan sebagai dihapus
                element.classList.add('message-deleted');
                element.classList.add('text-muted');

                // Update konten pesan
                const messageTextElement = element.querySelector('.message-text');
                if (messageTextElement) {
                    messageTextElement.innerHTML = '<em>[pesan dihapus]</em>';
                } else {
                    // Jika tidak ada elemen message-text, cari elemen lain yang mungkin berisi teks
                    const mediaCaptionElement = element.querySelector('.media-caption');
                    if (mediaCaptionElement) {
                        mediaCaptionElement.innerHTML = '<em>[pesan dihapus]</em>';
                    } else {
                        // Jika tidak ada elemen teks yang ditemukan, tambahkan elemen baru
                        element.innerHTML = '<em>[pesan dihapus]</em>';
                    }
                }

                // Hapus status centang jika ada
                const statusElement = element.querySelector('.message-status');
                if (statusElement) {
                    statusElement.remove();
                }

                console.log('Message marked as deleted in UI:', messageId);
            }
        });
    }

    // Juga perbarui chat list jika pesan yang dihapus adalah pesan terakhir
    // Kita perlu memeriksa apakah pesan yang dihapus adalah pesan terakhir dalam suatu chat
    // Untuk sementara, kita bisa refresh chat list jika diperlukan
}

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