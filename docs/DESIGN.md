# Design System & UI Specification — OD Fun

## 1. Visual & Brand Identity
- **Theme:** Deep Navy (`#06122E`), Slate surfaces, Amber/Gold (`CoinIcon`) accents, Emerald/Red semantic status badges.
- **Coins-Only Display (`src/components/finance/format-helpers.ts`):** `formatCoins()` formats Indian-grouped numbers (`en-IN`) paired with `<CoinIcon />`. Currency symbols (`₹`, `Rs.`, `INR`) are strictly prohibited in UI output.

## 2. 100% Hindi UI Policy
- All headings, navigation items, KPI cards, table columns, filters, modals, loading/empty states, and error fallbacks are written in clear Hindi (`hi-en` dictionary in `src/lib/i18n/dictionaries.ts`).
- Technical identifiers (`Coins`, `P&L`, `ID`, `OTP`, `TOTP`, `API`, `CSV`, `Ref`) remain in English where appropriate.
- API errors return `error.messageHiEn` via `toFinanceHttpError` / `jsonError` and are displayed in Hindi across all client views.

## 3. Responsive Layout (`PortalShell.tsx`)
- **Desktop (`>= 1024px`):** Persistent left sidebar (`w-64`) + scrollable main workspace.
- **Mobile (`390×844` tested):** Top bar + slide-out navigation drawer + bottom navigation bar with zero horizontal overflow (`scrollWidth <= innerWidth`).
- **Role-Scoped Navigation:** `PLAYER` sees Dashboard, Wallet, Cash, Ledger, Reports (`/reports` own tabs), and Security; `MASTER_ADMIN..AGENT` additionally see Coins, P&L Shares, P&L Settlements, Commissions (`/commissions`), Users, and Hierarchy.
