export default {
  // Common
  common: {
    cancel: 'キャンセル',
    confirm: '確認',
    close: '閉じる',
    back: '戻る',
    save: '保存',
    edit: '編集',
    delete: '削除',
    add: '追加',
    copy: 'コピー',
    copied: 'コピーしました',
    loading: '読み込み中...',
    retry: '再試行',
    send: '送金',
    receive: '受取',
    balance: '残高',
    amount: '金額',
    offlineRequired: 'インターネット接続が必要です',
    paste: '貼り付け',
    change: '変更',
    search: '検索',
    reset: 'リセット',
  },

  // Lock Screen
  lock: {
    enterPin: 'PINを入力してロックを解除',
    wrongPin: 'PINが間違っています。（残り{{remaining}}回）',
    lockedOut: '{{attempts}}回失敗しました。{{minutes}}分後に再試行してください。',
    tryAgainIn: '{{time}}後に再試行してください',
    faceIdUnlock: 'Face IDでロック解除',
    errorOccurred: 'エラーが発生しました。',
    biometricFailed: '生体認証に失敗しました。PINを入力してください。',
  },

  // Onboarding
  onboarding: {
    // Welcome
    appName: 'Zappi',
    tagline: 'Bitcoinの支払いを簡単・高速に',
    createWallet: '新規作成',
    securePrivateFast: '安全 • プライベート • 高速',
    invitePlaceholder: '招待コード',
    inviteInvalidCount: '無効な招待コードです ({{current}}/{{max}})',
    inviteLocked: '試行回数を超えました。5分後に再試行してください。',

    // Mnemonic
    secretRecoveryKey: '秘密のリカバリーキー',
    mnemonicWarning: 'ウォレットを復元する唯一の手段です。\n必ず順番通りに安全な場所に記録してください。',
    copyToClipboard: 'コピー',
    regenerateMnemonic: '別のキーを生成',
    mnemonicSavedConfirm: '順番通りに安全な場所に記録しました',
    recordComplete: '次へ',
    invalidMnemonic: '無効なリカバリーキーです。単語を確認してもう一度お試しください。',
    backupConfirmRequired: 'リカバリーキーを記録したことを確認してください。',

    // PIN
    enterNewPin: '6桁のPINを設定してください',
    reenterPin: 'PINを再入力してください',
    pinMismatch: 'PINが一致しません',
    pinDigitsEntered: 'PIN {{total}}桁のうち{{count}}桁入力済み',

    // Processing
    creatingWallet: 'ウォレット作成中',
    creatingWalletDesc: '新しいウォレットを作成しています...',
    pleaseWait: 'お待ちください',

    // Complete
    walletSetupFailed: 'ウォレットのセットアップに失敗しました。もう一度お試しください。',
  },

  // Home Screen
  home: {
    showBalance: '残高を表示',
    hideBalance: '残高を非表示',
    addFirstMint: '最初のミントを追加',
    recentTransactions: '取引履歴',
    noTransactions: '取引履歴がありません',
    seeAll: '取引履歴',
  },

  // Action Buttons
  actions: {
    analytics: '分析',
  },

  support: {
    title: 'お問い合わせ履歴',
    heroTitle: 'どのようなご用件ですか？',
    unavailableTitle: 'お問い合わせ機能が設定されていません',
    unavailableDescription: 'このビルドではお問い合わせ機能を利用できません。公式チャンネルからZappiチームへご連絡ください。',
    connectionFailed: 'お問い合わせチャンネルに接続できませんでした',
    tryAgainLater: 'しばらくしてからもう一度お試しください。',
    composePageTitle: 'お問い合わせ',
    requestTitleLabel: 'タイトル',
    requestBodyLabel: '内容',
    categoryLabel: '種類',
    categories: {
      transfer: '送金・受け取り',
      ecash: 'イーキャッシュ',
      fee: '手数料',
      security: 'セキュリティ / バックアップ',
      other: 'その他',
      general: '一般',
      technical: '技術',
      billing: '請求',
      idea_ux: 'UI / UX',
      idea_feature: '新機能',
      idea_perf: 'パフォーマンス / 安定性',
      idea_other: 'その他',
    },
    createTicket: '送信',
    submittingTicket: 'お問い合わせを送信しています...',
    createFailed: 'お問い合わせを送信できませんでした',
    sendFailed: 'メッセージを送信できませんでした',
    unreadBadge: 'NEW',
    noTickets: 'お問い合わせ履歴はありません。',
    replyPlaceholder: '追加のメッセージを入力',
    sendMessage: 'メッセージを送信',
    teamName: 'Zappiチーム',
    attachFile: 'ファイルを添付',
    removeAttachment: '添付ファイルを削除',
    attachmentLimit: 'ファイルは最大{{count}}件まで添付できます。',
    attachmentTooLarge: 'ファイルは{{size}}以下にしてください。',
    attachmentMetadataOnly: 'ファイル情報を読み込み中',
    downloadAttachment: 'ダウンロード',
    replyToast: '「{{title}}」に回答が届きました。',
    leaveTicket: '退出',
    deleteTicket: 'お問い合わせ履歴を削除',
    deleteTitle: 'このお問い合わせから退出しますか？',
    deleted: 'お問い合わせから退出しました。',
    deleteFailed: 'お問い合わせから退出できませんでした',
    searchPlaceholder: 'キーワードで検索',
    csStatus: {
      received: '受付済み',
      progress: '対応中',
      answered: '回答済み',
    },
    userBubbleLabel: '自分のお問い合わせ',
    helpHomeSubtitle: '気になることは、いつでもお気軽にどうぞ。',
    faqTitle: 'よくある質問',
    faqSeeAll: 'すべて見る',
    faq: {
      q1: 'ミントとは何ですか？',
      a1: 'ミントはインターネット上の銀行のようなものです。ミントはLightningなどのBitcoin決済インフラを運営し、決済やecashの発行・償還を行います。従来のカストディモデルとは異なり、Cashuのミントはユーザーの取引履歴を追跡することが極めて困難です。',
      q2: 'Lightning決済が失敗します',
      a2: 'Lightning決済はさまざまな理由で失敗することがあります。受信者へのルーティングパスが見つからない場合や、送受信間の中間ホップが多すぎる場合も失敗することがあります。Lightning決済が繰り返し失敗する場合は、ミントに設定を確認するよう依頼することをお勧めします。',
      q3: 'ecashトークンが登録されません',
      a3: 'トークンがすでに使用済みだったり、作成中にエラーが発生した場合、登録できないことがあります。その場合、ecashを作成した人が残高確認機能を使って手動で回収し、新しいトークンを作成できます。ecashの金額が受取手数料より少ない場合も登録できないことがあります。',
      q4: '手数料はどのように決まりますか？',
      a4: 'ルーティング手数料は、Lightning決済が複数のノードを経由する際に支払う通行料です。目的地までのルートによって異なり、ミントが設定・調整できるものではありません。\n\nスワップ手数料は、ミントが安定したインフラ運営のために設定するサービス料です。proof数が増えるにつれてわずかに増加しますが、通常は4〜5個に分かれるため、実質的な手数料は0.03%未満に収まります。\n\n手数料は送金額ではなくproof数に基づくため、少額決済では割高に感じる場合があります。詳細はNUT-04をご確認ください。',
      q5: 'アプリを削除したり端末を紛失すると残高はなくなりますか？',
      a5: 'はい。そのため、シードフレーズのバックアップが非常に重要です。銀行のように中央サーバーが残高を管理するのとは異なり、Cashuウォレットではデバイス上のトークンが残高です。アプリを削除したり端末を紛失すると、トークンも失われます。ほとんどのCashuウォレットはシードフレーズを提供しており、これによりトークンを決定論的に回復できます。シードフレーズは必ず安全な場所に保管してください。',
      q6: '従来のカストディとの違いは何ですか？',
      a6: '従来のLightningカストディサービスは「残高」モデルでの資金管理が一般的です。ユーザーの残高がサーバーに記録されるため、運営者は取引履歴を簡単に追跡でき、プライバシーが脆弱になります。特定ユーザーの資金凍結や取引の検閲も比較的容易です。\n\nCashuは「トークン」モデルで動作します。ミントはトークンを発行し、使用済みかどうかを検証するだけで、誰がどのトークンを持ち、どこへ送ったかを知る方法がありません。これによりプライバシーが保護され、個人への検閲が事実上不可能になります。カストディモデルではありますが、プライバシーの観点では大きく進化した形と言えます。',
    },
    actions: {
      composeInquiry: {
        title: '新しいお問い合わせを作成',
        subtitle: '担当スタッフが直接お答えします',
      },
      inquiryList: {
        title: 'お問い合わせ履歴を確認',
        subtitle: '{{count}}件のお問い合わせがあります',
        subtitleWithUnread: '全{{count}}件 · 新しい回答が{{unread}}件届いています',
      },
      composeIdea: {
        title: 'アイデアを提案',
        subtitle: 'Zappiチームにご意見をお聞かせください',
      },
      ideaList: {
        title: '提案履歴を見る',
        subtitle: '送信した提案 {{count}}件',
        empty: 'まだ送信した提案はありません',
      },
    },
    composeInquirySubtitle: '内容を詳しく教えてください。担当スタッフができるだけ早く回答します。',
    composeIdeaSubtitle: 'どんな点が良くなりそうですか？Zappiチームがじっくり読ませていただきます。',
    titlePlaceholderInquiry: '問題を簡単に書いてください',
    titlePlaceholderIdea: '一行でまとめてください',
    bodyPlaceholderInquiry: '詳しい内容を書いてください。関連データやスクリーンショットを添えると解決が早くなります。',
    bodyPlaceholderIdea: 'どんな場面で不便を感じたか、どう変わると良いかを自由にお書きください。',
    bodyCounter: '{{count}} / 2000',
    securityNoticeTitle: 'リカバリーフレーズやPINは絶対に入力しないでください。',
    securityNoticeBody: 'Zappiがお客様の秘密鍵情報をお尋ねすることは決してありません。',
    attachmentLabel: '添付ファイル',
    attachmentEncryptedNote: 'すべての内容は暗号化されて安全に送信されます。',
    submitInquiry: 'お問い合わせを送信',
    submitIdea: '提案を送信',
    inquiryListTitle: 'お問い合わせ履歴',
    inquiryListSubtitle: '{{count}}件のお問い合わせが進行中です。',
    inquiryListEmpty: 'まだお問い合わせはありません。',
    fabNewInquiry: '新規',
    fabNewIdea: '新規',
    threadFooterInquiry: '返信は同じスレッドに記録されます',
    threadFooterIdea: '提案について続けてやり取りできます',
    detailMetadata: '受付日 {{date}}',
    ideaDetailMetadata: '送信日時 {{date}}',
    ideaListTitle: '提案履歴',
    ideaListSubtitle: '送信した提案が{{count}}件あります。',
    ideaListEmpty: 'まだ送信した提案はありません。',
    ideaBadge: 'アイデア',
    proposalLabel: '提案',
    composeIdeaPageTitle: 'アイデアを提案',
    ideaReplyPlaceholder: '続けてご意見をどうぞ',
    viewAttachment: '表示',
    openingAttachment: '開いています',
    openInNewTab: '新しいタブで開く',
    previewFailed: 'プレビューを開けませんでした',
    threadStatusEvent: {
      open: 'お問い合わせが再開されました',
      in_progress: 'サポートチームが回答を準備しています',
      resolved: 'このお問い合わせは解決されました',
      closed: 'このお問い合わせは終了しました',
    },
  },

  // Settings
  settings: {
    title: '設定',

    // Profile
    profile: 'プロフィール',
    myAddress: '自分のアドレス',
    myAddressDesc: 'ライトニング・Nostrアドレスを表示',
    profileDesc: 'Nostr、ライトニングアドレス、分析',
    profileDescHiddenLightning: 'Nostr、分析',
    customerSupport: 'カスタマーサポート',
    customerSupportDesc: '問い合わせ · FAQ · アイデア',
    lightningAddress: 'Lightningアドレス',
    registerLightningAddress: '登録',
    registeringLightningAddress: '登録中...',
    lightningAddressRegistered: 'Lightningアドレスが登録されました',
    lightningAddressRegistrationFailed: 'Lightningアドレスの登録に失敗しました',
    mintChanged: 'ミントを変更しました',
    mintChangeFailed: 'ミントを変更できませんでした',
    changeUsername: 'ライトニング/ノスターアドレスを変更',
    currentAddress: '現在のアドレス',
    newUsername: '新しいユーザー名',
    usernameAvailable: '利用可能',
    usernameTaken: '既に使用中',
    usernameInvalid: '3〜20文字、小文字と数字のみ',
    usernameLabel: 'ユーザーアドレス',
    usernameSameAddress: '現在のアドレスと同じです',
    changeFee: '変更手数料',
    insufficientBalance: '残高が不足しています',
    usernameChanged: 'ユーザー名が変更されました',
    usernameChangeFailed: 'ユーザー名の変更に失敗しました',
    changingUsername: '変更中...',
    changeConfirmTitle: '変更の確認',
    newAddressLabel: '新しいユーザーアドレス',
    successAddressLabel: '新しいアドレス',
    changeDone: '変更が完了しました',
    changeIrreversible: '変更後は返金できません。慎重にお決めください。',
    pay: '支払う',
    paymentMint: '支払いミント',
    additionalFeeWarning: 'このミントから支払う場合、少額の追加手数料が発生する場合があります',
    swapFee: '手数料',
    paymentFailed: '支払いに失敗しました。別のミントを選択してください',
    noPayableMint: '変更手数料を支払えるだけの残高があるミントがありません',
    swapRequiredBody: 'このミントに{{amount}} satが必要です。他のミントからスワップして充当します。',
    mintShortBadge: '{{amount}}不足',
    mintShortReason: 'このミントの残高では手数料を賄えません（{{amount}}不足）。別のミントを選択してください。',

    // Security
    security: 'セキュリティ',
    securityDesc: 'PIN変更、Face ID、自動ロック',
    autoLock: '自動ロック',
    autoLockDescription: '5分間操作がないと自動的にロックします',
    faceIdTouchId: 'Face ID / Touch ID',
    changePin: 'PINを変更',

    // Wallet Management
    walletManagement: 'ウォレット管理',
    walletManagementDesc: 'ミント、リレー、残高確認、バックアップ',
    manageMints: 'ミント管理',
    manageRelays: 'リレー管理',
    mnemonicBackup: 'リカバリーフレーズを確認',

    // TLS Test

    // Logout
    logout: 'ログアウト',
    version: 'Zappi v{{version}}',

    updateAvailable: 'アップデートがあります',
    checkForUpdates: 'アップデートを確認',
    updateChecking: 'アップデートを確認中',
    updateInstalling: '新しいバージョンをインストール中です',
    updateCurrent: '最新バージョンです',
    updateCheckUnavailable: 'この環境ではアップデートを確認できません',
    updateCheckFailed: 'アップデートを確認できませんでした',

    // Mints
    addMint: 'ミントを追加',

    // Relays
    relayPlaceholder: 'relay.example.com',
    relayExists: 'リレーは既に存在します',
    relayConnectionFailed: 'リレーに接続できませんでした。URLを確認してください。',
    maxRelaysReached: '最大{{max}}個のリレーが許可されています',
    relayDeleteRequired: 'さらに追加するには既存のリレーを削除してください。',
    nostrRelay: 'Nostrリレー',
    addRelay: 'リレーを追加',
    deleteRelay: 'リレーを削除',
    confirmDeleteRelay: '削除しますか？',
    minRelaysRequired: '最低{{min}}個のリレーが必要です',
    minMintsRequired: '最低{{min}}個のミントが必要です',

    // PIN Change
    currentPinLabel: '現在のPINを入力',
    newPinLabel: '新しいPINを入力（6桁）',
    confirmPinLabel: '新しいPINを確認',
    pinChangeError: 'PINが一致しません。',
    wrongCurrentPin: '現在のPINが間違っています。',

    // Mnemonic Backup
    enterPinLabel: 'PINを入力',
    wrongPin: 'PINが間違っています。',
    mnemonicWarning: 'このニーモニックを安全に保管してください。絶対に共有しないでください。',

    // Logout
    logoutWarning: 'すべてのデータが削除されます。ニーモニックをバックアップしましたか？',

    // Token Restore
    restoreDescription: '各ミントから未使用トークンを検索して復元します。',
    currentWalletRecovery: 'このウォレットを復元',
    externalMnemonicRecovery: '別のリカバリーフレーズのeCashを取り込む',
    externalMnemonicRecoveryWarning: '入力したリカバリーフレーズは保存されません。登録済みミントで見つかったeCashだけを現在のウォレットへ移します。',
    externalMnemonicPlaceholder: 'リカバリーフレーズの12個の単語',
    externalMnemonicRequired: 'リカバリーフレーズを入力してください。',
    externalMnemonicWordCountRequired: 'リカバリーフレーズの12個の単語を入力してください。',
    fullResync: 'リレー履歴を全再同期',
    fullResyncConfirm: 'リレーから受信履歴をすべて再取得しますか？時間がかかる場合があります。',
    fullResyncDone: '再同期が完了しました。',
    fullResyncFailed: '再同期に失敗しました。もう一度お試しください。',
    diagnostics: '診断',
    diagnosticsDescription: 'トラブルシューティング用のローカルネットワークカウンターです。どこにも送信されません — サポート時に手動でコピーして共有してください。',
    diagnosticsRefresh: '更新',
    diagnosticsCopy: 'コピー',
    diagnosticsCopied: 'コピーしました',
    diagnosticsCopyFailed: 'コピー失敗',
    diagnosticsKsNote: 'スイッチの変更は次回ロック解除から適用されます。',
    registeredMints: '登録ミント: {{count}}個',
    startVerification: '検証を開始',
    startRecovery: '復元を開始',
    verifying: '残高を検証中...',
    recoveringLightning: '保留中のLightning支払いを回復中...',
    noMissingBalance: '検証完了。不足している残高はありません。',
    recoveredAmount: '{{unit}} {{amount}}を回復しました！',
    noRecoverableEcash: '復元できるeCashはありません。',
    verificationError: '検証中にエラーが発生しました。',
    noMintsRegistered: '登録されたミントがありません。',

    // Passkey
    passkeyDescription: '生体認証を登録するにはPINを入力してください',
    register: '登録',
    passkeyRegisterFailed: 'Passkeyを登録できませんでした。Passkeyプロバイダーが有効か確認して、もう一度お試しください。',
    passkeyPRFNotSupported: '選択したPasskeyプロバイダーは、このウォレットに必要な安全な暗号化（PRF）に対応していません。',
    passkeyRemoveDescription: '生体認証を解除するにはPINを入力してください',
    remove: '解除',

    // Mint Delete
    deleteMint: 'ミントを削除',
    mintHasBalance: 'このミントには<bold>{{formattedBalance}}</bold>の残高があります。',
    deleteWarning: '削除すると残高にアクセスできなくなります。',
    confirmDeleteMint: '削除しますか？',
    primary: '主要',
    dragToReorder: 'ドラッグして並べ替え',
    reorderHint: 'ハンドルをドラッグして並べ替えられます。キーボードではハンドルにフォーカスして上下キーを押してください。',

    // Preferences
    preferences: '環境設定',
    preferencesDesc: '言語、単位、通貨、プライバシー',

    // Language
    language: '言語',

    // Unit Display
    unitDisplay: '単位表示',

    // Fiat Currency
    fiatCurrency: '通貨',
    showFiatConversion: '法定通貨を表示',

    // POS Management
    posManagement: 'POS管理',
    addPosDevice: 'POSデバイスを追加',
    noPosDevices: '登録されたPOSデバイスがありません',
    posProvisioningTitle: 'POSプロビジョニング',
    posProvisioningDescription: 'POSデバイスでこのQRコードをスキャンしてください。',
    posDeviceLabel: 'デバイス名',
    posDeviceLabelPlaceholder: '例: カウンター1',
    posNoLightningAddress: 'POSを登録するにはまずLightningアドレスを設定してください。',
    posProvisioningDone: 'POSデバイスの登録が完了しました。',
    posDeviceRemove: 'デバイスを削除',
    posDeviceRemoveWarning: 'このPOSデバイスは決済を受け付けられなくなります。削除しますか？',

    // Privacy
    privacy: 'プライバシー',
    senderPrivacyMode: '送金プライバシーモード',
    senderPrivacyModeDescription: '手数料が高くてもミントが送受信者をリンクできない経路を選択します',

    // Push notifications
    pushNotifications: '通知',
    pushNotificationsDescription: 'アプリが閉じている間に支払いが届くと通知します',
    pushNotificationsDenied: '通知の許可がブロックされています。ブラウザ設定で通知を許可してください。',
    pushNotificationsFailed: 'プッシュ通知をオンにできませんでした。接続を確認してもう一度お試しください。',
    pushNotificationsUnsupported: 'このデバイスまたはブラウザはプッシュ通知に対応していません。',
    pushNotificationsOn: 'バックグラウンド通知が有効になりました',
    pushNotificationsTest: 'テスト通知を送信',
    pushNotificationsTestBody: 'テスト通知',
    hideNotificationInForeground: 'アプリ使用中は通知を非表示',
    hideNotificationInForegroundDescription: 'アプリを開いている間はプッシュ通知を表示しません',
    pushNotificationsRelayNote: '購読リレーはユーザーのリレー設定に従います',

    // Descriptions
  },

  // Push notification observer summaries (replace the generic wake hint)
  push: {
    hint: '新しい通知',
  },

  // Add Mint Screen
  addMint: {
    title: 'ミントを追加',
    urlPlaceholder: 'https://mint.example.com',
    worldwide: '世界のミント',
    transactions: '{{count}}件の取引',
    alreadyAdded: 'ミントは既に追加されています。',
    addFailed: 'ミントの追加に失敗しました。',
    validating: 'ミントを検証中...',
    adding: 'ミントを追加中...',
    restoring: '復元するトークンを確認中...',
    loading: 'ミントリストを読み込み中...',
    loadError: 'ミントリストを読み込めませんでした。',
    recoveredTokens: '{{amount}}を回復しました！',
    hasBeenAdded: 'が追加されました。',
    confirmTitle: 'このミントを追加しますか？',
    confirmAdd: '追加',
  },

  // Scanner
  scanner: {
    title: 'スキャン',
    paste: '貼り付け',
    loadFromPhoto: '写真から',
    unrecognizedFormat: '認識できない形式です',
    invalidToken: '無効なイーキャッシュです',
    cameraPermission: 'カメラの許可が必要です',
    cameraNotFound: 'カメラが見つかりません',
    cameraStartFailed: 'カメラを起動できません',
    cameraPreparing: 'カメラ準備中...',
    multipartScanning: 'マルチパートQRスキャン中...',
    enableCameraPermission: '設定でカメラの許可を有効にしてください',
    noQrFound: 'QRコードが見つかりません',
  },

  // Payment Screens
  payment: {
    // Common
    selectMint: 'ミントを選択',
    selectThisMint: 'このミントを選択',
    insufficientBalance: '残高不足',
    maxAmount: '最大: {{amount}}',

    // Lightning Send
    send: '送金',
    sendFailed: '送金に失敗しました',
    cannotSend: 'この宛先には送金できません',

    // Lightning Receive

    // Ecash Send

    // Ecash Receive

    // Token Receive

    // Amount Input

    // Zap

    // Nostr DM

    // Token Receive (additional)

    // Lightning Receive (additional)
    createInvoiceFailed: 'インボイスの作成に失敗しました',

    // Receive Screen
  },

  // Amount Action Screen
  amountAction: {
    title: '金額を選択',
    send: '送金',
    receive: '受取',
  },

  // Transfer Screen
  transfer: {
    title: '残高移動',
    from: '送金元ミント',
    to: '送金先ミント',
    swap: '送金',
    swapping: '送金中...',
    swapFailed: '送金に失敗しました',
    sameMintsError: '同じミントには送金できません',
    transferAll: '全額',
    quoting: '見積もり中...',
    melting: '出金中...',
    minting: '入金中...',
    transferComplete: '送金完了！',
  },

  // History Screen
  history: {
    lightning: 'Lightning',
    ecash: 'eCash',
    title: '取引履歴',
    noTransactions: '取引履歴がありません',
    all: 'すべて',
    pending: '保留中',
    today: '今日',
    yesterday: '昨日',
    anchor: {
      today: '{{weekday}} · 今日',
      yesterday: '{{weekday}} · 昨日',
      monthSameYear: '月',
      monthOtherYear: '{{year}}.{{month02}}',
    },
    timeAt: '{{time}}',
    dayWithTime: '{{day}}日 {{time}}',
    endOfList: 'すべての履歴を確認しました。',

    // Transaction Types
    nutzap: 'NutZap',
    swap: 'スワップ',

    // Status
    completed: '完了',
    pendingStatus: '処理中',
    failedStatus: '失敗',
    reclaimed: '回収済み',

    // Row title = the act (means moved to the subtitle)
    received: '受取',
    sent: '送金',
    receiving: '受取中',
    sending: '送金中',
    swapSent: '別のウォレットへ送信',
    swapReceived: '別のウォレットから受信',

    // Redesigned history screen
    income: '入金',
    expense: '出金',
    filterType: '種類',
    searchPlaceholder: '検索',
    noTransactionsDesc: '取引が発生するとここに表示されます',
    period1w: '1週',
    period1m: '1ヶ月',
    period3m: '3ヶ月',
    periodAll: '全期間',
    dateFilter: '期間選択',
    mintFilter: 'ミント選択',
    allMints: 'すべてのミント',
    mintCount: '{{count}}件のミント',

    // Export
    export: 'エクスポート',
    exportSuccess: 'ファイルが保存されました',
    exportEmpty: 'エクスポートする取引がありません',
    exportFileName: '取引履歴',
    exportCsvDesc: 'Excel、Numbers、Google Sheetsで開けます',
    exportCount: '{{count}}件の取引',
    exportDownload: 'ダウンロード',
  },

  // Transaction Detail Screen
  txDetail: {
    recordMissing: '取引記録が見つかりません',
    state: {
      created: '生成済み',
      waiting: '待機中',
      used: '使用済み',
      reclaimed: '回収済み',
      sent: '送信済み',
      awaitingReceipt: '受信待ち',
      confirmed: '確定済み',
      requested: 'リクエスト済み',
      received: '受取済み',
      registered: '登録済み',
      swapStart: '交換開始',
      swapDone: '交換完了',
      completed: '完了',
      failed: '送信失敗',
      notePending: 'まだ登録されていません · いつでも取り戻せます',
      noteClaimed: '相手が登録して取引が完了しました',
      noteReclaimed: '使用される前に残高へ戻しました',
      noteInTransit: '決済を確認しています',
    },
    share: '共有',
    viewRawToken: 'トークン原文を見る',
    reclaimWithFee: '取り戻す（受取手数料: {{fee}}）',
    reclaimQuoting: '手数料を確認中',
    time: '日時',
    type: '種類',
    mint: 'Mint',
    source: '送信元',
    memo: 'メモ',
    failureReason: '失敗理由',
    fee: '手数料',
    destination: '宛先',
    preimage: '支払い証明',
    bolt11: 'インボイス',
    quoteId: 'Quote ID',
    fromMint: '送信元Mint',
    toMint: '送信先Mint',
    txId: '取引ID',
    details: '詳細情報',

    // Sources
    'source.zappi-pos': 'Zappi POS',
    'source.zappi-kiosk': 'Zappi Kiosk',
    'source.zappi-api': 'Zappi API',
    'source.zappi-link': 'Zappi Link',
    'source.wallet': 'ウォレット',
    'source.unknown': '外部',

    // Token lifecycle
    reclaimSuccess: 'eCashを回収しました',
    reclaimFailed: 'eCashの回収に失敗しました',
    consumedByRecipient: '相手がすでに受領しました',
    sentToken: '送信eCash',
    delete: '削除',
    deleteConfirm: 'この取引記録を削除しますか？',
    deleteWarning: '削除後は元に戻せません。',

    // Context sentences
    reclaimAction: 'eCashを回収',

    // Section titles
    txInfo: '取引情報',

    // Kiosk order
    orderTotal: '合計',

    // Fiat
  },

  // Analytics Screen
  analytics: {
    title: '分析',
    overview: '概要',
    totalReceived: '総受取額',
    totalSent: '総送金額',
    thisWeek: '今週',
    thisMonth: '今月',
    noData: 'データがありません',
  },

  // Notifications Screen
  notifications: {
    title: '通知',
    noNotifications: '通知はありません',
    markAllRead: 'すべて既読にする',
    clearAll: 'すべて削除',
    allCaughtUp: 'すべての通知を確認しました！',
    endOfNotifications: '通知の終わり',
    paymentReceived: '支払いを受け取りました',
    paymentSent: '支払いを送信しました',
    tokenReceived: 'トークンを受け取りました',
    youReceived: '{{amount}} 受け取りました',
    youSent: '{{amount}} 送信しました',
    justNow: 'たった今',
    minAgo: '{{count}}分前',
    hourAgo: '{{count}}時間前',
    hoursAgo: '{{count}}時間前',
    dayAgo: '{{count}}日前',
    daysAgo: '{{count}}日前',
  },

  // PWA Install
  pwa: {
    tagline: 'Bitcoinの支払いを簡単・高速に',
    installRequired: 'アプリのインストールが必要です',
    installRequiredDesc: 'ZAPPIはPWAアプリとしてインストールして使用する必要があります。\nオフラインでも動作し、より高速な体験を提供します。',
    showInstallInstructions: 'インストール手順を表示',
    iosShareButton: 'Safari下部の共有ボタンをタップ',
    iosFindIcon: 'このアイコンを探してください',
    iosAddToHome: '「ホーム画面に追加」を選択',
    iosScrollFind: 'スクロールして見つけてください',
    iosAddComplete: '「追加」をタップして完了',
    androidOpenMenu: 'ブラウザメニューを開く',
    androidMenuIcon: '右上の3つの点アイコン',
    androidInstallApp: '「アプリをインストール」または「ホーム画面に追加」を選択',
    androidFindInMenu: 'メニューから探してください',
    androidTapInstall: '「インストール」をタップして完了',
    desktopClickIcon: 'アドレスバーのインストールアイコンをクリック',
    desktopOrMenu: 'またはメニューから「アプリをインストール」',
    desktopClickInstall: '「インストール」をクリックして完了',
    desktopBrowserSupport: 'Chrome、Edge、Safariなどほとんどのブラウザで対応しています。',
    afterInstall: 'インストール後、ホーム画面のZAPPIアイコンをタップして起動してください。',
    devBypass: '（開発モード）PWAなしで続行',
    desktopBrowser: 'デスクトップブラウザ',
    guard: {
      subtitle: 'Bitcoin eCashウォレット',
      installTitle: 'ホーム画面に追加',
      installReason: '安全な決済のためアプリのインストールが必要です',
      installButton: 'アプリをインストール',
      devSkip: 'インストールをスキップ（開発用）',
      ios: {
        title: 'Safariで',
        step1: '下部の共有ボタンをタップ',
        step2: '「ホーム画面に追加」を選択',
        step3: '右上の「追加」をタップ',
      },
      android: {
        title: 'Chromeで',
        step1: '右上のメニューアイコンをタップ',
        step2: '「アプリをインストール」または「ホーム画面に追加」を選択',
      },
      desktopSafari: {
        title: 'Safariで',
        step1: 'メニューバー >「ファイル」を開く',
        step2: '「Dockに追加...」を選択',
        footnote: 'または 共有 > Dockに追加（Sonoma以降）',
      },
      desktopEdge: {
        title: 'Edgeで',
        step1: '右上の「...」メニューをクリック',
        step2: '「アプリ」>「このサイトをアプリとしてインストール」を選択',
      },
      desktopChrome: {
        title: 'Chromeで',
        step1: '右上のメニューアイコンをクリック',
        step2: '「保存して共有」>「ページをアプリとしてインストール」を選択',
        footnote: 'またはアドレスバーのインストールアイコンをクリック',
      },
    },
  },

  // Errors
  errors: {
    generic: 'エラーが発生しました。',
    network: 'ネットワーク接続を確認してください。',
    timeout: 'リクエストがタイムアウトしました。',
    unauthorized: '認証が必要です。',
    notFound: '見つかりません。',
    serverError: 'サーバーエラーが発生しました。',
    clipboardError: 'クリップボードを読み取れません。',
    invalidMnemonic: '無効なリカバリーフレーズです',
    invalidPassword: 'パスワードが正しくありません',
    noWallet: 'ウォレットが見つかりません',
    createWalletFailed: 'ウォレットの作成に失敗しました',
    unlockFailed: 'ロック解除に失敗しました',
    changePasswordFailed: 'パスワードの変更に失敗しました',
    getMnemonicFailed: 'リカバリーフレーズを取得できません',
    verifyFailed: '認証に失敗しました',
    encryptionFailed: '暗号化に失敗しました',
    decryptionFailed: '復号化に失敗しました',
    securityError: 'セキュリティエラーが発生しました',
    tokenSpent: 'すでに使用済みのトークンです',
    insufficientBalance: '残高が不足しています (必要: {{required}}  保有: {{available}})',
    insufficientBalanceUnknown: '手数料を含めると残高が不足します',
    insufficientBalanceForFee: '残高が不足しています (必要: {{required}} + 手数料  保有: {{available}})',
    mintConnection: '{{mint}}に接続できません',
    keysetSyncFailed: 'ミントのキーセット鍵をダウンロードできませんでした',
    mintError: 'ミントでエラーが発生しました',
    invalidToken: '無効なトークンです',
    invalidProof: '送金を処理できませんでした。しばらくしてからもう一度お試しください。',
    quoteNotFound: '決済リクエストを処理できませんでした。もう一度お試しください。',
    quoteExpired: '決済リクエストの有効期限が切れました。もう一度お試しください。',
    p2pkUnlockFailed: 'P2PKトークンのアンロックに失敗しました',
    invalidInvoice: '無効なLightningインボイスです',
    invoiceExpired: 'Lightningインボイスの有効期限が切れています',
    lightningRouting: 'Lightning決済経路が見つかりません',
    lightningPayment: 'Lightning決済に失敗しました',
    zappiLinkRegistrationFailed: 'Lightning Addressの登録に失敗しました',
    zappiLinkNotFound: 'Lightning Addressが見つかりません',
    zappiLinkApiError: 'Zappi Linkサービスに接続できません',
    relayConnection: 'リレーに接続できません',
    eventPublishFailed: 'イベントの発行に失敗しました',
    eventNotFound: 'イベントが見つかりません',
    messageDecryptionFailed: 'メッセージの復号化に失敗しました',
    nip05LookupFailed: 'NIP-05の検索に失敗しました',
    invalidSignature: '無効な署名です',
    networkError: 'ネットワークエラーが発生しました',
    timeoutError: 'リクエストがタイムアウトしました',
    unknownError: '不明なエラーが発生しました',
    swapDelayedWithReason: '到着が遅れています。残高はミントが保有しており、自動で復旧します。',
    swapFailedWithReason: '残高の移動に失敗しました: {{reason}}',
    adapterNotFound: 'この操作に使える決済手段が見つかりません',
    serviceNotReady: 'サービスを準備しています。しばらくしてからもう一度お試しください。',
    invalidDestination: '認識できない送金先アドレスです',
    paymentDeliveryFailed: '受取人に接続できず、送金できませんでした',
    unrecognizedInput: '認識できない入力形式です',
    lnurlParseFailed: 'このLNURLは処理できません',
    transferStateInvalid: 'この送金はこれ以上処理できません',
    receiveRequestInvalid: '無効な受取リクエストです',
    supportTicketResolved: 'このお問い合わせはすでに解決済みです',
  },

  // Redirect
  redirect: {
    toReceive: '受取画面に移動します',
  },

  // Toast Messages
  toast: {
    copied: 'クリップボードにコピーしました',
    shared: '共有しました',
    copyFailed: 'コピーできませんでした',
    ecashReceivedFromSync: '{{count}}件のEcash決済を受け取りました（{{amount}}）',
    lightningReceived: '{{unit}} {{amount}} Lightning決済が到着しました',
    swapOffline: 'オフライン時はスワップできません',
    balanceLoadFailed: '残高の読み込みに失敗しました',
    paymentCompleted: '{{amount}} 支払い完了',
    paymentCompletedWithFee: '{{amount}} 支払い完了（手数料: {{fee}}）',
    swapCompleted: '{{amount}} スワップ完了（手数料: {{fee}}）',
    recoveryCompleted: '{{recovered}}件回復完了（{{failed}}件失敗）',
    ecashTokenReceived: '{{amount}} Ecashトークン受取完了',
    ecashTokenReceivedWithFee: '{{amount}} Ecashトークン受取完了（手数料: {{fee}}）',
    requestFulfilled: 'Ecash決済 {{amount}} 受取',
    noMintsRegistered: '登録されたミントがありません',
    noReachableMints: '接続可能なミントがありません',
    mintSwitched: '別のミントに切り替えました: {{name}}',
    onlineRestored: 'オンライン状態に復帰しました',
    offlineStatus: 'オフライン状態です',
    transferSettled: '転送完了',
    transferReclaimed: '転送回収完了',
    transferInterrupted: '中断された送金を失敗として処理しました',
    transferFailed: '送金に失敗しました',
    tokenClaimed: 'イーキャッシュ {{amount}} が使用されました',
    tokenClaimedWithMemo: 'イーキャッシュ {{amount}} が使用されました · {{memo}}',
  },

  // Mint Details
  mintDetails: {
    description: '説明',
    motd: 'お知らせ',
    supportedNuts: '対応NUTs',
    loadError: 'ミント情報を取得できませんでした。',
    deleteMint: 'ミントを削除',
  },

  // Send
  send: {
    title: '送金',
    max: '全額',
    next: '次へ',
    noOtherWallets: '他のウォレットがありません',
    myWalletList: '自分のミント',
    amountRequired: '金額を入力してください',
    destination: {
      whoToSend: '誰に送りますか？',
      placeholder: 'アドレスまたはインボイスを入力',
      unrecognized: '認識できないアドレス形式です',
      invalidCashuToken: '無効な Cashu トークン形式です',
      validationFailed: 'アドレスを確認できません',
      ecashInfoNotFound: 'eCash受取情報が見つかりません。',
      lookupFailed: '照会のためのネットワークに接続できませんでした。もう一度お試しください。',
      noCommonMint: '相手が受け取れる共通ミントがありません。',
      relayNotFound: '相手へ送るためのリレー情報が見つかりません。',
      selectedMintUnavailable: '{{mint}}は相手が受け取れません。下のミントから送れます。',
    },
    amount: {
      prompt: 'いくら送りますか？',
      fixedByInvoice: 'インボイスで固定された金額です',
    },
    direct: {
      cta: '直接渡す',
      confirmCta: '作成',
      label: '直接受け渡し',
      createFailed: 'トークンの作成に失敗しました',
      noMint: '利用可能なミントがありません',
      awaitingClaim: '相手が受け取ると完了します',
      claimed: '受け取り完了',
    },
    tokenCreate: {
      toggleUnit: '単位切替（現在: {{current}}）',
      tapToReveal: 'タップして表示',
      share: '共有',
      reclaim: '取り戻す',
      reclaiming: '取り戻し中…',
      reclaimWithFee: '取り戻す（受取手数料 {{fee}}）',
    },
    confirm: {
      title: '送金確認',
      question: '<b>{{recipient}}</b>へ\n<amt>{{amount}}</amt>を\n送りますか？',
      requestQuestion: '<amt>{{amount}}</amt>を\n送りますか？',
      transferQuestion: '<b>{{target}}</b>へ\n<amt>{{amount}}</amt>を\n移動しますか？',
      createQuestion: '<amt>{{amount}}</amt>の\neCashを作成しますか？',
      sourceMint: '送金ミント',
      memo: 'メモ',
      requestAmount: '請求額',
      estimatedFee: '予想手数料',
      fee: '手数料',
      feeChecking: '手数料を確認中',
      feeUnavailableValue: '確認不可',
      feeUnavailable: '手数料を計算できませんでした。もう一度お試しください。',
      retryFee: '再確認',
      total: '合計',
      send: '送金',
      internalTransfer: '残高移動',
      paymentRequest: '支払いリクエスト',
      insufficientWithTotal: '残高不足 · 合計 {{total}} 必要',
    },
    memo: {
      changeTitle: 'メモを変更',
      placeholder: 'メモを入力',
      none: 'なし',
    },
    sending: {
      title: '送金中',
      networkDelay: 'ネットワーク状況により時間がかかる場合があります',
    },
    receipt: {
      title: '送金レシート',
      pendingTitle: '受け渡し待ち',
      recipient: '宛先',
    sending: '送金中',
      settling: '決済確認中',
      completed: '送金完了',
      kept: 'レシートは取引履歴に保存されます',
    },
    complete: {
      title: '送金完了',
      confirm: '完了',
    },
  },

  // Receive
  receive: {
    title: '受取',
    qr: {
      title: '受取',
      protocols: {
        unified: '統合',
        cashu: 'Cashu',
        lightning: 'Lightning',
      },
      share: '共有',
    },
    token: {
      title: 'トークン確認',
      receiveMint: '受取ミント',
      receive: '受取',
      reject: '受け取らない',
      netAmount: '受取金額',
    },
    untrusted: {
      title: 'トークン確認',
      unregistered: '未登録ミント',
      warningNeedConfirm: '{{amount}}を受け取るには\n確認が必要です。',
      addAndReceive: 'ミントを追加して受取',
      addAndReceiveSub: 'このミントを信頼します',
      reject: '受け取らない',
      rejectSub: 'このトークンを受け取りません',
    },
    amount: {
      prompt: 'いくらリクエストしますか？',
      addMemo: 'メモを追加',
    },
    request: {
      summary: '受取サマリー',
      expiresIn: 'あと{{seconds}}秒で期限切れ',
      expiresAtTime: '{{time}}に期限切れ',
      expired: 'リクエストの期限が切れました',
      regenerate: '新しく作る',
      makeAnother: 'もう一度作る',
      exit: '閉じる',
    },
    receipt: {
      title: '受取レシート',
      reclaimTitle: '回収レシート',
      // Names the paper, not the step — the state bar's own node says
      // "受信待ち" on the same sheet.
      pendingTitle: '入金予定',
      method: '方法',
      methodLightning: 'ライトニング',
      methodEcash: 'イーキャッシュ',
      toMint: '受取ミント',
      memo: 'メモ',
      completed: '受取完了',
      receiving: '確認中',
    },
    redeem: {
      title: 'トークンを受け取る',
      photo: '写真から',
      paste: '貼り付け',
      confirmSentence: '{{amount}}を受け取りますか？',
    },
    tokenReceiveFeeTooHigh: '受取手数料を差し引くと受け取れる金額が残りません。',
  },

  myAddress: {
    title: '自分のアドレス',
    comingSoon: '準備中です',
    lightningTab: 'ライトニング/NIP-05',
    nostrTab: 'Nostr公開鍵',
    noAddress: '受取アドレスがまだありません',
    createAddress: '登録する',
    depositsToFallback: '登録済みのミントに入ります',
    addressLabel: 'ユーザーアドレス',
    receiveMint: '受取ミント',
    npubLabel: 'NOSTR NPUB',
    nostrNotice: 'Nostrでのやり取りは現在、Zappiユーザー間のみ利用できます。Nostrでビットコインを受け取る場合、ミントは送信者が指定します。',
  },

  // Mint Detail Screen
  mintDetail: {
    title: 'ミント管理',
    pendingItems: '保留中の項目',
    pending: '保留中',
    transactions: '取引履歴',
    ecashToken: '受取トークン',
    receiveRequest: '受取リクエスト',
    sentToken: '未受領トークン',
    expiresIn: '{{time}}後に期限切れ',
    noPendingItems: '保留中の項目はありません',
    duplicateName: 'この名前はすでに使用されています',
    defaultName: 'ミント {{number}}',
    mintInfo: 'ミント情報',
    description: '説明',
    mintUrl: 'ミントURL',
    version: 'バージョン',
    units: '対応単位',
    supportedProtocols: '対応プロトコル',
    viewAll: 'すべて見る',
    copy: 'コピー',
    copied: 'コピーしました',
    cardName: 'カード名',
    cardColor: 'カードの色',
    cardDesign: 'カードデザイン',
    cardDesignClassic: 'クラシック',
    cardDesignModern: 'モダン',
    emptyAndDelete: '残高を空にしてミントを削除',
    deleteMint: 'ミント削除',
    deleteConfirmMessage: '本当にこのミントを削除しますか？',
    balanceRemaining: '{{mint}}に{{amount}}が残っています。\n\n残高を別のミントに送金するか、他の人に送ることができます。',
    emptyMint: '空にするミント',
    fillMint: '送金先ミント',
    sendElsewhere: '別の場所に送金',
    emptyAndDeleteBtn: '空にして削除',
    forceDeleteBtn: '強制削除',
    forceDeleteDescription: '{{mint}}に残っている{{amount}}は今後復元できません。\n\n本当に強制削除しますか？',
    swapping: '残高を移動中...',
    swapFailed: '残高の移動に失敗しました。もう一度お試しください。',
    retry: '再試行',
    mintDeleted: 'ミントが削除されました。',
    no: 'いいえ',
    delete: '削除',
    pendingAll: '保留中の項目',
    tabRequest: 'リクエスト',
    tabToken: 'トークン',
    filterType: '種類',
    search: '検索',
    pendingExpiry: '有効期限',
    pendingExpired: '期限切れ',
  },

  // Pending Item Actions
  pending: {
    redeemAction: '今すぐ受け取る',
    redeemSuccess: 'トークンを受け取りました',
    redeemFailed: '受け取りに失敗しました',
    expiredRemoved: '期限切れのリクエストを削除しました',
    reclaimAction: 'トークン回収',
    payment: '決済',
    unified: '統合',
    ecashRequest: 'Ecashリクエスト',
    lightningInvoice: 'ライトニングインボイス',
    quoteStatus: 'ステータス',
    redeemQuote: '手動受領',
  },

  // Wallet storage error (blocking screen)
  walletStorageError: {
    retry: '再試行',
    retrying: '再試行中…',
    contact: 'サポートに問い合わせる',
    upgradeFailed: {
      title: 'ウォレットのストレージを更新できませんでした',
      body: '資産は影響を受けておらず、この端末に保存されたままです。もう一度お試しください。解決しない場合はサポートにお問い合わせください。',
    },
  },

  // Error Boundary
  error: {
    unexpectedTitle: '予期しないエラーが発生しました',
    unexpectedMessage: 'アプリでエラーが発生しました。リロードしてもう一度お試しください。',
    reload: 'リロード',
  },

  // More tab (services + settings hub)
  more: {
    services: 'サービス',
    settings: '設定',
  },

  nav: {
    wallet: 'ウォレット',
    contacts: '連絡先',
    settings: '設定',
    more: 'その他',
  },

  token: {
    time: {
      justNow: 'たった今',
      minutesAgo: '{{count}}分前',
      hoursAgo: '{{count}}時間前',
      yesterday: '昨日',
      daysAgo: '{{count}}日前',
    },
    pending: {
      timeLabel: '保留中のイーキャッシュ · {{time}}',
    },
    reclaimable: {
      section: '取り戻せます ({{count}})',
      reclaimAll: 'すべて取り戻す',
      actions: {
        reclaim: '取り戻す',
        share: '共有',
      },
      shareText: '{{memo}}: {{amount}}',
    },
    reclaim: {
      title: '取り戻す',
      context: '{{count}}件のイーキャッシュを取り戻します',
      summaryTotal: 'イーキャッシュ合計',
      summaryFee: '受取手数料',
      summaryNet: '受取金額',
      confirm: '取り戻す',
      success: '正常に取り戻しました',
      failed: '取り戻しに失敗しました',
    },
    detail: {
      raw: {
        easterEgg: 'ZAPPI X CASHU',
      },
    },
  },

  tokenRegister: {
    receiving: '受け取り中…',
  },

  contacts: {
    title: '連絡先',
    addContact: '連絡先を追加',
    editContact: '連絡先を編集',
    deleteConfirm: 'この連絡先を削除しますか？',
    name: '名前',
    namePlaceholder: '連絡先の名前',
    address: 'アドレス',
    addressPlaceholder: 'ライトニングアドレス、npubなど',
    nameRequired: '名前を入力してください',
    addressRequired: 'アドレスを入力してください',
    emptyTitle: '連絡先がありません',
    emptyDescription: 'よく送金するアドレスを保存しましょう',
    noResults: '一致する連絡先がありません',
    onlyLightningOrNpub: 'ライトニングアドレス、npub、nprofileのみ登録できます',
    verificationFailed: 'アドレスの確認に失敗しました',
    verify: {
      invalidFormat: '無効なアドレス形式です',
      notReachable: 'アドレスに接続できません',
      invalidNpub: '無効なnpubまたはnprofileです',
      noNutzapInfo: 'このnpubにNutZap情報がありません',
      noMints: 'このnpubに登録されたミントがありません',
      noRelay: 'このnpubのリレー情報が見つかりません',
      decodeFailed: 'アドレスのデコードに失敗しました',
    },
  },
}
