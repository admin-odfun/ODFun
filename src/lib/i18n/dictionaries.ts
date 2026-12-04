export type AppLocale = "hi-en" | "en";

export interface Dictionary {
  brand: string;
  tagline: string;
  nav: {
    dashboard: string;
    wallet: string;
    coins: string;
    cash: string;
    plShares: string;
    plSettlements: string;
    commissions: string;
    reports: string;
    users: string;
    hierarchy: string;
    ledger: string;
    security: string;
    logout: string;
    more: string;
    menu: string;
  };
  roles: {
    MASTER_ADMIN: string;
    MASTER: string;
    SUPER_AGENT: string;
    AGENT: string;
    PLAYER: string;
  };
  auth: {
    signInTitle: string;
    signInSubtitle: string;
    identifierLabel: string;
    identifierPlaceholder: string;
    passwordLabel: string;
    signInBtn: string;
    googleSignInBtn: string;
    forgotPassword: string;
    mfaTitle: string;
    mfaSubtitle: string;
    mfaCodeLabel: string;
    verifyBtn: string;
    backToLogin: string;
    forgotTitle: string;
    forgotSubtitle: string;
    sendResetBtn: string;
    resetTitle: string;
    newPasswordLabel: string;
    resetBtn: string;
  };
  users: {
    title: string;
    subtitle: string;
    createChildBtn: string;
    searchPlaceholder: string;
    emptyTitle: string;
    emptyBody: string;
    loadingText: string;
    statusActive: string;
    statusSuspended: string;
    statusLocked: string;
    statusBetLocked: string;
  };
  security: {
    title: string;
    mfaSection: string;
    enableMfa: string;
    disableMfa: string;
    sessionsSection: string;
    revokeSession: string;
    loginHistorySection: string;
    languageLabel: string;
  };
  phaseNote: string;
}

const hindiDictionary: Dictionary = {
  brand: "OD Fun",
  tagline: "सुरक्षित बहु-स्तरीय भूमिका प्रबंधन पोर्टल",
  nav: {
    dashboard: "डैशबोर्ड",
    wallet: "वॉलेट",
    coins: "कॉइन्स",
    cash: "कैश",
    plShares: "P&L शेयर",
    plSettlements: "P&L सेटलमेंट",
    commissions: "कमीशन प्रबंधन",
    reports: "वित्तीय रिपोर्ट्स",
    users: "उपयोगकर्ता",
    hierarchy: "नेटवर्क ट्री",
    ledger: "खाता बही",
    security: "खाता सुरक्षा",
    logout: "लॉग-आउट",
    more: "अधिक",
    menu: "नेविगेशन",
  },
  roles: {
    MASTER_ADMIN: "मास्टर एडमिन",
    MASTER: "मास्टर",
    SUPER_AGENT: "सुपर एजेंट",
    AGENT: "एजेंट",
    PLAYER: "खिलाड़ी",
  },
  auth: {
    signInTitle: "OD Fun में लॉग-इन करें",
    signInSubtitle: "आगे बढ़ने के लिए अपना उपयोगकर्ता नाम या ईमेल दर्ज करें",
    identifierLabel: "उपयोगकर्ता नाम या ईमेल",
    identifierPlaceholder: "उदा. masteradmin या email@example.com",
    passwordLabel: "पासवर्ड",
    signInBtn: "लॉग-इन करें",
    googleSignInBtn: "Google से लॉग-इन करें",
    forgotPassword: "पासवर्ड भूल गए?",
    mfaTitle: "दो-चरणीय सुरक्षा सत्यापन",
    mfaSubtitle: "Authenticator ऐप से 6-अंकीय OTP या बैकअप कोड दर्ज करें",
    mfaCodeLabel: "6-अंकीय कोड / बैकअप कोड",
    verifyBtn: "सत्यापित करें और आगे बढ़ें",
    backToLogin: "लॉग-इन पर वापस जाएं",
    forgotTitle: "पासवर्ड रीसेट अनुरोध",
    forgotSubtitle: "अपना पंजीकृत ईमेल या उपयोगकर्ता नाम दर्ज करें",
    sendResetBtn: "रीसेट टोकन भेजें",
    resetTitle: "नया पासवर्ड सेट करें",
    newPasswordLabel: "नया मजबूत पासवर्ड (कम से कम 10 अक्षर)",
    resetBtn: "पासवर्ड बदलें",
  },
  users: {
    title: "उपयोगकर्ता प्रबंधन",
    subtitle: "यहाँ केवल आपकी ब्रांच के अधिकृत डाउनलाइन खाते दिखते हैं",
    createChildBtn: "नया डायरेक्ट खाता बनाएं",
    searchPlaceholder: "उपयोगकर्ता नाम या पूरे नाम से खोजें...",
    emptyTitle: "अभी कोई डाउनलाइन उपयोगकर्ता नहीं है",
    emptyBody: "शुरू करने के लिए ऊपर 'नया डायरेक्ट खाता बनाएं' बटन दबाएं।",
    loadingText: "उपयोगकर्ता सूची लोड हो रही है...",
    statusActive: "सक्रिय",
    statusSuspended: "निलंबित",
    statusLocked: "लॉक्ड",
    statusBetLocked: "बेट लॉक्ड",
  },
  security: {
    title: "खाता सुरक्षा सेटिंग्स",
    mfaSection: "दो-चरणीय सत्यापन (2FA / TOTP)",
    enableMfa: "2FA सक्रिय करें",
    disableMfa: "2FA बंद करें",
    sessionsSection: "सक्रिय डिवाइस और सत्र",
    revokeSession: "सत्र हटाएं",
    loginHistorySection: "लॉग-इन इतिहास",
    languageLabel: "इंटरफ़ेस भाषा",
  },
  phaseNote:
    "OD Fun सक्रिय स्थिति: 5-स्तरीय पदानुक्रम (मास्टर एडमिन → मास्टर → सुपर एजेंट → एजेंट → खिलाड़ी), संचयी P&L आवंटन, बेट स्नैपशॉट व P&L सेटलमेंट, कॉइन्स-ओनली प्रदर्शन एवं कैश खाता बही सक्रिय हैं।",
};

export const dictionaries: Record<AppLocale, Dictionary> = {
  "hi-en": hindiDictionary,
  en: hindiDictionary,
};
