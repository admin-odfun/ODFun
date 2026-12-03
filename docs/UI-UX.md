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
