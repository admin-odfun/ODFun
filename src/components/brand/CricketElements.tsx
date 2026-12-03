import React from "react";

export function CricketBallSvg({ className = "h-8 w-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
      <defs>
        <radialGradient id="odBallGrad" cx="35%" cy="30%" r="70%">
          <stop offset="0%" stopColor="#FF5A4E" />
          <stop offset="55%" stopColor="#DC2626" />
          <stop offset="100%" stopColor="#7F1D1D" />
        </radialGradient>
      </defs>
      <circle cx="32" cy="32" r="28" fill="url(#odBallGrad)" stroke="#06122E" strokeWidth="3" />
      <path
        d="M17 12C26 24 26 40 17 52"
        stroke="#FFFFFF"
        strokeWidth="2.5"
        strokeDasharray="3 3"
        strokeLinecap="round"
      />
      <path
        d="M23 9C32 23 32 41 23 55"
        stroke="#FDE68A"
        strokeWidth="2"
        strokeDasharray="3 3"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function CricketBatsCrossedSvg({ className = "h-8 w-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
      <g transform="rotate(-32 32 32)">
        <rect x="27" y="8" width="10" height="32" rx="3" fill="#FDE68A" stroke="#06122E" strokeWidth="2.5" />
        <rect x="30" y="40" width="4" height="16" rx="2" fill="#1D6BFF" stroke="#06122E" strokeWidth="2" />
      </g>
      <g transform="rotate(32 32 32)">
        <rect x="27" y="8" width="10" height="32" rx="3" fill="#FBBF24" stroke="#06122E" strokeWidth="2.5" />
        <rect x="30" y="40" width="4" height="16" rx="2" fill="#DC2626" stroke="#06122E" strokeWidth="2" />
      </g>
    </svg>
  );
}

export function CricketWicketsSvg({ className = "h-8 w-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
      <rect x="16" y="16" width="5" height="40" rx="2" fill="#FBBF24" stroke="#06122E" strokeWidth="2" />
      <rect x="29.5" y="16" width="5" height="40" rx="2" fill="#FBBF24" stroke="#06122E" strokeWidth="2" />
      <rect x="43" y="16" width="5" height="40" rx="2" fill="#FBBF24" stroke="#06122E" strokeWidth="2" />
      <path d="M15 14H29M35 14H49" stroke="#DC2626" strokeWidth="3.5" strokeLinecap="round" />
      <path d="M10 56H54" stroke="#059669" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function CricketKitHelmetSvg({ className = "h-8 w-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
      <path
        d="M14 34C14 20.7 23.5 12 35 12C45.5 12 52 19 52 29V34H14Z"
        fill="#1D6BFF"
        stroke="#06122E"
        strokeWidth="2.5"
      />
      <path d="M12 34H54" stroke="#FFD12E" strokeWidth="3.5" strokeLinecap="round" />
      <path
        d="M36 34V49H49C51 49 52 47 52 44V34M36 41H52M43 34V49"
        stroke="#E2E8F0"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function CricketStadiumPitchOverlay() {
  return (
    <svg
      viewBox="0 0 800 320"
      fill="none"
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-[2] h-full w-full opacity-20"
      preserveAspectRatio="xMidYMid slice"
    >
      <ellipse cx="400" cy="160" rx="360" ry="135" stroke="#FFD12E" strokeWidth="2" strokeDasharray="8 8" />
      <ellipse cx="400" cy="160" rx="240" ry="90" stroke="#10B981" strokeWidth="1.5" strokeDasharray="4 6" />
      <rect x="330" y="138" width="140" height="44" rx="6" stroke="#FFFFFF" strokeOpacity="0.45" strokeWidth="1.5" />
      <line x1="350" y1="138" x2="350" y2="182" stroke="#FFFFFF" strokeOpacity="0.6" strokeWidth="1.5" />
      <line x1="450" y1="138" x2="450" y2="182" stroke="#FFFFFF" strokeOpacity="0.6" strokeWidth="1.5" />
    </svg>
  );
}
