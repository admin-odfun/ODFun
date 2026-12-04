/**
 * Exact string-based coin formatter using Indian comma grouping (en-IN) without floating-point conversion.
 * Never appends currency symbols (₹, Rs, INR) — platform UI displays Coins only.
 */
export function formatCoins(value: string | number, decimals = 2): string {
  const raw = typeof value === "number" ? String(value) : value;
  const numStr = raw?.trim() || "0";
  const negative = numStr.startsWith("-");
  const clean = negative ? numStr.slice(1) : numStr;
  const [intPartRaw = "0", fracRaw = ""] = clean.split(".");

  const fracPadded = (fracRaw + "0".repeat(decimals)).slice(0, decimals);
  const intDigits = intPartRaw.replace(/^0+(?=\d)/, "") || "0";

  let formattedInt = intDigits;
  if (intDigits.length > 3) {
    const lastThree = intDigits.slice(-3);
    const rest = intDigits.slice(0, -3);
    formattedInt = `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${lastThree}`;
  }

  const sign = negative ? "-" : "";
  return decimals > 0 ? `${sign}${formattedInt}.${fracPadded}` : `${sign}${formattedInt}`;
}

export function formatCoinsWithUnit(
  value: string | number,
  decimals = 2,
  unit = "Coins"
): string {
  return `${formatCoins(value, decimals)} ${unit}`;
}

export function formatTimestampIST(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  }).format(dt);
}

export function getCategoryLabel(category: string, _locale: "hi-en" | "en" = "hi-en"): string {
  void _locale;
  const map: Record<string, string> = {
    OPENING_BALANCE: "ओपनिंग बैलेंस",
    COIN_SUPPLY: "कॉइन सप्लाई",
    COIN_ALLOCATION: "कॉइन ट्रांसफर",
    COIN_RECLAIM: "कॉइन वापसी",
    CASH_SETTLEMENT: "कैश रिकॉर्ड",
    BET_PLACEMENT: "बेट लॉक",
    BET_LOCK: "बेट लॉक",
    BET_SETTLEMENT: "बेट सेटलमेंट",
    PL_SHARE: "P&L वितरण",
    MATCH_COMMISSION: "मैच कमीशन",
    SESSION_COMMISSION: "सेशन कमीशन",
    CASINO_COMMISSION: "कैसीनो कमीशन",
    REVERSAL: "रिवर्सल",
    ADJUSTMENT: "समायोजन",
  };
  return map[category] ?? category;
}

export function getPaymentMethodLabel(method: string, _locale: "hi-en" | "en" = "hi-en"): string {
  void _locale;
  const map: Record<string, string> = {
    CASH: "नकद (Cash)",
    BANK_TRANSFER: "बैंक ट्रांसफर",
    UPI: "UPI",
    OTHER: "अन्य",
  };
  return map[method] ?? method;
}
