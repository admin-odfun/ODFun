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

export const dictionaries: Record<AppLocale, Dictionary> = {
  "hi-en": {
    brand: "OD Fun",
    tagline: "Role-Based Multi-Level Portal / सुरक्षित मैनेजमेंट पोर्टल",
    nav: {
      dashboard: "Dashboard / डैशबोर्ड",
      wallet: "Wallet / वॉलेट",
      coins: "Coins / कॉइन्स",
      cash: "Cash / कैश",
      plShares: "P&L Share / P&L शेयर",
      plSettlements: "P&L Settlements / P&L सेटलमेंट",
      users: "Users / यूज़र्स",
      hierarchy: "Network Tree / नेटवर्क ट्री",
      ledger: "Ledger / खाता",
      security: "Security / सुरक्षा",
      logout: "Logout / लॉगआउट",
      more: "More / मेन्यू",
      menu: "Navigation / नेविगेशन",
    },
    roles: {
      MASTER_ADMIN: "Master Admin / मास्टर एडमिन",
      MASTER: "Master / मास्टर",
      SUPER_AGENT: "Super Agent / सुपर एजेंट",
      AGENT: "Agent / एजेंट",
      PLAYER: "Player / खिलाड़ी",
    },
    auth: {
      signInTitle: "OD Fun में Sign In करें",
      signInSubtitle: "अपने Username या Email से लॉग-इन करें",
      identifierLabel: "Username या Email",
      identifierPlaceholder: "e.g. masteradmin ya email@example.com",
      passwordLabel: "Password / पासवर्ड",
      signInBtn: "Sign In / लॉग-इन करें",
      googleSignInBtn: "Google से Sign In करें",
      forgotPassword: "Password भूल गए?",
      mfaTitle: "2-Step Verification / दो-चरणीय सुरक्षा",
      mfaSubtitle: "Authenticator app से 6-digit कोड या backup code डालें",
      mfaCodeLabel: "6-Digit TOTP Code / Backup Code",
      verifyBtn: "Verify & Continue / सत्यापित करें",
      backToLogin: "लॉग-इन पर वापस जाएं",
      forgotTitle: "Password Reset अनुरोध",
      forgotSubtitle: "अपना registered Email या Username दर्ज करें",
      sendResetBtn: "Reset Token भेजें",
      resetTitle: "नया Password सेट करें",
      newPasswordLabel: "नया मजबूत Password (कम से कम 10 अक्षर)",
      resetBtn: "Password बदलें",
    },
    users: {
      title: "Downline Users / डाउनलाइन यूज़र्स",
      subtitle: "केवल आपके branch के authorized यूज़र्स यहाँ दिखते हैं",
      createChildBtn: "नया Direct Child बनाएं",
      searchPlaceholder: "Username या नाम से खोजें...",
      emptyTitle: "अभी कोई Downline User नहीं है",
      emptyBody: "शुरू करने के लिए ऊपर 'नया Direct Child बनाएं' बटन दबाएं।",
      loadingText: "यूज़र्स लोड हो रहे हैं...",
      statusActive: "Active / सक्रिय",
      statusSuspended: "Suspended / निलंबित",
      statusLocked: "Locked / लॉक्ड",
      statusBetLocked: "Bet Locked / बेट बंद",
    },
    security: {
      title: "Account Security / अकाउंट सुरक्षा",
      mfaSection: "Two-Step Verification (2FA / TOTP)",
      enableMfa: "2FA Enable करें",
      disableMfa: "2FA Disable करें",
      sessionsSection: "Active Devices & Sessions / सक्रिय डिवाइस",
      revokeSession: "Revoke / हटाएं",
      loginHistorySection: "Login History / लॉग-इन इतिहास",
      languageLabel: "Interface Language / भाषा",
    },
    phaseNote:
      "Phase 4.4 Active: 5-Level Hierarchy (Master Admin → Master → Super Agent → Agent → Player), Cumulative P&L Allocation, Bet Snapshots & Differential P&L Settlement, Coin-Only Display & Cash Ledger सक्रिय हैं (Commissions व Google OAuth होल्ड पर हैं)।",
  },
  en: {
    brand: "OD Fun",
    tagline: "Role-Based Multi-Level Management Platform",
    nav: {
      dashboard: "Dashboard",
      wallet: "Wallet",
      coins: "Coins",
      cash: "Cash",
      plShares: "P&L Share",
      plSettlements: "P&L Settlements",
      users: "Users",
      hierarchy: "Network Tree",
      ledger: "Ledger",
      security: "Security",
      logout: "Logout",
      more: "More",
      menu: "Navigation",
    },
    roles: {
      MASTER_ADMIN: "Master Admin",
      MASTER: "Master",
      SUPER_AGENT: "Super Agent",
      AGENT: "Agent",
      PLAYER: "Player",
    },
    auth: {
      signInTitle: "Sign in to OD Fun",
      signInSubtitle: "Enter your username or email to continue",
      identifierLabel: "Username or Email",
      identifierPlaceholder: "e.g. masteradmin or email@example.com",
      passwordLabel: "Password",
      signInBtn: "Sign In",
      googleSignInBtn: "Continue with Google",
      forgotPassword: "Forgot password?",
      mfaTitle: "Two-Step Verification",
      mfaSubtitle: "Enter the 6-digit code from your authenticator app or a backup code",
      mfaCodeLabel: "6-Digit Code / Backup Code",
      verifyBtn: "Verify & Continue",
      backToLogin: "Back to Sign In",
      forgotTitle: "Request Password Reset",
      forgotSubtitle: "Enter your registered email or username",
      sendResetBtn: "Request Reset Link",
      resetTitle: "Set New Password",
      newPasswordLabel: "New Strong Password (min 10 characters)",
      resetBtn: "Reset Password",
    },
    users: {
      title: "Downline Users",
      subtitle: "Only authorized descendants in your branch are visible",
      createChildBtn: "Create Direct Child",
      searchPlaceholder: "Search by username or name...",
      emptyTitle: "No downline users yet",
      emptyBody: "Use 'Create Direct Child' above to onboard your first authorized account.",
      loadingText: "Loading downline users...",
      statusActive: "Active",
      statusSuspended: "Suspended",
      statusLocked: "Locked",
      statusBetLocked: "Bet Locked",
    },
    security: {
      title: "Account Security",
      mfaSection: "Two-Step Verification (2FA / TOTP)",
      enableMfa: "Enable 2FA",
      disableMfa: "Disable 2FA",
      sessionsSection: "Active Devices & Sessions",
      revokeSession: "Revoke",
      loginHistorySection: "Login History",
      languageLabel: "Interface Language",
    },
    phaseNote:
      "Phase 4.4 Active: 5-Level Hierarchy (Master Admin → Master → Super Agent → Agent → Player), Cumulative P&L Allocation, Bet Snapshots & Differential P&L Settlement, Coin-Only Display & Cash Ledger active (Commissions & Google OAuth deferred).",
  },
};
