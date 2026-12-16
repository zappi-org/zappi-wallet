export default {
  // Common
  common: {
    cancel: 'Batal',
    confirm: 'Konfirmasi',
    close: 'Tutup',
    back: 'Kembali',
    save: 'Simpan',
    edit: 'Ubah',
    delete: 'Hapus',
    add: 'Tambah',
    copy: 'Salin',
    copied: 'Disalin',
    loading: 'Memuat...',
    retry: 'Coba Lagi',
    send: 'Kirim',
    receive: 'Terima',
    balance: 'Saldo',
    amount: 'Jumlah',
    offlineRequired: 'Diperlukan koneksi internet',
    paste: 'Tempel',
    change: 'Ubah',
    search: 'Cari',
    reset: 'Atur ulang',
  },

  // Lock Screen
  lock: {
    enterPin: 'Masukkan PIN untuk membuka',
    wrongPin: 'PIN salah. ({{remaining}} percobaan tersisa)',
    lockedOut: '{{attempts}} percobaan gagal. Coba lagi dalam {{minutes}} menit.',
    tryAgainIn: 'Coba lagi dalam {{time}}',
    faceIdUnlock: 'Buka dengan Face ID',
    errorOccurred: 'Terjadi kesalahan.',
    biometricFailed: 'Autentikasi biometrik gagal. Silakan masukkan PIN.',
  },

  // Onboarding
  onboarding: {
    // Welcome
    appName: 'Zappi',
    tagline: 'Pembayaran Bitcoin mudah dan cepat',
    createWallet: 'Buat Dompet Baru',
    securePrivateFast: 'Aman • Privat • Cepat',
    invitePlaceholder: 'Kode undangan',
    inviteInvalidCount: 'Kode undangan tidak valid ({{current}}/{{max}})',
    inviteLocked: 'Terlalu banyak percobaan. Coba lagi dalam 5 menit.',

    // Mnemonic
    secretRecoveryKey: 'Kunci Pemulihan Rahasia',
    mnemonicWarning: 'Ini satu-satunya cara untuk memulihkan dompet Anda.\nCatat kata-kata secara berurutan dan simpan di tempat yang aman.',
    copyToClipboard: 'Salin',
    regenerateMnemonic: 'Buat kunci baru',
    mnemonicSavedConfirm: 'Sudah saya catat secara berurutan di tempat yang aman',
    recordComplete: 'Lanjut',
    invalidMnemonic: 'Kunci pemulihan tidak valid. Periksa kata-kata Anda dan coba lagi.',
    backupConfirmRequired: 'Harap konfirmasi bahwa Anda telah mencatat kunci pemulihan.',

    // PIN
    enterNewPin: 'Atur PIN 6 digit',
    reenterPin: 'Masukkan ulang PIN',
    pinMismatch: 'PIN tidak cocok',
    pinDigitsEntered: '{{count}} dari {{total}} digit PIN telah dimasukkan',

    // Processing
    creatingWallet: 'Membuat Dompet',
    creatingWalletDesc: 'Membuat dompet baru Anda...',
    pleaseWait: 'Mohon tunggu',

    // Complete
    walletSetupFailed: 'Pengaturan dompet gagal. Silakan coba lagi.',
  },

  // Home Screen
  home: {
    showBalance: 'Tampilkan saldo',
    hideBalance: 'Sembunyikan saldo',
    addFirstMint: 'Tambahkan mint pertama Anda',
    recentTransactions: 'Riwayat',
    noTransactions: 'Belum ada transaksi',
    seeAll: 'Riwayat',
  },

  // Action Buttons
  actions: {
    analytics: 'Analitik',
  },

  support: {
    title: 'Riwayat bantuan',
    heroTitle: 'Ada yang bisa kami bantu?',
    unavailableTitle: 'Bantuan belum dikonfigurasi',
    unavailableDescription: 'Dukungan pelanggan tidak tersedia di versi ini. Silakan hubungi tim Zappi melalui kanal resmi.',
    connectionFailed: 'Tidak dapat terhubung ke bantuan',
    tryAgainLater: 'Silakan coba lagi nanti.',
    composePageTitle: 'Hubungi kami',
    requestTitleLabel: 'Judul',
    requestBodyLabel: 'Pesan',
    categoryLabel: 'Jenis',
    categories: {
      transfer: 'Kirim / terima',
      ecash: 'Ecash',
      fee: 'Biaya',
      security: 'Keamanan / cadangan',
      other: 'Lainnya',
      general: 'Umum',
      technical: 'Teknis',
      billing: 'Tagihan',
      idea_ux: 'UI / UX',
      idea_feature: 'Fitur baru',
      idea_perf: 'Performa / stabilitas',
      idea_other: 'Lainnya',
    },
    createTicket: 'Kirim',
    submittingTicket: 'Mengirim permintaan...',
    createFailed: 'Gagal mengirim permintaan',
    sendFailed: 'Gagal mengirim pesan',
    unreadBadge: 'NEW',
    noTickets: 'Belum ada riwayat permintaan.',
    replyPlaceholder: 'Tulis pesan lanjutan',
    sendMessage: 'Kirim pesan',
    teamName: 'Tim Zappi',
    attachFile: 'Lampirkan file',
    removeAttachment: 'Hapus lampiran',
    attachmentLimit: 'Kamu bisa melampirkan hingga {{count}} file.',
    attachmentTooLarge: 'Ukuran file harus {{size}} atau lebih kecil.',
    attachmentMetadataOnly: 'Memuat info file',
    downloadAttachment: 'Unduh',
    replyToast: 'Ada balasan baru di "{{title}}".',
    leaveTicket: 'Keluar',
    deleteTicket: 'Hapus riwayat permintaan',
    deleteTitle: 'Keluar dari permintaan ini?',
    deleted: 'Keluar dari permintaan.',
    deleteFailed: 'Gagal keluar dari permintaan',
    searchPlaceholder: 'Cari dengan kata kunci',
    csStatus: {
      received: 'Diterima',
      progress: 'Diproses',
      answered: 'Dijawab',
    },
    userBubbleLabel: 'Permintaan saya',
    helpHomeSubtitle: 'Tanyakan apa saja, kapan saja.',
    faqTitle: 'Pertanyaan Umum',
    faqSeeAll: 'Lihat semua',
    faq: {
      q1: 'Apa itu mint?',
      a1: 'Mint adalah seperti bank di internet. Mint mengoperasikan infrastruktur pembayaran Bitcoin seperti Lightning, menangani pembayaran, penerbitan, dan penukaran ecash. Berbeda dengan model kustodi tradisional, mint Cashu membuat pelacakan transaksi pengguna menjadi sangat sulit.',
      q2: 'Pembayaran Lightning gagal',
      a2: 'Pembayaran Lightning dapat gagal karena berbagai alasan. Jalur routing ke penerima mungkin tidak ditemukan, atau gagal jika ada terlalu banyak hop perantara. Jika pembayaran Lightning terus gagal, sebaiknya minta mint untuk memeriksa pengaturannya.',
      q3: 'Token ecash tidak terdaftar',
      a3: 'Token mungkin gagal didaftarkan jika sudah digunakan atau jika terjadi kesalahan saat pembuatan. Dalam hal ini, pembuat ecash dapat memulihkannya secara manual menggunakan fitur verifikasi saldo dan membuat token baru. Pendaftaran juga dapat gagal jika jumlah ecash lebih kecil dari biaya penerimaan.',
      q4: 'Bagaimana biaya dihitung?',
      a4: 'Biaya routing adalah tol yang dibayar saat pembayaran Lightning melintasi beberapa node. Besarnya bervariasi tergantung jalur ke tujuan dan tidak dapat ditetapkan oleh mint.\n\nBiaya swap adalah biaya layanan yang ditetapkan mint untuk operasi infrastruktur yang stabil. Sedikit meningkat seiring bertambahnya jumlah proof, namun karena biasanya terbagi menjadi 4–5 proof, biaya efektif umumnya di bawah 0,03%.\n\nPerhatikan bahwa biaya didasarkan pada jumlah proof, bukan jumlah yang dikirim, sehingga pembayaran kecil mungkin terasa relatif lebih mahal. Untuk detail lebih lanjut, lihat NUT-04.',
      q5: 'Apakah saldo hilang jika saya menghapus aplikasi atau kehilangan ponsel?',
      a5: 'Ya, itulah mengapa mencadangkan seed phrase sangat penting. Berbeda dengan bank yang menyimpan saldo di server pusat, di dompet Cashu token di perangkat Anda adalah saldo Anda. Jika Anda menghapus aplikasi atau kehilangan perangkat, token di dalamnya juga hilang. Sebagian besar dompet Cashu menyediakan seed phrase untuk memulihkan token secara deterministik. Selalu simpan seed phrase di tempat yang aman.',
      q6: 'Apa bedanya dengan kustodi tradisional?',
      a6: 'Layanan kustodi Lightning tradisional biasanya mengelola dana dengan model "saldo" — saldo Anda dicatat di server, sehingga operator dapat dengan mudah melacak riwayat transaksi dan privasi Anda rentan. Pembekuan dana pengguna atau penyensoran transaksi juga relatif mudah dilakukan.\n\nCashu bekerja dengan model "token". Mint hanya menerbitkan token dan memverifikasi apakah sudah digunakan — tidak ada cara untuk mengetahui siapa yang memiliki token mana atau ke mana dikirim. Ini melindungi privasi dan membuat sensor individu praktis tidak mungkin. Meski tetap model kustodi, ini merupakan kemajuan signifikan dari sisi privasi.',
    },
    actions: {
      composeInquiry: {
        title: 'Buat permintaan baru',
        subtitle: 'Tim kami akan membalas langsung',
      },
      inquiryList: {
        title: 'Lihat permintaan saya',
        subtitle: '{{count}} permintaan',
        subtitleWithUnread: 'Total {{count}} · {{unread}} balasan baru',
      },
      composeIdea: {
        title: 'Usulkan ide',
        subtitle: 'Bagikan pendapatmu dengan tim Zappi',
      },
      ideaList: {
        title: 'Lihat ide saya',
        subtitle: '{{count}} ide terkirim',
        empty: 'Belum ada ide yang dikirim',
      },
    },
    composeInquirySubtitle: 'Ceritakan dengan detail, tim kami akan membalas secepat mungkin.',
    composeIdeaSubtitle: 'Apa yang bisa lebih baik? Tim Zappi akan membacanya dengan saksama.',
    titlePlaceholderInquiry: 'Jelaskan masalahnya secara singkat',
    titlePlaceholderIdea: 'Rangkum dalam satu baris',
    bodyPlaceholderInquiry: 'Tambahkan detail. Menyertakan data terkait atau tangkapan layar mempercepat penyelesaian.',
    bodyPlaceholderIdea: 'Ceritakan kapan kamu merasa ada yang kurang dan bagaimana sebaiknya diperbaiki.',
    bodyCounter: '{{count}} / 2000',
    securityNoticeTitle: 'Jangan pernah bagikan frasa pemulihan atau PIN-mu.',
    securityNoticeBody: 'Zappi tidak akan pernah meminta informasi kunci privatmu dalam kondisi apa pun.',
    attachmentLabel: 'Lampiran',
    attachmentEncryptedNote: 'Semua konten dienkripsi dan dikirim dengan aman.',
    submitInquiry: 'Kirim permintaan',
    submitIdea: 'Kirim ide',
    inquiryListTitle: 'Permintaan saya',
    inquiryListSubtitle: '{{count}} permintaan terbuka.',
    inquiryListEmpty: 'Belum ada permintaan.',
    fabNewInquiry: 'Baru',
    fabNewIdea: 'Baru',
    threadFooterInquiry: 'Balasan tetap berada di utas yang sama',
    threadFooterIdea: 'Lanjutkan percakapan tentang idemu',
    detailMetadata: 'Diterima {{date}}',
    ideaDetailMetadata: 'Dikirim {{date}}',
    ideaListTitle: 'Ide saya',
    ideaListSubtitle: '{{count}} ide terkirim.',
    ideaListEmpty: 'Belum ada ide yang dikirim.',
    ideaBadge: 'Ide',
    proposalLabel: 'Ide',
    composeIdeaPageTitle: 'Usulkan ide',
    ideaReplyPlaceholder: 'Bagikan pemikiran lainnya',
    viewAttachment: 'Lihat',
    openingAttachment: 'Membuka',
    openInNewTab: 'Buka di tab baru',
    previewFailed: 'Tidak dapat membuka pratinjau',
    threadStatusEvent: {
      open: 'Permintaan dibuka kembali',
      in_progress: 'Tim dukungan sedang menyiapkan balasan',
      resolved: 'Permintaan ini telah diselesaikan',
      closed: 'Permintaan ini telah ditutup',
    },
  },

  // Settings
  settings: {
    title: 'Pengaturan',

    // Profile
    profile: 'Profil',
    myAddress: 'Alamat saya',
    myAddressDesc: 'Lihat alamat Lightning dan Nostr Anda',
    profileDesc: 'Nostr, Alamat Lightning, Analitik',
    profileDescHiddenLightning: 'Nostr, Analitik',
    customerSupport: 'Dukungan pelanggan',
    customerSupportDesc: 'Pertanyaan · FAQ · ide',
    lightningAddress: 'Alamat Lightning',
    registerLightningAddress: 'Daftar',
    registeringLightningAddress: 'Mendaftar...',
    lightningAddressRegistered: 'Alamat Lightning terdaftar',
    lightningAddressRegistrationFailed: 'Gagal mendaftarkan Alamat Lightning',
    mintChanged: 'Mint diubah',
    mintChangeFailed: 'Tidak dapat mengubah mint',
    changeUsername: 'Ubah Alamat Lightning/Nostr',
    currentAddress: 'Alamat Saat Ini',
    newUsername: 'Username Baru',
    usernameAvailable: 'Tersedia',
    usernameTaken: 'Sudah digunakan',
    usernameInvalid: '3-20 karakter, huruf kecil dan angka saja',
    usernameLabel: 'Alamat Pengguna',
    usernameSameAddress: 'Sudah menjadi alamat kamu saat ini',
    changeFee: 'Biaya perubahan',
    insufficientBalance: 'Saldo tidak mencukupi',
    usernameChanged: 'Username berhasil diubah',
    usernameChangeFailed: 'Gagal mengubah username',
    changingUsername: 'Mengubah...',
    changeConfirmTitle: 'Konfirmasi perubahan',
    newAddressLabel: 'Alamat pengguna baru',
    successAddressLabel: 'Alamat baru',
    changeDone: 'Perubahan selesai',
    changeIrreversible: 'Perubahan ini tidak dapat dikembalikan. Harap putuskan dengan hati-hati.',
    pay: 'Bayar',
    paymentMint: 'Mint Pembayaran',
    additionalFeeWarning: 'Biaya tambahan kecil mungkin berlaku saat membayar dari mint ini',
    swapFee: 'biaya',
    paymentFailed: 'Pembayaran gagal. Silakan pilih mint lain',
    noPayableMint: 'Tidak ada mint yang memiliki saldo cukup untuk biaya perubahan',
    swapRequiredBody: 'Dibutuhkan {{amount}} sats di mint ini. Swap dari mint lain untuk melanjutkan.',
    mintShortBadge: '{{amount}} kurang',
    mintShortReason: 'Mint ini tidak dapat menutup biaya (kurang {{amount}}). Pilih mint lain.',

    // Security
    security: 'Keamanan',
    securityDesc: 'PIN, Face ID, Kunci Otomatis',
    autoLock: 'Kunci Otomatis',
    autoLockDescription: 'Terkunci otomatis setelah 5 menit tidak aktif',
    faceIdTouchId: 'Face ID / Touch ID',
    changePin: 'Ubah PIN',

    // Wallet Management
    walletManagement: 'Manajemen Dompet',
    walletManagementDesc: 'Mint, Relay, Saldo, Cadangan',
    manageMints: 'Kelola Mint',
    manageRelays: 'Kelola Relay',
    mnemonicBackup: 'Lihat Frasa Pemulihan',

    // TLS Test

    // Logout
    logout: 'Keluar',
    version: 'Zappi v{{version}}',

    updateAvailable: 'Pembaruan tersedia',
    checkForUpdates: 'Periksa pembaruan',
    updateChecking: 'Memeriksa pembaruan',
    updateInstalling: 'Menginstal versi baru',
    updateCurrent: 'Versi sudah terbaru',
    updateCheckUnavailable: 'Pemeriksaan pembaruan tidak tersedia di sini',
    updateCheckFailed: 'Tidak dapat memeriksa pembaruan',

    // Mints
    addMint: 'Tambah Mint',

    // Relays
    relayPlaceholder: 'relay.example.com',
    relayExists: 'Relay sudah ada',
    relayConnectionFailed: 'Tidak dapat terhubung ke relay. Periksa URL.',
    maxRelaysReached: 'Maksimal {{max}} relay diperbolehkan',
    relayDeleteRequired: 'Hapus relay yang ada untuk menambah lebih banyak.',
    nostrRelay: 'Relay Nostr',
    addRelay: 'Tambah Relay',
    deleteRelay: 'Hapus Relay',
    confirmDeleteRelay: 'Hapus relay ini?',
    minRelaysRequired: 'Minimal {{min}} relay diperlukan',
    minMintsRequired: 'Minimal {{min}} mint diperlukan',

    // PIN Change
    currentPinLabel: 'Masukkan PIN saat ini',
    newPinLabel: 'Masukkan PIN baru (6 digit)',
    confirmPinLabel: 'Konfirmasi PIN baru',
    pinChangeError: 'PIN tidak cocok.',
    wrongCurrentPin: 'PIN saat ini salah.',

    // Mnemonic Backup
    enterPinLabel: 'Masukkan PIN',
    wrongPin: 'PIN salah.',
    mnemonicWarning: 'Simpan mnemonic ini dengan aman. Jangan pernah membagikannya.',

    // Logout
    logoutWarning: 'Semua data akan dihapus. Sudah mencadangkan mnemonic?',

    // Token Restore
    restoreDescription: 'Cari dan pulihkan token tidak terpakai dari setiap mint.',
    currentWalletRecovery: 'Pulihkan dompet ini',
    externalMnemonicRecovery: 'Impor ecash dari frasa pemulihan lain',
    externalMnemonicRecoveryWarning: 'Frasa pemulihan yang dimasukkan tidak disimpan. Hanya ecash yang ditemukan di mint terdaftar yang dipindahkan ke dompet ini.',
    externalMnemonicPlaceholder: '12 kata frasa pemulihan',
    externalMnemonicRequired: 'Masukkan frasa pemulihan.',
    externalMnemonicWordCountRequired: 'Masukkan tepat 12 kata frasa pemulihan.',
    fullResync: 'Sinkron Ulang Riwayat Relay',
    fullResyncConfirm: 'Unduh ulang seluruh riwayat pembayaran dari relay? Ini mungkin butuh waktu.',
    fullResyncDone: 'Sinkron ulang selesai.',
    fullResyncFailed: 'Sinkron ulang gagal. Coba lagi.',
    diagnostics: 'Diagnostik',
    diagnosticsDescription: 'Penghitung jaringan lokal untuk pemecahan masalah. Tidak ada yang dikirim ke mana pun — salin dan bagikan secara manual jika diminta dukungan.',
    diagnosticsRefresh: 'Segarkan',
    diagnosticsCopy: 'Salin',
    diagnosticsCopied: 'Disalin',
    diagnosticsCopyFailed: 'Gagal menyalin',
    diagnosticsKsNote: 'Perubahan sakelar berlaku mulai buka kunci berikutnya.',
    registeredMints: 'Mint terdaftar: {{count}}',
    startVerification: 'Mulai Verifikasi',
    startRecovery: 'Mulai Pemulihan',
    verifying: 'Memverifikasi saldo...',
    recoveringLightning: 'Memulihkan pembayaran Lightning tertunda...',
    noMissingBalance: 'Verifikasi selesai. Tidak ada saldo yang hilang.',
    recoveredAmount: '{{unit}} {{amount}} dipulihkan!',
    noRecoverableEcash: 'Tidak ada ecash yang dapat dipulihkan.',
    verificationError: 'Terjadi kesalahan saat verifikasi.',
    noMintsRegistered: 'Tidak ada mint terdaftar.',

    // Passkey
    passkeyDescription: 'Masukkan PIN untuk mendaftarkan autentikasi biometrik',
    register: 'Daftar',
    passkeyRegisterFailed: 'Passkey tidak dapat didaftarkan. Pastikan penyedia passkey telah diaktifkan, lalu coba lagi.',
    passkeyPRFNotSupported: 'Penyedia passkey yang dipilih tidak mendukung enkripsi aman (PRF) yang diperlukan dompet ini.',
    passkeyRemoveDescription: 'Masukkan PIN untuk menghapus autentikasi biometrik',
    remove: 'Hapus',

    // Mint Delete
    deleteMint: 'Hapus Mint',
    mintHasBalance: 'Mint ini memiliki saldo <bold>{{formattedBalance}}</bold>.',
    deleteWarning: 'Menghapus akan membuat saldo tidak dapat diakses.',
    confirmDeleteMint: 'Hapus mint ini?',
    primary: 'Utama',
    dragToReorder: 'Seret untuk mengurutkan',
    reorderHint: 'Seret pegangan untuk mengurutkan. Keyboard: fokuskan pegangan lalu tekan atas / bawah.',

    // Preferences
    preferences: 'Preferensi',
    preferencesDesc: 'Bahasa, Unit, Mata Uang, Privasi',

    // Language
    language: 'Bahasa',

    // Unit Display
    unitDisplay: 'Satuan',

    // Fiat Currency
    fiatCurrency: 'Mata Uang',
    showFiatConversion: 'Tampilkan Harga Fiat',

    // POS Management
    posManagement: 'Manajemen POS',
    addPosDevice: 'Tambah Perangkat POS',
    noPosDevices: 'Tidak ada perangkat POS terdaftar',
    posProvisioningTitle: 'Penyediaan POS',
    posProvisioningDescription: 'Pindai kode QR ini dari perangkat POS.',
    posDeviceLabel: 'Nama Perangkat',
    posDeviceLabelPlaceholder: 'Contoh: Kasir 1',
    posNoLightningAddress: 'Atur Alamat Lightning terlebih dahulu untuk mendaftarkan perangkat POS.',
    posProvisioningDone: 'Perangkat POS berhasil didaftarkan.',
    posDeviceRemove: 'Hapus Perangkat',
    posDeviceRemoveWarning: 'Perangkat POS ini tidak akan bisa menerima pembayaran lagi. Hapus?',

    // Privacy
    privacy: 'Privasi',
    senderPrivacyMode: 'Mode Privasi Pengirim',
    senderPrivacyModeDescription: 'Pilih rute di mana mint tidak dapat menghubungkan pengirim dan penerima, meskipun biaya lebih tinggi',

    // Push notifications
    pushNotifications: 'Notifikasi',
    pushNotificationsDescription: 'Tampilkan notifikasi saat pembayaran tiba ketika aplikasi tertutup',
    pushNotificationsDenied: 'Izin notifikasi diblokir. Izinkan notifikasi di pengaturan browser.',
    pushNotificationsFailed: 'Gagal mengaktifkan notifikasi push. Periksa koneksi Anda dan coba lagi.',
    pushNotificationsUnsupported: 'Notifikasi push tidak didukung di perangkat atau browser ini.',
    pushNotificationsOn: 'Notifikasi latar belakang diaktifkan',
    pushNotificationsTest: 'Kirim notifikasi uji',
    pushNotificationsTestBody: 'Notifikasi uji',
    hideNotificationInForeground: 'Sembunyikan notifikasi saat menggunakan aplikasi',
    hideNotificationInForegroundDescription: 'Hanya tampilkan notifikasi push saat aplikasi di latar belakang',
    pushNotificationsRelayNote: 'Langganan push mengikuti pengaturan relay Anda',

    // Descriptions
  },

  // Push notification observer summaries (replace the generic wake hint)
  push: {
    hint: 'Notifikasi baru',
  },

  // Add Mint Screen
  addMint: {
    title: 'Tambah Mint',
    urlPlaceholder: 'https://mint.example.com',
    worldwide: 'Mint Seluruh Dunia',
    transactions: '{{count}} transaksi',
    alreadyAdded: 'Mint sudah ditambahkan.',
    addFailed: 'Gagal menambahkan mint.',
    validating: 'Memvalidasi mint...',
    adding: 'Menambahkan mint...',
    restoring: 'Memeriksa token untuk dipulihkan...',
    loading: 'Memuat daftar mint...',
    loadError: 'Tidak dapat memuat daftar mint.',
    recoveredTokens: '{{amount}} dipulihkan!',
    hasBeenAdded: ' telah ditambahkan.',
    confirmTitle: 'Tambahkan mint ini?',
    confirmAdd: 'Tambah',
  },

  // Scanner
  scanner: {
    title: 'Pindai',
    paste: 'Tempel',
    loadFromPhoto: 'Galeri',
    unrecognizedFormat: 'Format tidak dikenali',
    invalidToken: 'Ecash tidak valid',
    cameraPermission: 'Izin kamera diperlukan',
    cameraNotFound: 'Kamera tidak ditemukan',
    cameraStartFailed: 'Gagal memulai kamera',
    cameraPreparing: 'Menyiapkan kamera...',
    multipartScanning: 'Memindai QR multipart...',
    enableCameraPermission: 'Aktifkan izin kamera di pengaturan',
    noQrFound: 'Kode QR tidak ditemukan',
  },

  // Payment Screens
  payment: {
    // Common
    selectMint: 'Pilih Mint',
    selectThisMint: 'Pilih Mint Ini',
    insufficientBalance: 'Saldo Tidak Cukup',
    maxAmount: 'Maks: {{amount}}',

    // Lightning Send
    send: 'Kirim',
    sendFailed: 'Pengiriman gagal',
    cannotSend: 'Tidak dapat mengirim ke tujuan ini',

    // Lightning Receive

    // Ecash Send

    // Ecash Receive

    // Token Receive

    // Amount Input

    // Zap

    // Nostr DM

    // Other

    // Token Receive (additional)

    // Lightning Receive (additional)
    createInvoiceFailed: 'Gagal membuat invoice',

    // Receive Screen
  },

  // Amount Action Screen
  amountAction: {
    title: 'Pilih Aksi',
    send: 'Kirim',
    receive: 'Terima',
  },

  // Transfer Screen
  transfer: {
    title: 'Pindah Saldo',
    from: 'Dari Mint',
    to: 'Ke Mint',
    swap: 'Transfer',
    swapping: 'Mentransfer...',
    swapFailed: 'Transfer gagal',
    sameMintsError: 'Tidak dapat transfer ke mint yang sama',
    transferAll: 'Semua',
    quoting: 'Mendapatkan penawaran...',
    melting: 'Menarik...',
    minting: 'Menyetor...',
    transferComplete: 'Transfer selesai!',
  },

  // History Screen
  history: {
    lightning: 'Lightning',
    ecash: 'eCash',
    title: 'Riwayat Transaksi',
    noTransactions: 'Belum ada transaksi',
    all: 'Semua',
    pending: 'Tertunda',
    today: 'Hari Ini',
    yesterday: 'Kemarin',
    anchor: {
      today: '{{weekday}} · Hari Ini',
      yesterday: '{{weekday}} · Kemarin',
      monthSameYear: 'Bulan',
      monthOtherYear: '{{year}}.{{month02}}',
    },
    timeAt: '{{time}}',
    dayWithTime: '{{day}}, {{time}}',
    endOfList: 'Semua transaksi sudah dilihat.',

    // Transaction Types
    nutzap: 'NutZap',
    swap: 'Swap',

    // Status
    completed: 'Selesai',
    pendingStatus: 'Memproses',
    failedStatus: 'Gagal',
    reclaimed: 'Diklaim kembali',

    // Row title = the act (means moved to the subtitle)
    received: 'Diterima',
    sent: 'Terkirim',
    receiving: 'Menerima',
    sending: 'Mengirim',
    swapSent: 'Terkirim ke wallet lain',
    swapReceived: 'Diterima dari wallet lain',

    // Redesigned history screen
    income: 'Pemasukan',
    expense: 'Pengeluaran',
    filterType: 'Jenis',
    searchPlaceholder: 'Cari',
    noTransactionsDesc: 'Transaksi akan muncul di sini',
    period1w: '1 Mg',
    period1m: '1 Bln',
    period3m: '3 Bln',
    periodAll: 'Semua',
    dateFilter: 'Filter Tanggal',
    mintFilter: 'Pilih Mint',
    allMints: 'Semua Mint',
    mintCount: '{{count}} Mint',

    // Export
    export: 'Ekspor',
    exportSuccess: 'File berhasil disimpan',
    exportEmpty: 'Tidak ada transaksi untuk diekspor',
    exportFileName: 'transaksi',
    exportCsvDesc: 'Bisa dibuka di Excel, Numbers, Google Sheets',
    exportCount: '{{count}} transaksi',
    exportDownload: 'Unduh',
  },

  // Transaction Detail Screen
  txDetail: {
    recordMissing: 'Catatan transaksi tidak ditemukan',
    state: {
      created: 'Dibuat',
      waiting: 'Menunggu',
      used: 'Digunakan',
      reclaimed: 'Diklaim kembali',
      sent: 'Terkirim',
      awaitingReceipt: 'Menunggu penerimaan',
      confirmed: 'Terkonfirmasi',
      requested: 'Diminta',
      received: 'Diterima',
      registered: 'Ditukarkan',
      swapStart: 'Swap dimulai',
      swapDone: 'Swap selesai',
      completed: 'Selesai',
      failed: 'Gagal',
      notePending: 'Belum ditukarkan · bisa diklaim kembali kapan saja',
      noteClaimed: 'Ditukarkan penerima — selesai',
      noteReclaimed: 'Dikembalikan ke saldo sebelum digunakan',
      noteInTransit: 'Mengonfirmasi penyelesaian',
    },
    share: 'Bagikan',
    viewRawToken: 'Lihat token mentah',
    reclaimWithFee: 'Klaim kembali (biaya terima: {{fee}})',
    reclaimQuoting: 'Memeriksa biaya',
    time: 'Waktu',
    type: 'Jenis',
    mint: 'Mint',
    source: 'Sumber',
    memo: 'Memo',
    failureReason: 'Alasan Gagal',
    fee: 'Biaya',
    destination: 'Tujuan',
    preimage: 'Bukti Pembayaran',
    bolt11: 'Invoice',
    quoteId: 'Quote ID',
    fromMint: 'Mint Asal',
    toMint: 'Mint Tujuan',
    txId: 'ID Transaksi',
    details: 'Detail',

    // Sources
    'source.zappi-pos': 'Zappi POS',
    'source.zappi-kiosk': 'Zappi Kiosk',
    'source.zappi-api': 'Zappi API',
    'source.zappi-link': 'Zappi Link',
    'source.wallet': 'Dompet',
    'source.unknown': 'Eksternal',

    // Token lifecycle
    reclaimSuccess: 'eCash berhasil diklaim kembali',
    reclaimFailed: 'Gagal mengklaim kembali eCash',
    consumedByRecipient: 'Penerima sudah mengklaim eCash ini',
    sentToken: 'eCash Terkirim',
    delete: 'Hapus',
    deleteConfirm: 'Hapus catatan transaksi ini?',
    deleteWarning: 'Tidak dapat dibatalkan.',

    // Context sentences
    reclaimAction: 'Klaim kembali eCash',

    // Section titles
    txInfo: 'Info transaksi',

    // Kiosk order
    orderTotal: 'Total',

    // Fiat
  },

  // Analytics Screen
  analytics: {
    title: 'Analitik',
    overview: 'Ringkasan',
    totalReceived: 'Total Diterima',
    totalSent: 'Total Terkirim',
    thisWeek: 'Minggu Ini',
    thisMonth: 'Bulan Ini',
    noData: 'Tidak ada data',
  },

  // Notifications Screen
  notifications: {
    title: 'Notifikasi',
    noNotifications: 'Tidak ada notifikasi',
    markAllRead: 'Tandai semua sudah dibaca',
    clearAll: 'Hapus semua',
    allCaughtUp: 'Anda sudah melihat semuanya!',
    endOfNotifications: 'Akhir notifikasi',
    paymentReceived: 'Pembayaran diterima',
    paymentSent: 'Pembayaran terkirim',
    tokenReceived: 'Token diterima',
    youReceived: 'Anda menerima {{amount}}',
    youSent: 'Anda mengirim {{amount}}',
    justNow: 'Baru saja',
    minAgo: '{{count}} menit lalu',
    hourAgo: '{{count}} jam lalu',
    hoursAgo: '{{count}} jam lalu',
    dayAgo: '{{count}} hari lalu',
    daysAgo: '{{count}} hari lalu',
  },

  // PWA Install
  pwa: {
    tagline: 'Pembayaran Bitcoin mudah dan cepat',
    installRequired: 'Instalasi aplikasi diperlukan',
    installRequiredDesc: 'ZAPPI perlu diinstal sebagai aplikasi PWA.\nBekerja secara offline dan memberikan pengalaman lebih cepat.',
    showInstallInstructions: 'Tampilkan petunjuk instalasi',
    iosShareButton: 'Ketuk tombol bagikan di bagian bawah Safari',
    iosFindIcon: 'Cari ikon ini',
    iosAddToHome: 'Pilih "Tambah ke Layar Utama"',
    iosScrollFind: 'Gulir untuk menemukannya',
    iosAddComplete: 'Ketuk "Tambah" untuk menyelesaikan',
    androidOpenMenu: 'Buka menu browser',
    androidMenuIcon: 'Ikon tiga titik di kanan atas',
    androidInstallApp: 'Pilih "Instal aplikasi" atau "Tambah ke Layar Utama"',
    androidFindInMenu: 'Temukan di menu',
    androidTapInstall: 'Ketuk "Instal" untuk menyelesaikan',
    desktopClickIcon: 'Klik ikon instal di bilah alamat',
    desktopOrMenu: 'Atau "Instal aplikasi" dari menu',
    desktopClickInstall: 'Klik "Instal" untuk menyelesaikan',
    desktopBrowserSupport: 'Didukung di Chrome, Edge, Safari dan sebagian besar browser.',
    afterInstall: 'Setelah instalasi, ketuk ikon ZAPPI di layar utama untuk membuka.',
    devBypass: '(Mode pengembang) Lanjutkan tanpa PWA',
    desktopBrowser: 'Browser Desktop',
    guard: {
      subtitle: 'Dompet Bitcoin eCash',
      installTitle: 'Pasang ke Layar Utama',
      installReason: 'Aplikasi perlu dipasang untuk pembayaran yang aman',
      installButton: 'Pasang Aplikasi',
      devSkip: 'Lewati pemasangan (khusus dev)',
      ios: {
        title: 'Di Safari',
        step1: 'Ketuk tombol Bagikan di bagian bawah',
        step2: 'Pilih "Tambahkan ke Layar Utama"',
        step3: 'Ketuk "Tambah" di kanan atas',
      },
      android: {
        title: 'Di Chrome',
        step1: 'Ketuk ikon menu di kanan atas',
        step2: 'Pilih "Instal aplikasi" atau "Tambahkan ke Layar utama"',
      },
      desktopSafari: {
        title: 'Di Safari',
        step1: 'Buka Bilah Menu > "File"',
        step2: 'Pilih "Tambahkan ke Dock..."',
        footnote: 'Atau Bagikan > Tambahkan ke Dock (Sonoma+)',
      },
      desktopEdge: {
        title: 'Di Edge',
        step1: 'Klik menu ... di kanan atas',
        step2: '"Aplikasi" > "Instal situs ini sebagai aplikasi"',
      },
      desktopChrome: {
        title: 'Di Chrome',
        step1: 'Klik ikon menu di kanan atas',
        step2: '"Simpan dan bagikan" > "Instal halaman sebagai aplikasi"',
        footnote: 'Atau klik ikon instal di bilah alamat',
      },
    },
  },

  // Errors
  errors: {
    generic: 'Terjadi kesalahan.',
    network: 'Periksa koneksi jaringan Anda.',
    timeout: 'Permintaan timeout.',
    unauthorized: 'Autentikasi diperlukan.',
    notFound: 'Tidak ditemukan.',
    serverError: 'Terjadi kesalahan server.',
    clipboardError: 'Tidak dapat membaca clipboard.',
    invalidMnemonic: 'Frasa pemulihan tidak valid',
    invalidPassword: 'Kata sandi tidak benar',
    noWallet: 'Dompet tidak ditemukan',
    createWalletFailed: 'Gagal membuat dompet',
    unlockFailed: 'Gagal membuka kunci',
    changePasswordFailed: 'Gagal mengubah kata sandi',
    getMnemonicFailed: 'Tidak dapat mengambil frasa pemulihan',
    verifyFailed: 'Autentikasi gagal',
    encryptionFailed: 'Enkripsi gagal',
    decryptionFailed: 'Dekripsi gagal',
    securityError: 'Terjadi kesalahan keamanan',
    tokenSpent: 'Token sudah digunakan',
    insufficientBalance: 'Saldo tidak mencukupi (perlu: {{required}}  tersedia: {{available}})',
    insufficientBalanceUnknown: 'Saldo tidak mencukupi setelah biaya',
    insufficientBalanceForFee: 'Saldo tidak mencukupi (perlu: {{required}} + biaya  tersedia: {{available}})',
    mintConnection: 'Tidak dapat terhubung ke {{mint}}',
    keysetSyncFailed: 'Gagal mengunduh kunci keyset mint',
    mintError: 'Terjadi kesalahan pada mint',
    invalidToken: 'Token tidak valid',
    invalidProof: 'Transfer tidak dapat diproses. Silakan coba lagi nanti.',
    quoteNotFound: 'Permintaan pembayaran tidak dapat diproses. Silakan coba lagi.',
    quoteExpired: 'Permintaan pembayaran telah kedaluwarsa. Silakan coba lagi.',
    p2pkUnlockFailed: 'Gagal membuka token P2PK',
    invalidInvoice: 'Invoice Lightning tidak valid',
    invoiceExpired: 'Invoice Lightning telah kedaluwarsa',
    lightningRouting: 'Tidak dapat menemukan rute pembayaran Lightning',
    lightningPayment: 'Pembayaran Lightning gagal',
    zappiLinkRegistrationFailed: 'Gagal mendaftarkan Lightning Address',
    zappiLinkNotFound: 'Lightning Address tidak ditemukan',
    zappiLinkApiError: 'Tidak dapat terhubung ke layanan Zappi Link',
    relayConnection: 'Tidak dapat terhubung ke relay',
    eventPublishFailed: 'Gagal menerbitkan event',
    eventNotFound: 'Event tidak ditemukan',
    messageDecryptionFailed: 'Gagal mendekripsi pesan',
    nip05LookupFailed: 'Pencarian NIP-05 gagal',
    invalidSignature: 'Tanda tangan tidak valid',
    networkError: 'Terjadi kesalahan jaringan',
    timeoutError: 'Permintaan timeout',
    unknownError: 'Terjadi kesalahan yang tidak diketahui',
    swapDelayedWithReason: 'Masih dalam perjalanan — mint menyimpan saldo dan pemulihan akan menyelesaikannya.',
    swapFailedWithReason: 'Gagal memindahkan saldo: {{reason}}',
    adapterNotFound: 'Tidak ada metode pembayaran untuk operasi ini',
    serviceNotReady: 'Layanan sedang disiapkan. Coba lagi sebentar lagi.',
    invalidDestination: 'Alamat tujuan tidak dikenali',
    paymentDeliveryFailed: 'Tidak dapat menghubungi penerima — pembayaran tidak terkirim',
    unrecognizedInput: 'Format input tidak dikenali',
    lnurlParseFailed: 'LNURL ini tidak dapat diproses',
    transferStateInvalid: 'Transfer ini tidak dapat diproses lagi',
    receiveRequestInvalid: 'Permintaan penerimaan tidak valid',
    supportTicketResolved: 'Tiket dukungan ini sudah diselesaikan',
  },

  // Redirect
  redirect: {
    toReceive: 'Beralih ke Terima',
  },

  // Toast Messages
  toast: {
    copied: 'Disalin ke clipboard',
    shared: 'Dibagikan',
    copyFailed: 'Gagal menyalin',
    ecashReceivedFromSync: '{{count}} pembayaran Ecash diterima ({{amount}})',
    lightningReceived: '{{unit}} {{amount}} pembayaran Lightning diterima',
    swapOffline: 'Tidak dapat swap saat offline',
    balanceLoadFailed: 'Gagal memuat saldo',
    paymentCompleted: '{{amount}} pembayaran selesai',
    paymentCompletedWithFee: '{{amount}} pembayaran selesai (biaya: {{fee}})',
    swapCompleted: '{{amount}} ditukar (biaya: {{fee}})',
    recoveryCompleted: '{{recovered}} dipulihkan ({{failed}} gagal)',
    ecashTokenReceived: '{{amount}} token Ecash diterima',
    ecashTokenReceivedWithFee: '{{amount}} token Ecash diterima (biaya: {{fee}})',
    requestFulfilled: 'Pembayaran Ecash {{amount}} diterima',
    noMintsRegistered: 'Tidak ada mint terdaftar',
    noReachableMints: 'Tidak ada mint yang dapat dijangkau',
    mintSwitched: 'Beralih ke mint lain: {{name}}',
    onlineRestored: 'Kembali online',
    offlineStatus: 'Anda sedang offline',
    transferSettled: 'Transfer selesai',
    transferReclaimed: 'Transfer diklaim kembali',
    transferInterrupted: 'Transfer yang terputus ditandai gagal',
    transferFailed: 'Transfer gagal',
    tokenClaimed: 'Ecash {{amount}} telah digunakan',
    tokenClaimedWithMemo: 'Ecash {{amount}} telah digunakan · {{memo}}',
  },

  // Mint Details
  mintDetails: {
    description: 'Deskripsi',
    motd: 'Pengumuman',
    supportedNuts: 'NUTs Didukung',
    loadError: 'Tidak dapat mengambil info mint.',
    deleteMint: 'Hapus Mint',
  },

  // Send
  send: {
    title: 'Kirim',
    max: 'Maks',
    next: 'Lanjut',
    noOtherWallets: 'Tidak ada dompet lain',
    myWalletList: 'Mint Saya',
    amountRequired: 'Masukkan jumlah',
    destination: {
      whoToSend: 'Kirim ke siapa?',
      placeholder: 'Alamat atau invoice',
      unrecognized: 'Format alamat tidak dikenali',
      invalidCashuToken: 'Format token Cashu tidak valid',
      validationFailed: 'Tidak dapat memverifikasi alamat',
      ecashInfoNotFound: 'Informasi penerimaan ecash tidak ditemukan.',
      lookupFailed: 'Tidak dapat terhubung ke jaringan untuk mencarinya. Coba lagi.',
      noCommonMint: 'Tidak ada mint bersama yang tersedia untuk penerima ini.',
      relayNotFound: 'Informasi relay untuk penerima ini tidak ditemukan.',
      selectedMintUnavailable: '{{mint}} tidak didukung oleh penerima ini. Anda bisa mengirim dari salah satu mint di bawah.',
    },
    amount: {
      prompt: 'Berapa yang ingin Anda kirim?',
      fixedByInvoice: 'Jumlah ditetapkan oleh invoice',
    },
    direct: {
      cta: 'Serahkan langsung',
      confirmCta: 'Buat',
      label: 'Transfer langsung',
      createFailed: 'Gagal membuat token',
      noMint: 'Tidak ada mint tersedia',
      awaitingClaim: 'Selesai saat mereka menerima',
      claimed: 'Sudah diambil',
    },
    tokenCreate: {
      toggleUnit: 'Ganti satuan (saat ini: {{current}})',
      tapToReveal: 'Ketuk untuk lihat',
      share: 'Bagikan',
      reclaim: 'Tarik kembali',
      reclaiming: 'Menarik kembali…',
      reclaimWithFee: 'Tarik kembali (biaya terima {{fee}})',
    },
    confirm: {
      title: 'Konfirmasi Kirim',
      question: 'Kirim <amt>{{amount}}</amt>\nke <b>{{recipient}}</b>?',
      requestQuestion: 'Kirim <amt>{{amount}}</amt>?',
      transferQuestion: 'Pindahkan <amt>{{amount}}</amt>\nke <b>{{target}}</b>?',
      createQuestion: 'Buat <amt>{{amount}}</amt>\nsebagai eCash?',
      sourceMint: 'Mint Asal',
      memo: 'Memo',
      requestAmount: 'Diminta',
      estimatedFee: 'Perkiraan Biaya',
      fee: 'Biaya',
      feeChecking: 'Memeriksa biaya',
      feeUnavailableValue: 'Tidak tersedia',
      feeUnavailable: 'Biaya tidak dapat diperkirakan. Silakan coba lagi.',
      retryFee: 'Coba lagi',
      total: 'Total',
      send: 'Kirim',
      internalTransfer: 'Transfer Internal',
      paymentRequest: 'Permintaan pembayaran',
      insufficientWithTotal: 'Saldo tidak cukup · butuh {{total}}',
    },
    memo: {
      changeTitle: 'Ubah catatan',
      placeholder: 'Tulis catatan',
      none: 'Tidak ada',
    },
    sending: {
      title: 'Mengirim',
      networkDelay: 'Mungkin memerlukan waktu tergantung jaringan',
    },
    receipt: {
      title: 'Struk pengiriman',
      pendingTitle: 'Menunggu penyerahan',
      recipient: 'Kepada',
    sending: 'Mengirim',
      settling: 'Menunggu penyelesaian',
      completed: 'Selesai',
      kept: 'Tersimpan di riwayat transaksi',
    },
    complete: {
      title: 'Terkirim',
      confirm: 'Selesai',
    },
  },

  // Receive
  receive: {
    title: 'Terima',
    qr: {
      title: 'Terima',
      protocols: {
        unified: 'Unified',
        cashu: 'Cashu',
        lightning: 'Lightning',
      },
      share: 'Bagikan',
    },
    token: {
      title: 'Konfirmasi Token',
      receiveMint: 'Mint Penerima',
      receive: 'Terima',
      reject: 'Jangan terima',
      netAmount: 'Anda terima',
    },
    untrusted: {
      title: 'Konfirmasi Token',
      unregistered: 'Mint belum terdaftar',
      warningNeedConfirm: 'Untuk menerima {{amount}},\ndiperlukan konfirmasi.',
      addAndReceive: 'Tambah mint dan terima',
      addAndReceiveSub: 'Saya percaya mint ini',
      reject: 'Jangan terima',
      rejectSub: 'Jangan terima token ini',
    },
    amount: {
      prompt: 'Berapa yang ingin diminta?',
      addMemo: 'Tambah catatan',
    },
    request: {
      summary: 'Ringkasan terima',
      expiresIn: 'Kedaluwarsa dalam {{seconds}}d',
      expiresAtTime: 'Kedaluwarsa pukul {{time}}',
      expired: 'Permintaan kedaluwarsa',
      regenerate: 'Buat yang baru',
      makeAnother: 'Buat lagi',
      exit: 'Selesai',
    },
    receipt: {
      title: 'STRUK PENERIMAAN',
      reclaimTitle: 'Struk klaim kembali',
      // Names the paper, not the step — the state bar's own node says
      // "Menunggu penerimaan" on the same sheet.
      pendingTitle: 'Pembayaran masuk',
      method: 'Metode',
      methodLightning: 'Lightning',
      methodEcash: 'Ecash',
      toMint: 'Mint tujuan',
      memo: 'Catatan',
      completed: 'Diterima',
      receiving: 'Mengonfirmasi',
    },
    redeem: {
      title: 'Tukarkan token',
      photo: 'Dari galeri',
      paste: 'Tempel',
      confirmSentence: 'Terima {{amount}}?',
    },
    tokenReceiveFeeTooHigh: 'Setelah biaya penerimaan, tidak ada jumlah tersisa untuk diterima.',
  },

  myAddress: {
    title: 'Alamat saya',
    comingSoon: 'Segera hadir',
    lightningTab: 'Lightning / NIP-05',
    nostrTab: 'Kunci publik Nostr',
    noAddress: 'Belum ada alamat terima',
    createAddress: 'Daftar',
    depositsToFallback: 'Pembayaran masuk ke mint terdaftar Anda',
    addressLabel: 'Alamat pengguna',
    receiveMint: 'Mint penerimaan',
    npubLabel: 'NOSTR NPUB',
    nostrNotice: 'Transfer Nostr saat ini hanya bisa digunakan antar pengguna Zappi. Saat menerima bitcoin via Nostr, pengirim yang menentukan mint.',
  },

  // Mint Detail Screen
  mintDetail: {
    title: 'Kelola Mint',
    pendingItems: 'Item Tertunda',
    pending: 'Tertunda',
    transactions: 'Transaksi',
    ecashToken: 'Token Diterima',
    receiveRequest: 'Permintaan penerimaan',
    sentToken: 'Token Belum Diklaim',
    expiresIn: 'Kedaluwarsa dalam {{time}}',
    noPendingItems: 'Tidak ada item tertunda',
    duplicateName: 'Nama ini sudah digunakan',
    defaultName: 'Mint {{number}}',
    mintInfo: 'Info Mint',
    description: 'Deskripsi',
    mintUrl: 'URL Mint',
    version: 'Versi',
    units: 'Unit yang Didukung',
    supportedProtocols: 'Protokol yang Didukung',
    viewAll: 'Lihat Semua',
    copy: 'Salin',
    copied: 'Disalin',
    cardName: 'Nama kartu',
    cardColor: 'Warna kartu',
    cardDesign: 'Desain kartu',
    cardDesignClassic: 'Klasik',
    cardDesignModern: 'Modern',
    emptyAndDelete: 'Kosongkan saldo dan hapus mint',
    deleteMint: 'Hapus Mint',
    deleteConfirmMessage: 'Yakin ingin menghapus mint ini?',
    balanceRemaining: '{{amount}} tersisa di {{mint}}.\n\nAnda bisa mengirim saldo ke mint lain atau ke orang lain.',
    emptyMint: 'Mint yang dikosongkan',
    fillMint: 'Mint tujuan',
    sendElsewhere: 'Kirim ke tempat lain',
    emptyAndDeleteBtn: 'Kosongkan dan Hapus',
    forceDeleteBtn: 'Tetap hapus',
    forceDeleteDescription: 'Jika Anda menghapus {{mint}} sekarang, sisa saldo {{amount}} pada mint itu akan ditinggalkan.\n\nTindakan ini tidak dapat dibatalkan.',
    swapping: 'Memindahkan saldo...',
    swapFailed: 'Gagal memindahkan saldo. Silakan coba lagi.',
    retry: 'Coba lagi',
    mintDeleted: 'Mint telah dihapus.',
    no: 'Tidak',
    delete: 'Hapus',
    pendingAll: 'Item Tertunda',
    tabRequest: 'Permintaan',
    tabToken: 'Token',
    filterType: 'Jenis',
    search: 'Cari',
    pendingExpiry: 'Kedaluwarsa',
    pendingExpired: 'Kedaluwarsa',
  },

  // Pending Item Actions
  pending: {
    redeemAction: 'Tebus Sekarang',
    redeemSuccess: 'Token ditebus',
    redeemFailed: 'Gagal menebus',
    expiredRemoved: 'Permintaan kedaluwarsa dihapus',
    reclaimAction: 'Klaim kembali token',
    payment: 'Pembayaran',
    unified: 'Terpadu',
    ecashRequest: 'Permintaan Ecash',
    lightningInvoice: 'Invoice Lightning',
    quoteStatus: 'Status',
    redeemQuote: 'Tebus',
  },

  // Wallet storage error (blocking screen)
  walletStorageError: {
    retry: 'Coba Lagi',
    retrying: 'Mencoba lagi…',
    contact: 'Hubungi Dukungan',
    upgradeFailed: {
      title: 'Penyimpanan dompet tidak dapat diperbarui',
      body: 'Dana Anda aman dan masih tersimpan di perangkat ini. Coba lagi, atau hubungi dukungan jika masalah berlanjut.',
    },
  },

  // Error Boundary
  error: {
    unexpectedTitle: 'Terjadi kesalahan',
    unexpectedMessage: 'Aplikasi mengalami error tak terduga. Muat ulang untuk mencoba lagi.',
    reload: 'Muat Ulang',
  },

  // More tab (services + settings hub)
  more: {
    services: 'Layanan',
    settings: 'Pengaturan',
  },

  nav: {
    wallet: 'Dompet',
    contacts: 'Kontak',
    settings: 'Pengaturan',
    more: 'Lainnya',
  },

  token: {
    time: {
      justNow: 'baru saja',
      minutesAgo: '{{count}} menit lalu',
      hoursAgo: '{{count}} jam lalu',
      yesterday: 'kemarin',
      daysAgo: '{{count}} hari lalu',
    },
    pending: {
      timeLabel: 'Ecash tertunda · {{time}}',
    },
    reclaimable: {
      section: 'Dapat diambil kembali ({{count}})',
      reclaimAll: 'Tarik semua',
      actions: {
        reclaim: 'Ambil kembali',
        share: 'Bagikan',
      },
      shareText: '{{memo}}: {{amount}}',
    },
    reclaim: {
      title: 'Ambil kembali',
      context: 'Mengambil kembali {{count}} ecash',
      summaryTotal: 'Total',
      summaryFee: 'Biaya penerimaan',
      summaryNet: 'Kamu terima',
      confirm: 'Ambil kembali',
      success: 'Berhasil mengambil kembali',
      failed: 'Gagal mengambil kembali',
    },
    detail: {
      raw: {
        easterEgg: 'ZAPPI X CASHU',
      },
    },
  },

  tokenRegister: {
    receiving: 'Menerima…',
  },

  contacts: {
    title: 'Kontak',
    addContact: 'Tambah Kontak',
    editContact: 'Edit Kontak',
    deleteConfirm: 'Yakin ingin menghapus kontak ini?',
    name: 'Nama',
    namePlaceholder: 'Nama kontak',
    address: 'Alamat',
    addressPlaceholder: 'Alamat Lightning, npub, dll.',
    nameRequired: 'Nama wajib diisi',
    addressRequired: 'Alamat wajib diisi',
    emptyTitle: 'Belum ada kontak',
    emptyDescription: 'Simpan alamat untuk mengirim pembayaran dengan cepat',
    noResults: 'Tidak ada kontak yang cocok',
    onlyLightningOrNpub: 'Hanya alamat Lightning, npub, atau nprofile yang diperbolehkan',
    verificationFailed: 'Verifikasi alamat gagal',
    verify: {
      invalidFormat: 'Format alamat tidak valid',
      notReachable: 'Alamat tidak dapat dijangkau',
      invalidNpub: 'npub atau nprofile tidak valid',
      noNutzapInfo: 'Info NutZap tidak ditemukan untuk npub ini',
      noMints: 'Tidak ada mint terdaftar untuk npub ini',
      noRelay: 'Informasi relay untuk npub ini tidak ditemukan',
      decodeFailed: 'Gagal mendekode alamat',
    },
  },
}
