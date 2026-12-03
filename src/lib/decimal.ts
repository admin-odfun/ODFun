import Decimal from "decimal.js";

Decimal.set({
  precision: 28,
  rounding: Decimal.ROUND_HALF_EVEN,
});

export { Decimal };

export function toDecimal(value: Decimal.Value): Decimal {
  return new Decimal(value);
}

export function formatINR(value: Decimal.Value): string {
  const num = Number(new Decimal(value).toFixed(2));
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}
