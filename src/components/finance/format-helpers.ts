export function formatIndianCurrencyString(value: string, decimals = 2): string {
  const numStr = value?.trim() || "0";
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
  return decimals > 0 ? `${sign}₹${formattedInt}.${fracPadded}` : `${sign}₹${formattedInt}`;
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
    COIN_ALLOCATION: { "hi-en": "Coin Allocation / कॉइन ट्रांसफर", en: "Coin Allocation" },
    COIN_RECLAIM: { "hi-en": "Coin Reclaim / कॉइन वापसी", en: "Coin Reclaim" },
    REVERSAL: { "hi-en": "Reversal / रिवर्सल", en: "Reversal" },
    ADJUSTMENT: { "hi-en": "Adjustment / सुधार", en: "Adjustment" },
  };
  return map[category]?.[locale] ?? category;
}
