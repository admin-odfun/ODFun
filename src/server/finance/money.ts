import { createHash, randomBytes } from "node:crypto";
import type { LedgerBucket, UserRole } from "@prisma/client";
import { Decimal } from "@/lib/decimal";
import { FinanceValidationError } from "./errors";

const MONEY_STRING_REGEX = /^\d+(?:\.\d{1,4})?$/;
export const ZERO_DECIMAL = new Decimal(0);

export function toMoneyDecimal(value: Decimal.Value | null | undefined): Decimal {
  if (value === null || value === undefined) {
    return new Decimal(0);
  }
  return new Decimal(value.toString()).toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN);
}

/**
 * Parses and validates strictly positive monetary/coin inputs with up to 4 decimal places.
 * Rejects scientific notation, NaN, Infinity, zero, negative numbers, and >4 decimals.
 */
export function parsePositiveMoney(value: unknown): Decimal {
  let raw: string;

  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0) {
      throw new FinanceValidationError(
        "Amount must be a finite positive number.",
        "राशि शून्य से अधिक एक मान्य संख्या होनी चाहिए।"
      );
    }
    raw = value.toString();
  } else if (typeof value === "string") {
    raw = value.trim();
  } else if (value instanceof Decimal) {
    if (!value.isFinite() || value.lte(0)) {
      throw new FinanceValidationError(
        "Amount must be greater than zero.",
        "राशि शून्य से अधिक होनी चाहिए।"
      );
    }
    raw = value.toFixed();
  } else {
    throw new FinanceValidationError(
      "Invalid amount format.",
      "राशि का फॉर्मेट सही नहीं है।"
    );
  }

  if (!MONEY_STRING_REGEX.test(raw)) {
    throw new FinanceValidationError(
      "Amount must be a positive decimal with at most 4 decimal places.",
      "राशि सकारात्मक होनी चाहिए और दशमलव के बाद अधिकतम 4 अंक हो सकते हैं।"
    );
  }

  const dec = new Decimal(raw).toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN);
  if (!dec.isFinite() || dec.lte(0)) {
    throw new FinanceValidationError(
      "Amount must be greater than zero.",
      "राशि शून्य से अधिक होनी चाहिए।"
    );
  }

  return dec;
}

export function formatMoney(value: Decimal.Value, decimalPlaces = 2): string {
  return toMoneyDecimal(value).toFixed(decimalPlaces, Decimal.ROUND_HALF_EVEN);
}

export function generateTransactionRef(
  prefix: "COIN" | "OPEN" | "REV" | "SUP" | "CASH" | "BET" | "PLS" | "COMM" | "COM"
): string {
  const now = new Date();
  const datePart = [
    now.getUTCFullYear(),
    String(now.getUTCMonth() + 1).padStart(2, "0"),
    String(now.getUTCDate()).padStart(2, "0"),
  ].join("");
  const rand = randomBytes(4).toString("hex").toUpperCase();
  return `TXN-${prefix}-${datePart}-${rand}`;
}

function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortKeysDeep);
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const val = (value as Record<string, unknown>)[key];
      if (val !== undefined) {
        out[key] = sortKeysDeep(val);
      }
    }
    return out;
  }
  return value;
}

export function hashRequestPayload(payload: unknown): string {
  const canonical = JSON.stringify(sortKeysDeep(payload));
  return createHash("sha256").update(canonical).digest("hex");
}

export function getPrimaryBucketForRole(role: UserRole): LedgerBucket {
  return role === "PLAYER" ? "WALLET" : "COINS";
}

export function getAccountOperationalBalance(
  role: UserRole,
  account: { availableCoins: Decimal.Value; walletBalance: Decimal.Value }
): Decimal {
  return role === "PLAYER"
    ? toMoneyDecimal(account.walletBalance)
    : toMoneyDecimal(account.availableCoins);
}
