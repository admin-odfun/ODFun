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

## 4. Visual System & Accessibility

- **Typography:** Clean sans-serif (`Inter` / `Noto Sans Devanagari` fallback) + `tabular-nums` for all balances, odds, and ledger rows.
- **Semantic Color Coding:**
  - **Credit / Profit / Receivable:** Emerald green (`#10B981` / accessible dark contrast)
  - **Debit / Loss / Payable:** Rose/Crimson (`#EF4444`)
  - **Coins / Primary Brand Action:** Indigo / Slate-Navy
  - **Pending / Exposure / Warning:** Amber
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
