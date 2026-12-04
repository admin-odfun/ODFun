# Features Inventory — OD Fun (Phases 1–10)

| Module | Implemented Features | Authorized Roles |
|---|---|---|
| **Authentication & Security** | Password login (Argon2id), TOTP 2FA + backup codes, session revocation, login history, rate limiting, CSRF Origin middleware, HSTS/CSP headers | All Authenticated |
| **User & Hierarchy Management** | Direct-child creation, status lock/unlock/suspend, admin password reset, closure-table network tree (`/users`, `/hierarchy`) | `MASTER_ADMIN → AGENT` |
| **Coin Wallet & Transfers** | `MASTER_ADMIN` manual `COIN_SUPPLY`, direct-child `COIN_ALLOCATION`, `PLAYER` Game Wallet (`walletBalance` + `exposureLocked`) | `MASTER_ADMIN → PLAYER` |
| **Cash Ledger** | Pairwise `CHILD_TO_PARENT` / `PARENT_TO_CHILD` cash recording, opposite perspectives (`CASH_RECEIVED` / `CASH_PAID`), `Cash` reports | All (branch-scoped) |
| **Markets, Bets & P&L** | Admin market creation (`MATCH`, `SESSION`, `CASINO`), `PLAYER` bet placement with `OPTION A` snapshots, atomic settlement, cumulative P&L pool config | Admin settles; `PLAYER` bets; `MASTER_ADMIN..AGENT` view P&L |
| **Commission Engine** | Match (net loss), Session (stake), Casino (turnover + category overrides), cumulative pool caps, `/commissions` Hindi workbench | `MASTER_ADMIN → AGENT` (`PLAYER` blocked `403`) |
| **Financial Reports & Export** | `/reports` hub: 6-bucket Parent-Child statement, Date/Period Summary (`DAY`/`WEEK`/`MONTH`), Reversal report, Complete Activity, Bet Settlement, and 5,000-row UTF-8 BOM CSV export | All (branch-scoped; `parent-child` `MASTER_ADMIN..AGENT` only) |
| **Reconciliation & Reversals** | Double-entry `REVERSAL`, live & scheduled (`POST /api/v1/cron/reconcile`) conservation & parity checks | `MASTER_ADMIN` (or `CRON_SECRET`) |
