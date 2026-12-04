# UI/UX Architecture (Mobile-First) — OD Fun

## 1. Design Philosophy

OD Fun is **mobile-first by mandate** (`360px` baseline up to `1440px+` desktop). Unlike legacy dense desktop-only admin panels, every screen is designed for effortless one-handed smartphone navigation, crisp scannability of INR/Coin figures, and zero horizontal table overflow.

---

## 2. Language & Bilingual Experience (Hindi-English Mixed)

- **Default Interface (`hi-en`):** Natural Hindi-English mixed labels paired cleanly so operators and players understand financial terms immediately without ambiguity:
  - Example KPI labels: `Available Coins (उपलब्ध कॉइन्स)`, `Receivable (लेना)`, `Payable (देना)`, `Match Commission (मैच कमीशन)`, `Session Commission (सेशन कमीशन)`
  - Example actions: `Allocate Coins / कॉइन्स भेजें`, `Confirm Settlement / सेटलमेंट कन्फर्म करें`
- **Language Toggle:** Instant switch between `Hindi-English (Default)` and `English` saved in user profile (`preferred_locale`).
- **Number Formatting:** Indian numbering system (`en-IN`, e.g., `₹1,25,000.00`) with tabular monospace numerals (`tabular-nums`) for clean vertical alignment.

---

## 3. Navigation Pattern (Responsive)

| Breakpoint | Primary Navigation | Secondary Navigation |
|---|---|---|
| **Mobile (`< 768px`)** | Fixed **Bottom Navigation Bar** (4–5 top role actions) + **Slide-Over Drawer** ("More / Menu") | Top sticky header with Role Badge, Quick Balance Pill, Notification/Profile icon |
| **Tablet (`768px–1023px`)** | Collapsible Navigation Rail / Drawer | Compact filter toolbar |
| **Desktop (`>= 1024px`)** | Persistent **Left Sidebar** (role-filtered menu items) | Breadcrumb + Global Search / Quick Date Filter |

---

## 4. Brand Identity, Color System & Cricket Theme

- **Official Brand Logo (`public/images/odfun-logo.png`):**
  - **Website Headers:** Placed in the public landing header, authentication pages header, portal desktop sidebar header, and mobile sticky top header.
  - **Uncropped Square Favicons (`src/app/icon.png`, `src/app/favicon.ico`, `src/app/apple-icon.png`):** Centered inside a padded square canvas so zero parts of the crown, batsman, ball, or bottom icons are cropped.
  - **Branded Loader (`BrandLoader`):** Used for route loading (`loading.tsx`) and async view loading states with an animated gold/crimson ring around the OD Fun logo.
  - **10% Center Back-Layer Watermark (`BackgroundWatermark`):** Rendered globally at viewport center, large scale, `10%` opacity (`opacity-10`), `z-0`, `pointer-events-none` on the lowest layer behind all pages.
- **Logo-Derived Energetic Color Palette:**
  - **Midnight Stadium Navy:** `#06122E` / `#0A1D47`
  - **Electric Royal Blue:** `#0D47A1` / `#1D6BFF`
  - **Championship Gold / Amber:** `#FFD12E` / `#F59E0B`
  - **Cricket Leather Crimson:** `#DC2626` / `#EF4444`
  - **Stadium Pitch Emerald (Credit / Profit / Receivable):** `#059669` / `#10B981`
- **Typography:** Athletic display headings (`Outfit`), clean body (`Plus Jakarta Sans`), crisp Hindi support (`Noto Sans Devanagari`), plus `tabular-nums` for all balances, odds, and ledger rows.
- **Cricket Industry Visual Elements (`CricketElements.tsx`):** Stitched cricket ball, crossed cricket bats, wooden wickets/stumps with bails, cricket kit helmet, and subtle stadium pitch boundary lines integrated across headers, hero cards, and dashboard banners.
- **Touch Targets & Ergonomics:** Minimum `44×44px` tap targets on all buttons, toggles, pagination controls, and drawer items.
- **Color Independence:** Debit/Credit and Profit/Loss always show explicit `+` / `-` signs and `CR` / `DR` badges alongside color for color-blind accessibility.

---

## 5. Responsive Data Display (Cards on Mobile, Tables on Desktop)

- **Ledger, Coin Allocations, User Trees, Bets & Commission Statements:**
  - **Mobile (`< 768px`):** Transform each row into a structured **Transaction Card** showing Title/Counterparty, Timestamp, Amount + `CR/DR` Badge, Bucket tag (`Coins`, `P&L`, `Match Comm`, `Session Comm`, `Cash`), and expandable `Ref ID` / differential breakdown.
  - **Desktop (`>= 768px`):** Clean, spacious sortable table with sticky header and row detail drawer.
- **Universal List Controls:** Every list module includes:
  - Debounced Search (username, name, `transaction_ref`)
  - Role / Bucket / Status Filter chips
  - Date Range Picker (`Today`, `Yesterday`, `Last 7 Days`, `Custom Range`)
  - Sorting & Cursor/Page Pagination
- **Mandatory UI States:**
  - **Loading:** Skeleton cards/rows matching layout dimensions (no layout shift).
  - **Empty:** Helpful bilingual message + contextual CTA (e.g., *"Abhi koi transaction nahi hai / No transactions yet"*).
  - **Error:** Clear error banner with retry button & request ID.
  - **Confirmation Dialogs:** Mandatory modal summary before any Coin Allocation, Entitlement change, User Suspend/Lock, Cash Settlement, or Ledger Reversal.


---

## Phase 4.1 UI & UX Updates

- **Login Screen (`/login`)**: Manual Username + Password authentication is the sole displayed login flow; Google Sign-In UI is hidden while Google OAuth is on hold. First-login users flagged `mustChangePassword = true` see an alert banner and direct prompt at `/settings/security?forcePasswordChange=1`.
- **Master Admin Coin Wallet (`/wallet`)**: Exclusively displays **Add Coins / कॉइन्स जोड़ें**, live balance impact preview, 2-step confirmation modal, and **Coin Supply History / कॉइन सप्लाई इतिहास** (`actorRole === 'MASTER_ADMIN'`); non-admin roles never see Add Coins controls.
- **Hierarchical User Management (`/users`)**: Mobile cards + desktop table, role/status filters, search & pagination, Create User form with locked single authorized direct-child role selector, Confirm Password validation, one-time creation confirmation card, User Details modal (`createdBy`, `createdAt`, balance), status confirmation dialog, and authorized Reset Password initiation dialog.


---

## Phase 4.2 UI & UX Updates (Cash Transactions & Reports)

- **Cash Transactions Hub (`/cash-transactions`)**: Displays bilingual overview KPIs (`Cash Received / प्राप्त`, `Cash Paid / भुगतान`, `Net Cash Movement / शुद्ध कैश`, `Total Transactions`), explicit non-verified `RECORDED` disclosure and Coin Wallet separation note, search + perspective/method/status/date filters, 7 report tabs (`History`, `Cash Received`, `Cash Paid`, `Methods`, `User-wise`, `Pairwise`, `Date-wise`), mobile card list (`<768px`), and desktop table (`>=768px`).
- **Create Shared Cash Transaction (`/cash-transactions/new`)**: Bilingual Cash Received vs Cash Paid switcher, server-filtered direct Parent/Child selector, INR amount presets, Payment Method (`Cash`, `Bank Transfer`, `UPI`, `Other`), optional External Ref / Receipt Note, Transaction Date, Live Dual-Perspective Preview showing what both participants see, and Confirmation Modal (`RECORDED` disclosure).
- **Shared Cash Transaction Detail (`/cash-transactions/[transactionId]`)**: Shared `TXN-CASH-...` receipt view, viewer perspective badge, Payer → Receiver identities, immutable `CASH` ledger legs, audit history, and `MASTER_ADMIN` reversal trigger.


---

## Phase 4.2.1 UI & UX Updates — Global Coin-Only Display & Golden `CoinIcon`

- **Global Coin-Only Rule**: Eliminated every user-facing `₹`, `Rs.`, `INR`, and `Rupee` label across Dashboards, Wallet, Coin Transfer (`/coins`), Cash Transactions (`/cash-transactions*`), Financial Ledger (`/ledger`, `/transactions/[id]`), and Users (`/users`). Updated Section 2 & KPI examples conceptually so UI displays `Available Coins`, `Coins Received`, `Coins Transferred`, `Coins Used`, and `Locked Coins`.
- **Golden `CoinIcon` & `CoinAmount` (`src/components/brand/CoinIcon.tsx`)**: Original metallic-gold heritage Indian-coin-inspired geometric lotus/diamond-star emblem rendered alongside Indian-grouped Coin figures (`formatCoins()` / `formatCoinsWithUnit()`). Contains zero Rupee, Dollar, banknote, or Ashoka emblems.
- **Player Game Wallet (`/wallet` & `/player/dashboard` for `PLAYER`)**: Displays `Available Coins`, `Exposure Locked`, `Coins Received`, `Coins Used`, and Session-wise & Bet-by-Bet Play Ready banner.


---

## Phase 4.3.1 & 4.3.2 UI & UX Updates — Cumulative P&L Allocation Console (`/pl-shares`)

- **Cumulative Pool Summary Strip (`/pl-shares` + Role Dashboards)**: Explicitly displays **My Granted P&L Percentage** (`actor-pl-share`, self-edit locked), **Total Allocated to Direct Children** (`actor-total-allocated`), **Remaining Allocation Capacity** (`actor-remaining-capacity`), **Direct Child Accounts**, and **Aggregate Allocation Status** badge (`Available`, `Fully Allocated`, `Over-Allocated`, `Read-Only`). Displays an explicit non-destructive exception alert banner if any pre-existing over-allocation exists.
- **Direct Child Cards & Table**: Displays **Granted P&L %**, **Downline Total (Min)**, and **Max Permitted Now** (excluding siblings' committed shares) across responsive mobile cards and desktop table; renders zero edit controls for `AGENT` (`0.00%` limit, `PLAYER = 0%` fixed).
- **Edit Modal Disclosures & Validation**: Displays **Available allocation: X%**, **Maximum permitted value: X%**, and **Downline commitments (minimum): Y%**, with exact `Decimal.js` live inline warning (`pl-inline-limit-warning`) prior to submit while retaining authoritative backend `422` enforcement (`pl-save-error`).
- **Audit Log Visibility**: Displays child `%` transitions alongside pool deltas (`Agg: X% → Y% • Rem: Z%`), `actorRole`, `reason`, and `Request ID`.
