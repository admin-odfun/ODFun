import React, { useId } from "react";
import { formatCoins } from "@/components/finance/format-helpers";
import { cn } from "@/lib/utils";

/**
 * Custom metallic gold OD Fun Coin emblem inspired by heritage Indian stamped gold coins.
 * Original geometric lotus-diamond crest — never uses Rupee, Dollar, banknote, or Ashoka emblems.
 */
export function CoinIcon({
  className = "h-4 w-4",
  title,
}: {
  className?: string;
  title?: string;
}) {
  const uid = useId().replace(/:/g, "");
  const rimGradId = `od-coin-rim-${uid}`;
  const faceGradId = `od-coin-face-${uid}`;
  const shineGradId = `od-coin-shine-${uid}`;

  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      className={cn("inline-block shrink-0", className)}
      aria-hidden={title ? undefined : true}
      role={title ? "img" : undefined}
      aria-label={title}
    >
      {title ? <title>{title}</title> : null}
      <defs>
        <linearGradient id={rimGradId} x1="8" y1="6" x2="56" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFF3B0" />
          <stop offset="35%" stopColor="#FFD12E" />
          <stop offset="70%" stopColor="#D97706" />
          <stop offset="100%" stopColor="#92400E" />
        </linearGradient>
        <radialGradient id={faceGradId} cx="36%" cy="30%" r="72%">
          <stop offset="0%" stopColor="#FFF9DB" />
          <stop offset="38%" stopColor="#FFD12E" />
          <stop offset="78%" stopColor="#F59E0B" />
          <stop offset="100%" stopColor="#B45309" />
        </radialGradient>
        <linearGradient id={shineGradId} x1="16" y1="10" x2="46" y2="42" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.65" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>
      </defs>

      {/* Outer crisp ring for dark & light theme contrast */}
      <circle cx="32" cy="32" r="29" fill={`url(#${rimGradId})`} stroke="#06122E" strokeWidth="2.5" />

      {/* Stamped inner coin face */}
      <circle cx="32" cy="32" r="23" fill={`url(#${faceGradId})`} stroke="#78350F" strokeWidth="1.5" />

      {/* Milled heritage coin border ticks */}
      <circle
        cx="32"
        cy="32"
        r="19.5"
        stroke="#78350F"
        strokeOpacity="0.45"
        strokeWidth="1.6"
        strokeDasharray="2.2 2.4"
      />

      {/* Specular metallic sheen */}
      <path d="M14 23C18 14 28 10 39 12C29 14 20 20 15 29Z" fill={`url(#${shineGradId})`} />

      {/* Original OD Fun 8-petal heritage diamond-star motif */}
      <path
        d="M32 16L35.4 25.4L44.8 22L41.4 31.4L48 32L41.4 32.6L44.8 42L35.4 38.6L32 48L28.6 38.6L19.2 42L22.6 32.6L16 32L22.6 31.4L19.2 22L28.6 25.4Z"
        fill="#FFFBEB"
        fillOpacity="0.88"
        stroke="#78350F"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />

      {/* Faceted center jewel core */}
      <polygon
        points="32,25.5 38.5,32 32,38.5 25.5,32"
        fill="#D97706"
        stroke="#06122E"
        strokeWidth="1.3"
      />
      <polygon points="32,27.8 36.2,32 32,36.2 27.8,32" fill="#FEF08A" />
    </svg>
  );
}

/**
 * Displays a Coin-denominated quantity with the Golden CoinIcon and Indian-grouped decimal value.
 */
export function CoinAmount({
  value,
  decimals = 2,
  sign = "auto",
  showUnit = false,
  unitLabel = "Coins",
  className,
  iconClassName = "h-4 w-4",
}: {
  value: string | number;
  decimals?: number;
  sign?: "plus" | "minus" | "auto" | "none";
  showUnit?: boolean;
  unitLabel?: string;
  className?: string;
  iconClassName?: string;
}) {
  const formatted = formatCoins(value, decimals);
  const isNegative = formatted.startsWith("-");
  const unsigned = isNegative ? formatted.slice(1) : formatted;

  let prefix = "";
  if (sign === "plus") {
    prefix = "+";
  } else if (sign === "minus") {
    prefix = "-";
  } else if (sign === "auto" && isNegative) {
    prefix = "-";
  }

  return (
    <span
      className={cn("inline-flex items-center gap-1 align-middle tabular-nums", className)}
      aria-label={`${prefix}${unsigned} ${unitLabel}`}
    >
      {prefix ? <span>{prefix}</span> : null}
      <CoinIcon className={iconClassName} />
      <span>{unsigned}</span>
      {showUnit ? (
        <span className="text-[0.82em] font-bold opacity-85"> {unitLabel}</span>
      ) : null}
    </span>
  );
}
