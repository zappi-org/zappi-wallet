export default {
  // Common
  common: {
    cancel: 'Cancel',
    confirm: 'Confirm',
    close: 'Close',
    back: 'Back',
    save: 'Save',
    edit: 'Edit',
    delete: 'Delete',
    add: 'Add',
    copy: 'Copy',
    copied: 'Copied',
    loading: 'Loading...',
    retry: 'Retry',
    send: 'Send',
    receive: 'Receive',
    balance: 'Balance',
    amount: 'Amount',
    offlineRequired: 'Internet connection required',
    paste: 'Paste',
    change: 'Change',
    search: 'Search',
    reset: 'Reset',
  },

  // Lock Screen
  lock: {
    enterPin: 'Enter your PIN to unlock',
    wrongPin: 'Wrong PIN. ({{remaining}} attempts left)',
    lockedOut: '{{attempts}} failed attempts. Try again in {{minutes}} minutes.',
    tryAgainIn: 'Try again in {{time}}',
    faceIdUnlock: 'Unlock with Face ID',
    errorOccurred: 'An error occurred.',
    biometricFailed: 'Biometric authentication failed. Please enter your PIN.',
  },

  // Onboarding
  onboarding: {
    // Welcome
    appName: 'Zappi',
    tagline: 'Bitcoin payments made easy and fast',
    createWallet: 'Create New Wallet',
    securePrivateFast: 'Secure • Private • Fast',
    invitePlaceholder: 'Invite code',
    inviteInvalidCount: 'Invalid invite code ({{current}}/{{max}})',
    inviteLocked: 'Too many attempts. Try again in 5 minutes.',

    // Mnemonic
    secretRecoveryKey: 'Secret Recovery Key',
    mnemonicWarning: 'This is the only way to recover your wallet.\nWrite the words down in order and keep them safe.',
    copyToClipboard: 'Copy',
    regenerateMnemonic: 'Generate new key',
    mnemonicSavedConfirm: 'I have written them down in order',
    recordComplete: 'Next',
    invalidMnemonic: 'Invalid recovery key. Please check your words and try again.',
    backupConfirmRequired: 'Please confirm you have written down your recovery key.',

    // PIN
    enterNewPin: 'Set a 6-digit PIN',
    reenterPin: 'Re-enter your PIN',
    pinMismatch: 'PINs do not match',
    pinDigitsEntered: '{{count}} of {{total}} PIN digits entered',

    // Processing
    creatingWallet: 'Creating Wallet',
    creatingWalletDesc: 'Creating your new wallet...',
    pleaseWait: 'Please wait',

    // Complete
    walletSetupFailed: 'Wallet setup failed. Please try again.',
  },

  // Home Screen
  home: {
    showBalance: 'Show balance',
    hideBalance: 'Hide balance',
    addFirstMint: 'Add your first mint',
    recentTransactions: 'Recent',
    noTransactions: 'No transactions yet',
    seeAll: 'History',
  },

  // Action Buttons
  actions: {
    analytics: 'Analytics',
  },

  support: {
    title: 'Support history',
    heroTitle: 'How can we help?',
    unavailableTitle: 'Support is not configured',
    unavailableDescription: 'Customer support is unavailable in this build. Please contact the Zappi team through the official channel.',
    connectionFailed: 'Could not connect to support',
    tryAgainLater: 'Please try again later.',
    composePageTitle: 'Contact us',
    requestTitleLabel: 'Title',
    requestBodyLabel: 'Message',
    categoryLabel: 'Type',
    categories: {
      // active (handoff)
      transfer: 'Send / receive',
      ecash: 'Ecash',
      fee: 'Fees',
      security: 'Security / backup',
      other: 'Other',
      // legacy
      general: 'General',
      technical: 'Technical',
      billing: 'Billing',
      // idea
      idea_ux: 'UI / UX',
      idea_feature: 'New feature',
      idea_perf: 'Performance / stability',
      idea_other: 'Other',
    },
    createTicket: 'Submit',
    submittingTicket: 'Submitting request...',
    createFailed: 'Failed to send request',
    sendFailed: 'Failed to send message',
    unreadBadge: 'NEW',
    noTickets: 'No request history.',
    replyPlaceholder: 'Write a follow-up message',
    sendMessage: 'Send message',
    teamName: 'Zappi team',
    attachFile: 'Attach file',
    removeAttachment: 'Remove attachment',
    attachmentLimit: 'You can attach up to {{count}} files.',
    attachmentTooLarge: 'Files must be {{size}} or smaller.',
    attachmentMetadataOnly: 'Loading file info',
    downloadAttachment: 'Download',
    replyToast: 'A reply was added to "{{title}}".',
    leaveTicket: 'Leave',
    deleteTicket: 'Delete request history',
    deleteTitle: 'Leave this request?',
    deleted: 'Left request.',
    deleteFailed: 'Failed to leave request',
    // CS system v2 (handoff)
    searchPlaceholder: 'Search by keyword',
    csStatus: {
      received: 'Received',
      progress: 'In progress',
      answered: 'Answered',
    },
    userBubbleLabel: 'My request',
    helpHomeSubtitle: 'Ask us anything, anytime.',
    faqTitle: 'Frequently asked',
    faqSeeAll: 'See all',
    faq: {
      q1: 'What is a mint?',
      a1: 'A mint is like a bank on the internet. Mints operate Bitcoin payment infrastructure such as Lightning, handling payments, ecash issuance, and redemption. Unlike traditional custody models, Cashu mints make it extremely difficult to trace user transactions.',
      q2: 'Lightning payment failed',
      a2: 'Lightning payments can fail for various reasons. The routing path to the recipient may not be found, or the payment may fail if there are too many intermediate hops between the sender and receiver. If Lightning payments keep failing, it\'s a good idea to ask the mint to check their setup.',
      q3: 'Ecash token did not register',
      a3: 'A token may fail to register if it has already been spent or if an error occurred during token creation. In this case, the person who created the ecash can manually recover it using the balance verification feature and create a new token. Registration may also fail if the ecash amount is smaller than the receive fee. We plan to add a "receive later" feature to batch and register tokens that couldn\'t be received.',
      q4: 'How are fees calculated?',
      a4: 'Routing fees are a toll paid as your Lightning payment travels through multiple nodes. They vary depending on the path to the destination and cannot be set by the mint. Think of them as a natural cost of using fast, convenient Bitcoin payment infrastructure.\n\nSwap fees are a service charge set by the mint for stable infrastructure operation. They increase slightly as the number of proofs grows, but since payments typically split into 4–5 proofs, the effective fee usually stays well below 0.03%. Running privacy-preserving payment infrastructure involves real costs like server expenses and Lightning node liquidity management.\n\nNote that fees are based on the number of proofs rather than the amount sent, so small payments may feel relatively more expensive. For more details on the fee structure, check NUT-04.',
      q5: 'Will I lose my balance if I delete the app or lose my phone?',
      a5: 'Yes, which is why backing up your seed phrase is critical. Unlike a bank where a central server holds your balance, in a Cashu wallet the tokens on your device are your balance. If you delete the app or lose your device, the tokens inside are gone too. Most Cashu wallets provide a seed phrase that allows you to deterministically recover your tokens. Always keep your seed phrase in a safe place.',
      q6: 'How is this different from traditional custody?',
      a6: 'Traditional Lightning custody services typically manage funds using a "balance" model — your balance is recorded on a server, making it easy for the operator to track transaction history and leaving your privacy vulnerable. It\'s also relatively easy to freeze funds or censor transactions.\n\nCashu works differently, using a "token" model. The mint only issues tokens and verifies whether they\'ve been spent — it has no way to know who holds which tokens or where they were sent. This protects privacy and makes individual censorship practically impossible. While it is still a custody model, it represents a significant step forward in terms of privacy.',
    },
    actions: {
      composeInquiry: {
        title: 'Start a new request',
        subtitle: 'Our team will reply directly',
      },
      inquiryList: {
        title: 'View my requests',
        subtitle: '{{count}} request(s)',
        subtitleWithUnread: '{{count}} total · {{unread}} new repl(ies)',
      },
      composeIdea: {
        title: 'Suggest an idea',
        subtitle: 'Share your thoughts with the Zappi team',
      },
      ideaList: {
        title: 'View my ideas',
        subtitle: '{{count}} sent idea(s)',
        empty: 'No ideas sent yet',
      },
    },
    composeInquirySubtitle: 'Tell us in detail and our team will reply as soon as possible.',
    composeIdeaSubtitle: 'What could be better? The Zappi team will read it carefully.',
    titlePlaceholderInquiry: 'Briefly describe the issue',
    titlePlaceholderIdea: 'Summarize in one line',
    bodyPlaceholderInquiry: 'Add details. Including related data or screenshots increases the chance of a quick resolution.',
    bodyPlaceholderIdea: 'Tell us when you felt the gap and how it could be improved.',
    bodyCounter: '{{count}} / 2000',
    securityNoticeTitle: 'Never share your recovery phrase or PIN.',
    securityNoticeBody: 'Zappi will never ask for your private key information under any circumstance.',
    attachmentLabel: 'Attachments',
    attachmentEncryptedNote: 'Everything is encrypted and sent securely.',
    submitInquiry: 'Send request',
    submitIdea: 'Send idea',
    inquiryListTitle: 'My requests',
    inquiryListSubtitle: '{{count}} open request(s).',
    inquiryListEmpty: 'No requests yet.',
    fabNewInquiry: 'New',
    fabNewIdea: 'New',
    threadFooterInquiry: 'Replies stay in the same thread',
    threadFooterIdea: 'Keep the conversation going about your idea',
    detailMetadata: 'Received {{date}}',
    ideaDetailMetadata: 'Sent {{date}}',
    ideaListTitle: 'My ideas',
    ideaListSubtitle: '{{count}} sent idea(s).',
    ideaListEmpty: 'No ideas sent yet.',
    ideaBadge: 'Idea',
    proposalLabel: 'Idea',
    composeIdeaPageTitle: 'Suggest an idea',
    ideaReplyPlaceholder: 'Share more thoughts',
    viewAttachment: 'View',
    openingAttachment: 'Opening',
    openInNewTab: 'Open in new tab',
    previewFailed: 'Could not open preview',
    threadStatusEvent: {
      open: 'Request reopened',
      in_progress: 'Support team is preparing a reply',
      resolved: 'This request has been resolved',
      closed: 'This request has been closed',
    },
  },

  // Settings
  settings: {
    title: 'Settings',

    // Profile
    profile: 'Profile',
    myAddress: 'My address',
    myAddressDesc: 'View your Lightning and Nostr addresses',
    profileDesc: 'Nostr, Lightning Address, Analytics',
    profileDescHiddenLightning: 'Nostr, Analytics',
    customerSupport: 'Customer support',
    customerSupportDesc: 'Requests · FAQ · ideas',
    lightningAddress: 'Lightning Address',
    registerLightningAddress: 'Register',
    registeringLightningAddress: 'Registering...',
    lightningAddressRegistered: 'Lightning Address registered',
    lightningAddressRegistrationFailed: 'Failed to register Lightning Address',
    mintChanged: 'Mint changed',
    mintChangeFailed: 'Could not change mint',
    changeUsername: 'Change Lightning/Nostr Address',
    currentAddress: 'Current Address',
    newUsername: 'New Username',
    usernameAvailable: 'Available',
    usernameTaken: 'Already taken',
    usernameInvalid: '3-20 chars, lowercase and digits only',
    usernameLabel: 'User Address',
    usernameSameAddress: 'Already your current address',
    changeFee: 'Change fee',
    insufficientBalance: 'Insufficient balance',
    usernameChanged: 'Username changed',
    usernameChangeFailed: 'Failed to change username',
    changingUsername: 'Changing...',
    changeConfirmTitle: 'Confirm change',
    newAddressLabel: 'New user address',
    successAddressLabel: 'New address',
    changeDone: 'Your change is complete',
    changeIrreversible: 'This change cannot be refunded. Please decide carefully.',
    pay: 'Pay',
    paymentMint: 'Payment Mint',
    additionalFeeWarning: 'A small additional fee may apply when paying from this mint',
    swapFee: 'fee',
    paymentFailed: 'Payment failed. Please select a different mint',
    noPayableMint: 'No mint has sufficient balance to cover the change fee',
    swapRequiredBody: '{{amount}} sats required on this mint. Swap from another mint to continue.',
    mintShortBadge: '{{amount}} short',
    mintShortReason: 'This mint cannot cover the fee ({{amount}} short). Select another mint.',

    // Security
    security: 'Security',
    securityDesc: 'PIN, Face ID, Auto Lock',
    autoLock: 'Auto Lock',
    autoLockDescription: 'Locks automatically after 5 minutes of inactivity',
    faceIdTouchId: 'Face ID / Touch ID',
    changePin: 'Change PIN',

    // Wallet Management
    walletManagement: 'Wallet Management',
    walletManagementDesc: 'Mints, Relays, Balance, Recovery Phrase',
    manageMints: 'Manage Mints',
    manageRelays: 'Manage Relays',
    mnemonicBackup: 'View Recovery Phrase',

    // TLS Test

    // Logout
    logout: 'Logout',
    version: 'Zappi v{{version}}',

    updateAvailable: 'Update available',
    checkForUpdates: 'Check for updates',
    updateChecking: 'Checking for updates',
    updateInstalling: 'Installing the new version',
    updateCurrent: 'You are up to date',
    updateCheckUnavailable: 'Update checks are not available here',
    updateCheckFailed: 'Could not check for updates',

    // Mints
    addMint: 'Add Mint',

    // Relays
    relayPlaceholder: 'relay.example.com',
    relayExists: 'Relay already exists',
    relayConnectionFailed: 'Could not connect to relay. Check the URL.',
    maxRelaysReached: 'Maximum of {{max}} relays allowed',
    relayDeleteRequired: 'Delete existing relays to add more.',
    nostrRelay: 'Nostr Relay',
    addRelay: 'Add Relay',
    deleteRelay: 'Delete Relay',
    confirmDeleteRelay: 'Delete this relay?',
    minRelaysRequired: 'At least {{min}} relays are required',
    minMintsRequired: 'At least {{min}} mints are required',

    // PIN Change
    currentPinLabel: 'Enter current PIN',
    newPinLabel: 'Enter new PIN (6 digits)',
    confirmPinLabel: 'Confirm new PIN',
    pinChangeError: 'PINs do not match.',
    wrongCurrentPin: 'Current PIN is incorrect.',

    // Mnemonic Backup
    enterPinLabel: 'Enter PIN',
    wrongPin: 'Wrong PIN.',
    mnemonicWarning: 'Keep this recovery phrase safe. Never share it with anyone.',

    // Logout
    logoutWarning: 'All data will be deleted. Have you backed up your recovery phrase?',

    // Token Restore
    restoreDescription: 'Search for and restore unused tokens from each mint.',
    currentWalletRecovery: 'Check Current Wallet Balance',
    externalMnemonicRecovery: 'Import Ecash from Another Recovery Phrase',
    externalMnemonicRecoveryWarning: 'The recovery phrase you enter is not saved. Only ecash found in registered mints will be moved into this wallet.',
    externalMnemonicPlaceholder: 'Enter the recovery phrase to scan',
    externalMnemonicRequired: 'Enter a recovery phrase.',
    externalMnemonicWordCountRequired: 'Enter exactly 12 recovery phrase words.',
    fullResync: 'Re-sync Relay History',
    fullResyncConfirm: 'Re-download the entire payment history from relays? This may take a while.',
    fullResyncDone: 'Re-sync complete.',
    fullResyncFailed: 'Re-sync failed. Please try again.',
    diagnostics: 'Diagnostics',
    diagnosticsDescription: 'Local network counters for troubleshooting. Nothing is sent anywhere — copy and share manually if support asks.',
    diagnosticsRefresh: 'Refresh',
    diagnosticsCopy: 'Copy',
    diagnosticsCopied: 'Copied',
    diagnosticsCopyFailed: 'Copy failed',
    diagnosticsKsNote: 'Switch changes apply from the next unlock.',
    registeredMints: 'Registered mints: {{count}}',
    startVerification: 'Start Verification',
    startRecovery: 'Start Recovery',
    verifying: 'Verifying balance...',
    recoveringLightning: 'Recovering pending Lightning payments...',
    noMissingBalance: 'Verification complete. No missing balance.',
    recoveredAmount: '{{unit}} {{amount}} recovered!',
    noRecoverableEcash: 'No recoverable ecash found.',
    verificationError: 'An error occurred during verification.',
    noMintsRegistered: 'No mints registered.',

    // Passkey
    passkeyDescription: 'Enter your PIN to register biometric authentication',
    register: 'Register',
    passkeyRegisterFailed: 'Could not register a passkey. Check that a passkey provider is enabled and try again.',
    passkeyPRFNotSupported: 'The selected passkey provider does not support the secure encryption (PRF) this wallet requires.',
    passkeyRemoveDescription: 'Enter your PIN to remove biometric authentication',
    remove: 'Remove',

    // Mint Delete
    deleteMint: 'Delete Mint',
    mintHasBalance: 'This mint has a balance of <bold>{{formattedBalance}}</bold>.',
    deleteWarning: 'Deleting will make the balance inaccessible.',
    confirmDeleteMint: 'Delete this mint?',
    primary: 'Primary',
    dragToReorder: 'Drag to reorder',
    reorderHint: 'Drag the handle to reorder. Keyboard: focus the handle and press Up / Down.',

    // Preferences
    preferences: 'Preferences',
    preferencesDesc: 'Language, Unit, Currency, Privacy',

    // Language
    language: 'Language',

    // Unit Display
    unitDisplay: 'Unit Display',

    // Fiat Currency
    fiatCurrency: 'Currency',
    showFiatConversion: 'Show Fiat Price',

    // POS Management
    posManagement: 'POS Management',
    addPosDevice: 'Add POS Device',
    noPosDevices: 'No POS devices registered',
    posProvisioningTitle: 'POS Provisioning',
    posProvisioningDescription: 'Scan this QR code from the POS device to complete setup.',
    posDeviceLabel: 'Device Name',
    posDeviceLabelPlaceholder: 'e.g., Counter 1',
    posNoLightningAddress: 'Set up a Lightning Address first to provision POS devices.',
    posProvisioningDone: 'POS device provisioned successfully.',
    posDeviceRemove: 'Remove Device',
    posDeviceRemoveWarning: 'This POS device will no longer be able to accept payments. Remove?',

    // Privacy
    privacy: 'Privacy',
    senderPrivacyMode: 'Sender Privacy Mode',
    senderPrivacyModeDescription: 'Prefer routes where the mint cannot link sender and receiver, even if fees are higher',

    // Push notifications
    pushNotifications: 'Notifications',
    pushNotificationsDescription: 'Show a notification when a payment arrives while the app is closed',
    pushNotificationsDenied: 'Notification permission is blocked. Allow notifications in your browser settings.',
    pushNotificationsFailed: 'Could not turn on push notifications. Check your connection and try again.',
    pushNotificationsUnsupported: 'Push notifications are not supported on this device or browser.',
    pushNotificationsOn: 'Background notifications enabled',
    pushNotificationsTest: 'Send test notification',
    pushNotificationsTestBody: 'Test notification',
    hideNotificationInForeground: 'Hide notifications while using the app',
    hideNotificationInForegroundDescription: 'Only show push notifications when the app is in the background',
    pushNotificationsRelayNote: 'Push subscriptions follow your relay settings',

    // Descriptions
  },

  // Push notification observer summaries (replace the generic wake hint)
  push: {
    hint: 'New notification',
  },

  // Add Mint Screen
  addMint: {
    title: 'Add Mint',
    urlPlaceholder: 'https://mint.example.com',
    worldwide: 'Worldwide Mints',
    transactions: '{{count}} transactions',
    alreadyAdded: 'Mint already added.',
    addFailed: 'Failed to add mint.',
    validating: 'Validating mint...',
    adding: 'Adding mint...',
    restoring: 'Checking for tokens to restore...',
    loading: 'Loading mint list...',
    loadError: 'Could not load mint list.',
    recoveredTokens: '{{amount}} recovered!',
    hasBeenAdded: ' has been added.',
    confirmTitle: 'Add this mint?',
    confirmAdd: 'Add',
  },

  // Scanner
  scanner: {
    title: 'Scan',
    paste: 'Paste',
    loadFromPhoto: 'Photos',
    unrecognizedFormat: 'Unrecognized format',
    invalidToken: 'Invalid ecash',
    cameraPermission: 'Camera permission required',
    cameraNotFound: 'Camera not found',
    cameraStartFailed: 'Failed to start camera',
    cameraPreparing: 'Preparing camera...',
    multipartScanning: 'Scanning multipart QR...',
    enableCameraPermission: 'Please enable camera permission in settings',
    noQrFound: 'No QR code found',
  },

  // Payment Screens
  payment: {
    // Common
    selectMint: 'Select Mint',
    selectThisMint: 'Select This Mint',
    insufficientBalance: 'Insufficient Balance',
    maxAmount: 'Max: {{amount}}',

    // Lightning Send
    send: 'Send',
    sendFailed: 'Send failed',
    cannotSend: 'Cannot send to this destination',

    // Lightning Receive

    // Ecash Send

    // Ecash Receive

    // Token Receive

    // Amount Input

    // Zap

    // Nostr DM

    // Token Receive (additional)

    // Lightning Receive (additional)
    createInvoiceFailed: 'Invoice creation failed',

    // Receive Screen
  },

  // Amount Action Screen
  amountAction: {
    title: 'Select Action',
    send: 'Send',
    receive: 'Receive',
  },

  // Transfer Screen
  transfer: {
    title: 'Move Balance',
    from: 'From Mint',
    to: 'To Mint',
    swap: 'Transfer',
    swapping: 'Transferring...',
    swapFailed: 'Transfer failed',
    sameMintsError: 'Cannot transfer to the same mint',
    transferAll: 'All',
    quoting: 'Getting quote...',
    melting: 'Withdrawing...',
    minting: 'Depositing...',
    transferComplete: 'Transfer complete!',
  },

  // History Screen
  history: {
    lightning: 'Lightning',
    ecash: 'eCash',
    title: 'Transaction History',
    noTransactions: 'No transactions yet',
    all: 'All',
    pending: 'Pending',
    today: 'Today',
    yesterday: 'Yesterday',
    anchor: {
      today: '{{weekday}} · Today',
      yesterday: '{{weekday}} · Yesterday',
      monthSameYear: 'Month',
      monthOtherYear: '{{year}}.{{month02}}',
    },
    timeAt: '{{time}}',
    dayWithTime: '{{day}}, {{time}}',
    endOfList: "You're all caught up.",

    // Transaction Types
    nutzap: 'NutZap',
    swap: 'Swap',

    // Status
    completed: 'Completed',
    pendingStatus: 'Processing',
    failedStatus: 'Failed',
    reclaimed: 'Reclaimed',

    // Row title = the act (means moved to the subtitle)
    received: 'Received',
    sent: 'Sent',
    receiving: 'Receiving',
    sending: 'Sending',
    swapSent: 'Transferred out',
    swapReceived: 'Transferred in',

    // Redesigned history screen
    income: 'Income',
    expense: 'Expense',
    filterType: 'Type',
    searchPlaceholder: 'Search',
    noTransactionsDesc: 'Transactions will appear here',
    period1w: '1W',
    period1m: '1M',
    period3m: '3M',
    periodAll: 'All',
    dateFilter: 'Date Filter',
    mintFilter: 'Mint Filter',
    allMints: 'All Mints',
    mintCount: '{{count}} Mints',

    // Export
    export: 'Export',
    exportSuccess: 'File saved successfully',
    exportEmpty: 'No transactions to export',
    exportFileName: 'transactions',
    exportCsvDesc: 'Opens in Excel, Numbers, Google Sheets',
    exportCount: '{{count}} transactions',
    exportDownload: 'Download',
  },

  // Transaction Detail Screen
  txDetail: {
    recordMissing: 'Transaction record not found',
    state: {
      created: 'Created',
      waiting: 'Waiting',
      used: 'Used',
      reclaimed: 'Reclaimed',
      sent: 'Sent',
      awaitingReceipt: 'Awaiting receipt',
      confirmed: 'Confirmed',
      requested: 'Requested',
      received: 'Received',
      registered: 'Redeemed',
      swapStart: 'Swap started',
      swapDone: 'Swap done',
      completed: 'Completed',
      failed: 'Failed',
      notePending: 'Not redeemed yet · you can reclaim anytime',
      noteClaimed: 'Redeemed by the recipient — all done',
      noteReclaimed: 'Returned to your balance before it was used',
      noteInTransit: 'Confirming settlement',
    },
    share: 'Share',
    viewRawToken: 'View raw token',
    reclaimWithFee: 'Reclaim (receive fee: {{fee}})',
    reclaimQuoting: 'Checking fee',
    time: 'Time',
    type: 'Type',
    mint: 'Mint',
    source: 'Source',
    memo: 'Memo',
    failureReason: 'Failure Reason',
    fee: 'Fee',
    destination: 'Destination',
    preimage: 'Payment Proof',
    bolt11: 'Invoice',
    quoteId: 'Quote ID',
    fromMint: 'From Mint',
    toMint: 'To Mint',
    txId: 'Transaction ID',
    details: 'Details',

    'source.zappi-pos': 'Zappi POS',
    'source.zappi-kiosk': 'Zappi Kiosk',
    'source.zappi-api': 'Zappi API',
    'source.zappi-link': 'Zappi Link',
    'source.wallet': 'Wallet',
    'source.unknown': 'External',
    reclaimSuccess: 'eCash reclaimed successfully',
    reclaimFailed: 'Failed to reclaim eCash',
    consumedByRecipient: 'Recipient has already claimed this eCash',
    sentToken: 'Sent eCash',
    delete: 'Delete',
    deleteConfirm: 'Delete this transaction record?',
    deleteWarning: 'This cannot be undone.',

    // Context sentences
    reclaimAction: 'Reclaim eCash',

    // Section titles
    txInfo: 'Transaction info',
    orderTotal: 'Total',

  },

  // Analytics Screen
  analytics: {
    title: 'Analytics',
    overview: 'Overview',
    totalReceived: 'Total Received',
    totalSent: 'Total Sent',
    thisWeek: 'This Week',
    thisMonth: 'This Month',
    noData: 'No data available',
  },

  // Notifications Screen
  notifications: {
    title: 'Notifications',
    noNotifications: 'No notifications',
    markAllRead: 'Mark all as read',
    clearAll: 'Clear all',
    allCaughtUp: "You're all caught up!",
    endOfNotifications: 'End of notifications',
    paymentReceived: 'Payment Received',
    paymentSent: 'Payment Sent',
    tokenReceived: 'Token received',
    youReceived: 'You received {{amount}}',
    youSent: 'You sent {{amount}}',
    justNow: 'Just now',
    minAgo: '{{count}} min ago',
    hourAgo: '{{count}} hour ago',
    hoursAgo: '{{count}} hours ago',
    dayAgo: '{{count}} day ago',
    daysAgo: '{{count}} days ago',
  },

  // PWA Install
  pwa: {
    tagline: 'Bitcoin payments made easy and fast',
    installRequired: 'App installation required',
    installRequiredDesc: 'ZAPPI needs to be installed as a PWA app.\nIt works offline and provides a faster experience.',
    showInstallInstructions: 'Show install instructions',
    iosShareButton: 'Tap Safari share button at bottom',
    iosFindIcon: 'Find this icon',
    iosAddToHome: 'Select "Add to Home Screen"',
    iosScrollFind: 'Scroll to find it',
    iosAddComplete: 'Tap "Add" to complete',
    androidOpenMenu: 'Open browser menu',
    androidMenuIcon: 'Three dots icon at top right',
    androidInstallApp: 'Select "Install app" or "Add to Home Screen"',
    androidFindInMenu: 'Find in menu',
    androidTapInstall: 'Tap "Install" to complete',
    desktopClickIcon: 'Click install icon in address bar',
    desktopOrMenu: 'Or "Install app" from menu',
    desktopClickInstall: 'Click "Install" to complete',
    desktopBrowserSupport: 'Supported in Chrome, Edge, Safari and most browsers.',
    afterInstall: 'After installation, tap ZAPPI icon on home screen to launch.',
    devBypass: '(Dev mode) Continue without PWA',
    desktopBrowser: 'Desktop Browser',
    guard: {
      subtitle: 'Bitcoin eCash Wallet',
      installTitle: 'Install to Home Screen',
      installReason: 'App installation is required for secure payments',
      installButton: 'Install App',
      devSkip: 'Skip install (dev only)',
      ios: {
        title: 'In Safari',
        step1: 'Tap the Share button at the bottom',
        step2: 'Select "Add to Home Screen"',
        step3: 'Tap "Add" in the top right',
      },
      android: {
        title: 'In Chrome',
        step1: 'Tap the menu icon in the top right',
        step2: 'Select "Install app" or "Add to Home screen"',
      },
      desktopSafari: {
        title: 'In Safari',
        step1: 'Go to Menu Bar > "File"',
        step2: 'Select "Add to Dock..."',
        footnote: 'Or Share > Add to Dock (Sonoma+)',
      },
      desktopEdge: {
        title: 'In Edge',
        step1: 'Click the ... menu in the top right',
        step2: '"Apps" > "Install this site as an app"',
      },
      desktopChrome: {
        title: 'In Chrome',
        step1: 'Click the menu icon in the top right',
        step2: '"Save and share" > "Install page as app"',
        footnote: 'Or click the install icon in the address bar',
      },
    },
  },

  // Errors
  errors: {
    generic: 'An error occurred.',
    network: 'Check your network connection.',
    timeout: 'Request timed out.',
    unauthorized: 'Authentication required.',
    notFound: 'Not found.',
    serverError: 'Server error occurred.',
    clipboardError: 'Cannot read clipboard.',
    invalidMnemonic: 'Invalid recovery phrase',
    invalidPassword: 'Incorrect password',
    noWallet: 'Wallet not found',
    createWalletFailed: 'Failed to create wallet',
    unlockFailed: 'Failed to unlock',
    changePasswordFailed: 'Failed to change password',
    getMnemonicFailed: 'Failed to retrieve recovery phrase',
    verifyFailed: 'Authentication failed',
    encryptionFailed: 'Encryption failed',
    decryptionFailed: 'Decryption failed',
    securityError: 'A security error occurred',
    tokenSpent: 'Token has already been spent',
    insufficientBalance: 'Insufficient balance (need: {{required}}  have: {{available}})',
    insufficientBalanceUnknown: 'Your balance is insufficient after fees',
    insufficientBalanceForFee: 'Insufficient balance (need: {{required}} + fee  have: {{available}})',
    mintConnection: 'Cannot connect to {{mint}}',
    keysetSyncFailed: 'Failed to download mint keyset keys',
    mintError: 'An error occurred at the mint',
    invalidToken: 'Invalid token',
    invalidProof: 'Could not process the transfer. Please try again later.',
    quoteNotFound: 'Could not process the payment request. Please try again.',
    quoteExpired: 'Payment request has expired. Please try again.',
    p2pkUnlockFailed: 'Failed to unlock P2PK token',
    invalidInvoice: 'Invalid Lightning invoice',
    invoiceExpired: 'Lightning invoice has expired',
    lightningRouting: 'Could not find a Lightning payment route',
    lightningPayment: 'Lightning payment failed',
    zappiLinkRegistrationFailed: 'Failed to register Lightning Address',
    zappiLinkNotFound: 'Lightning Address not found',
    zappiLinkApiError: 'Cannot connect to Zappi Link service',
    relayConnection: 'Cannot connect to relay',
    eventPublishFailed: 'Failed to publish event',
    eventNotFound: 'Event not found',
    messageDecryptionFailed: 'Failed to decrypt message',
    nip05LookupFailed: 'NIP-05 lookup failed',
    invalidSignature: 'Invalid signature',
    networkError: 'A network error occurred',
    timeoutError: 'Request timed out',
    unknownError: 'An unknown error occurred',
    swapDelayedWithReason: 'Still arriving — the mint is holding the balance and recovery will finish it.',
    swapFailedWithReason: 'Failed to move balance: {{reason}}',
    adapterNotFound: 'No payment method available for this operation',
    serviceNotReady: 'Service is starting up — try again in a moment.',
    invalidDestination: 'Unrecognized destination address',
    paymentDeliveryFailed: 'Could not reach the recipient — the payment was not sent',
    unrecognizedInput: 'Unrecognized input format',
    lnurlParseFailed: 'Could not process this LNURL',
    transferStateInvalid: 'This transfer can no longer be processed',
    receiveRequestInvalid: 'Invalid receive request',
    supportTicketResolved: 'This support ticket is already resolved',
  },

  // Redirect
  redirect: {
    toReceive: 'Switching to Receive',
  },

  // Toast Messages
  toast: {
    copied: 'Copied to clipboard',
    shared: 'Shared',
    copyFailed: 'Could not copy',
    ecashReceivedFromSync: '{{count}} Ecash payment(s) received ({{amount}})',
    lightningReceived: '{{unit}} {{amount}} Lightning payment arrived',
    swapOffline: 'Cannot swap while offline',
    balanceLoadFailed: 'Failed to load balance',
    paymentCompleted: '{{amount}} payment completed',
    paymentCompletedWithFee: '{{amount}} payment completed (fee: {{fee}})',
    swapCompleted: '{{amount}} swapped (fee: {{fee}})',
    recoveryCompleted: '{{recovered}} recovered ({{failed}} failed)',
      ecashTokenReceived: '{{amount}} Ecash token received',
      ecashTokenReceivedWithFee: '{{amount}} Ecash token received (fee: {{fee}})',
      requestFulfilled: 'Ecash payment {{amount}} received',
    noMintsRegistered: 'No mints registered',
    noReachableMints: 'No reachable mints',
    mintSwitched: 'Switched to mint: {{name}}',
    onlineRestored: 'Back online',
    offlineStatus: 'You are offline',
    transferSettled: 'Transfer completed',
    transferReclaimed: 'Transfer reclaimed',
    transferInterrupted: 'An interrupted transfer was marked as failed',
    transferFailed: 'Transfer failed',
    tokenClaimed: '{{amount}} ecash was claimed',
    tokenClaimedWithMemo: '{{amount}} ecash was claimed · {{memo}}',
  },

  // Mint Details
  mintDetails: {
    description: 'Description',
    motd: 'Announcement',
    supportedNuts: 'Supported NUTs',
    loadError: 'Could not fetch mint info.',
    deleteMint: 'Delete Mint',
  },

  // Send
  send: {
    title: 'Send',
    max: 'Max',
    next: 'Next',
    noOtherWallets: 'No other wallets',
    myWalletList: 'My mints',
    amountRequired: 'Please enter an amount',
    destination: {
      whoToSend: 'Who are you sending to?',
      placeholder: 'Address or invoice',
      unrecognized: 'Unrecognized address format',
      invalidCashuToken: 'Invalid Cashu token format',
      validationFailed: 'Unable to verify address',
      ecashInfoNotFound: 'Could not find ecash receiving information.',
      lookupFailed: 'Could not reach the network to look that up. Please try again.',
      noCommonMint: 'No shared mint is available for this recipient.',
      relayNotFound: 'Could not find relay information for this recipient.',
      selectedMintUnavailable: '{{mint}} is not supported by this recipient. You can send from one of the mints below.',
    },
    amount: {
      prompt: 'How much would you like to send?',
      fixedByInvoice: 'Amount fixed by the invoice',
    },
    direct: {
      cta: 'Hand over directly',
      confirmCta: 'Create',
      label: 'Direct transfer',
      createFailed: 'Failed to create token',
      noMint: 'No mint available',
      awaitingClaim: 'Completes once they receive it',
      claimed: 'Picked up',
    },
    tokenCreate: {
      toggleUnit: 'Toggle unit (current: {{current}})',
      tapToReveal: 'Tap to reveal',
      share: 'Share',
      reclaim: 'Reclaim',
      reclaiming: 'Reclaiming…',
      reclaimWithFee: 'Reclaim (receive fee {{fee}})',
    },
    confirm: {
      title: 'Confirm Send',
      question: 'Send <amt>{{amount}}</amt>\nto <b>{{recipient}}</b>?',
      requestQuestion: 'Send <amt>{{amount}}</amt>?',
      transferQuestion: 'Move <amt>{{amount}}</amt>\nto <b>{{target}}</b>?',
      createQuestion: 'Create <amt>{{amount}}</amt>\nas eCash?',
      sourceMint: 'Source Mint',
      memo: 'Memo',
      requestAmount: 'Request',
      estimatedFee: 'Estimated Fee',
      fee: 'Fee',
      feeChecking: 'Checking fee',
      feeUnavailableValue: 'Unavailable',
      feeUnavailable: 'Could not estimate the fee. Please try again.',
      retryFee: 'Try again',
      total: 'Total',
      send: 'Send',
      internalTransfer: 'Internal Transfer',
      paymentRequest: 'Payment request',
      insufficientWithTotal: 'Insufficient balance · {{total}} needed',
    },
    memo: {
      changeTitle: 'Change memo',
      placeholder: 'Add a memo',
      none: 'None',
    },
    sending: {
      title: 'Sending',
      networkDelay: 'This may take a moment depending on the network',
    },
    receipt: {
      title: 'Send Receipt',
      pendingTitle: 'Awaiting delivery',
      recipient: 'To',
    sending: 'Sending',
      settling: 'Confirming settlement',
      completed: 'Completed',
      kept: 'Saved to your transaction history',
    },
    complete: {
      title: 'Sent',
      confirm: 'Done',
    },
  },

  // Receive
  receive: {
    title: 'Receive',
    qr: {
      title: 'Receive',
      protocols: {
        unified: 'Unified',
        cashu: 'Cashu',
        lightning: 'Lightning',
      },
      share: 'Share',
    },
    token: {
      title: 'Token Confirmation',
      receiveMint: 'Receive Mint',
      receive: 'Receive',
      reject: 'Do not receive',
      netAmount: 'You receive',
    },
    untrusted: {
      title: 'Token Confirmation',
      unregistered: 'Unregistered mint',
      warningNeedConfirm: 'To receive {{amount}},\nconfirmation is needed.',
      addAndReceive: 'Add mint and receive',
      addAndReceiveSub: 'I trust this mint',
      reject: 'Do not receive',
      rejectSub: 'Do not accept this token',
    },
    amount: {
      prompt: 'How much do you want to request?',
      addMemo: 'Add memo',
    },
    request: {
      summary: 'Receive summary',
      expiresIn: 'Expires in {{seconds}}s',
      expiresAtTime: 'Expires at {{time}}',
      expired: 'This request expired',
      regenerate: 'Create a new one',
      makeAnother: 'Make another',
      exit: 'Done',
    },
    receipt: {
      title: 'RECEIVE RECEIPT',
      reclaimTitle: 'Reclaim receipt',
      // Names the paper, not the step — the state bar's own node says
      // "Awaiting receipt" on the same sheet.
      pendingTitle: 'Incoming payment',
      method: 'Method',
      methodLightning: 'Lightning',
      methodEcash: 'Ecash',
      toMint: 'To mint',
      memo: 'Memo',
      completed: 'Received',
      receiving: 'Confirming',
    },
    redeem: {
      title: 'Redeem a token',
      photo: 'From photos',
      paste: 'Paste',
      confirmSentence: 'Receive {{amount}}?',
    },
    tokenReceiveFeeTooHigh: 'After receive fees, there is no amount left to receive.',
  },

  myAddress: {
    title: 'My address',
    comingSoon: 'Coming soon',
    lightningTab: 'Lightning / NIP-05',
    nostrTab: 'Nostr pubkey',
    noAddress: 'No receive address yet',
    createAddress: 'Register',
    depositsToFallback: 'Payments arrive at your registered mint',
    addressLabel: 'Address',
    receiveMint: 'Receiving mint',
    npubLabel: 'NOSTR NPUB',
    nostrNotice: 'Nostr transfers currently work only between Zappi users. When you receive bitcoin via Nostr, the sender chooses the mint.',
  },

  // Mint Detail Screen
  mintDetail: {
    title: 'Manage Mint',
    pendingItems: 'Pending Items',
    pending: 'Pending',
    transactions: 'Transactions',
    ecashToken: 'Received Token',
    receiveRequest: 'Receive Request',
    sentToken: 'Unclaimed Token',
    expiresIn: 'Expires in {{time}}',
    noPendingItems: 'No pending items',
    duplicateName: 'This name is already in use',
    defaultName: 'Mint {{number}}',
    mintInfo: 'Mint Info',
    description: 'Description',
    mintUrl: 'Mint URL',
    version: 'Version',
    units: 'Supported Units',
    supportedProtocols: 'Supported Protocols',
    viewAll: 'View All',
    copy: 'Copy',
    copied: 'Copied',
    cardName: 'Card name',
    cardColor: 'Card color',
    cardDesign: 'Card design',
    cardDesignClassic: 'Classic',
    cardDesignModern: 'Modern',
    emptyAndDelete: 'Empty balance and delete mint',
    deleteMint: 'Delete Mint',
    deleteConfirmMessage: 'Are you sure you want to delete this mint?',
    balanceRemaining: '{{amount}} remaining in {{mint}}.\n\nYou can send the balance to another mint or to someone else.',
    emptyMint: 'Empty Mint',
    fillMint: 'Fill Mint',
    sendElsewhere: 'Send elsewhere',
    emptyAndDeleteBtn: 'Empty and Delete',
    forceDeleteBtn: 'Delete Anyway',
    forceDeleteDescription: 'Deleting {{mint}} now will abandon the remaining {{amount}} on that mint.\n\nThis cannot be undone.',
    swapping: 'Moving balance...',
    swapFailed: 'Failed to move balance. Please try again.',
    retry: 'Retry',
    mintDeleted: 'Mint has been deleted.',
    no: 'No',
    delete: 'Delete',
    pendingAll: 'Pending Items',
    tabRequest: 'Requests',
    tabToken: 'Tokens',
    filterType: 'Type',
    search: 'Search',
    pendingExpiry: 'Expiry',
    pendingExpired: 'Expired',
  },

  // Pending Item Actions
  pending: {
    redeemAction: 'Redeem Now',
    redeemSuccess: 'Token redeemed',
    redeemFailed: 'Failed to redeem',
    expiredRemoved: 'Expired request removed',
    reclaimAction: 'Reclaim Token',
    payment: 'Payment',
    unified: 'Unified',
    ecashRequest: 'Ecash Request',
    lightningInvoice: 'Lightning Invoice',
    quoteStatus: 'Status',
    redeemQuote: 'Redeem',
  },

  // Wallet storage error (blocking screen)
  walletStorageError: {
    retry: 'Retry',
    retrying: 'Retrying…',
    contact: 'Contact support',
    upgradeFailed: {
      title: 'Wallet storage couldn\'t be updated',
      body: 'Your funds are untouched and still stored on this device. Try again, or contact support if this keeps happening.',
    },
  },

  // Error Boundary
  error: {
    unexpectedTitle: 'Something went wrong',
    unexpectedMessage: 'The app encountered an unexpected error. Please reload to try again.',
    reload: 'Reload',
  },

  // Bottom Navigation
  // More tab (services + settings hub)
  more: {
    services: 'Services',
    settings: 'Settings',
  },

  nav: {
    wallet: 'Wallet',
    contacts: 'Contacts',
    settings: 'Settings',
    more: 'More',
  },

  // Token tab toolbar
  token: {
    time: {
      justNow: 'just now',
      minutesAgo: '{{count}} min ago',
      hoursAgo: '{{count}} hr ago',
      yesterday: 'yesterday',
      daysAgo: '{{count}} days ago',
    },
    pending: {
      timeLabel: 'Pending ecash · {{time}}',
    },
    reclaimable: {
      section: 'Reclaimable ({{count}})',
      reclaimAll: 'Reclaim all',
      actions: {
        reclaim: 'Reclaim',
        share: 'Share',
      },
      shareText: '{{memo}}: {{amount}}',
    },
    reclaim: {
      title: 'Reclaim',
      context: 'Reclaiming {{count}} ecash',
      summaryTotal: 'Total',
      summaryFee: 'Receive fee',
      summaryNet: 'You receive',
      confirm: 'Reclaim',
      success: 'Successfully reclaimed',
      failed: 'Failed to reclaim',
    },
    detail: {
      raw: {
        easterEgg: 'ZAPPI X CASHU',
      },
    },
  },

  // Token Register Flow
  tokenRegister: {
    receiving: 'Receiving…',
  },

  // Address Book / Contacts
  contacts: {
    title: 'Contacts',
    addContact: 'Add Contact',
    editContact: 'Edit Contact',
    deleteConfirm: 'Are you sure you want to delete this contact?',
    name: 'Name',
    namePlaceholder: 'Contact name',
    address: 'Address',
    addressPlaceholder: 'Lightning address, npub, etc.',
    nameRequired: 'Name is required',
    addressRequired: 'Address is required',
    emptyTitle: 'No contacts yet',
    emptyDescription: 'Save addresses to quickly send payments',
    noResults: 'No matching contacts',
    onlyLightningOrNpub: 'Only Lightning address, npub, or nprofile allowed',
    verificationFailed: 'Address verification failed',
    verify: {
      invalidFormat: 'Invalid address format',
      notReachable: 'Address not reachable',
      invalidNpub: 'Invalid npub or nprofile',
      noNutzapInfo: 'NutZap info not found for this npub',
      noMints: 'No mints registered for this npub',
      noRelay: 'No relay information found for this npub',
      decodeFailed: 'Failed to decode address',
    },
  },
}
