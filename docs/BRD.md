# Business Requirements Document (BRD) — OD Fun

## 1. Business Overview
OD Fun is a multi-tier hierarchy management, Coin distribution, Cash accounting, Betting, P&L Settlement, and Commission platform operating under `MASTER_ADMIN → MASTER → SUPER_AGENT → AGENT → PLAYER`.

## 2. Confirmed Business Rules (Phases 1–10)
1. **Coin Valuation & Display:** `1 Coin = 1 INR` internal accounting parity (`NUMERIC(18, 4)`), displayed strictly as **Coins** (`<CoinIcon />`) across the UI.
2. **Master Admin Coin Supply (`Q2` Resolved):** Exclusively `MASTER_ADMIN` mints Coins via `POST /api/v1/coins/supply` (`SYSTEM_TREASURY DEBIT → MASTER_ADMIN CREDIT`).
3. **Coin Reclaim (`Q1` Pending):** Direct-parent-to-child allocation only; `COIN_RECLAIM` remains gated behind `RECLAIM_PENDING_CONFIRMATION`.
4. **Cash Separation (`Q7` Partial):** `CashTransaction` (`CASH` bucket) tracks real-money `CASH_RECEIVED` / `CASH_PAID` without altering Coin Wallet, P&L, or Commissions.
5. **P&L Share & `OPTION A` Snapshots (`Q8` Resolved):**
   - Cumulative downline pool cap (`SUM(active direct children) <= parent%`) enforced with `Decimal.js`; `PLAYER` fixed at `0.0000%`.
   - `BetPlSnapshot` freezes the ancestor chain at Bet Placement; settlement distributes `100%` of `-playerNetPl` differentially across `MASTER_ADMIN..AGENT`.
6. **Match Commission (`Q3` Resolved):** Triggers **only** on settled losing `MATCH` bets (`status = LOST`) calculated on Player Net Loss (`|playerNetPl|`). Winning, void, cancelled, and open bets generate `0`.
7. **Session Commission (`Q4` Resolved):** Triggers on **all** settled `SESSION` bets (`WON` & `LOST`) calculated on full Stake (`bet.stake`).
8. **Casino Commission (Phase 7 Resolved):** Triggers on **all** settled `CASINO` bets (`WON` & `LOST`) calculated on full Turnover/Stake (`bet.stake`), supporting per-category/provider overrides (`CasinoGameCategoryConfig`) with fallback to `UserEntitlement.casinoCommPct`.
9. **Commission Distribution & Snapshots:** Differential (`node% - child%`) with cumulative downline pool caps, pairwise `Parent DEBIT → Child CREDIT` ledger postings, and `OPTION A` Bet Placement snapshots (`BetCommissionSnapshot`).
10. **Language Policy:** 100% Hindi user-facing interface.
