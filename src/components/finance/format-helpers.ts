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

export function getCategoryLabel(category: string, locale: "hi-en" | "en"): string {
  const map: Record<string, { "hi-en": string; en: string }> = {
    OPENING_BALANCE: { "hi-en": "Opening Balance / ओपनिंग", en: "Opening Balance" },
    COIN_SUPPLY: { "hi-en": "Coin Supply / कॉइन सप्लाई", en: "Coin Supply" },
    COIN_ALLOCATION: { "hi-en": "Coin Transfer / कॉइन ट्रांसफर", en: "Coin Transfer" },
    COIN_RECLAIM: { "hi-en": "Coin Reclaim / कॉइन वापसी", en: "Coin Reclaim" },
    CASH_SETTLEMENT: { "hi-en": "Cash Transaction / कैश रिकॉर्ड", en: "Cash Record" },
    BET_PLACEMENT: { "hi-en": "Bet Placement / बेट लॉक", en: "Bet Placement" },
    BET_SETTLEMENT: { "hi-en": "Bet Settlement / बेट सेटलमेंट", en: "Bet Settlement" },
    PL_SHARE: { "hi-en": "P&L Share / P&L वितरण", en: "P&L Share" },
    REVERSAL: { "hi-en": "Reversal / रिवर्सल", en: "Reversal" },
    ADJUSTMENT: { "hi-en": "Adjustment / सुधार", en: "Adjustment" },
  };
  return map[category]?.[locale] ?? category;
}

export function getPaymentMethodLabel(method: string, locale: "hi-en" | "en"): string {
  const map: Record<string, { "hi-en": string; en: string }> = {
    CASH: { "hi-en": "Cash / नकद", en: "Cash" },
    BANK_TRANSFER: { "hi-en": "Bank Transfer / बैंक ट्रांसफर", en: "Bank Transfer" },
    UPI: { "hi-en": "UPI / यूपीआई", en: "UPI" },
    OTHER: { "hi-en": "Other / अन्य", en: "Other" },
  };
  return map[method]?.[locale] ?? method;
}
