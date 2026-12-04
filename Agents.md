# Agents.md — OD Fun Engineering & AI Agent Guardrails

## 1. Permanent Architecture & Business Invariants
- **5-Tier Hierarchy:** `MASTER_ADMIN → MASTER → SUPER_AGENT → AGENT → PLAYER`. Never reintroduce `SUB_ADMIN` or `CLIENT`.
- **Direct-Parent Enforcement:** Every user creation, status update, Coin allocation, P&L share update, and Commission policy update applies strictly to direct children (`target.parentId === actor.id`).
- **Financial Precision:** Use `Decimal.js` (`precision: 28`, `ROUND_HALF_EVEN`) and PostgreSQL `NUMERIC(18, 4)`. Never use JavaScript `Number` for money or Coin math.
- **Bucket Isolation:** Keep `COINS`, `WALLET`, `EXPOSURE`, `PL_SHARE`, `MATCH_COMM`, `SESSION_COMM`, `CASINO_COMM`, and `CASH` strictly separated.
- **Immutable Ledger & Snapshots:** Never mutate `ledger_entries`, `financial_transactions` (except `POSTED -> REVERSED`), `bet_pl_snapshots`, or `bet_commission_snapshots`. Use `REVERSAL` transactions only.
- **100% Hindi & Coins-Only UI:** All user-facing text must be in Hindi (technical terms like `Coins`, `P&L`, `ID`, `OTP`, `API` allowed). Never render `₹`, `Rs.`, or `INR`.

## 2. Verification Commands (Windows PowerShell)
- Use `npm.cmd` / `npx.cmd` instead of `npm` / `npx` when `ps1` execution policy blocks scripts.
- `npm.cmd run typecheck`
- `npm.cmd run lint`
- `npx.cmd vitest run tests/unit`
- `npm.cmd run test:integration`
- `npm.cmd run test:e2e`
- `npm.cmd run build`
