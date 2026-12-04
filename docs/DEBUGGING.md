# Debugging & Troubleshooting Guide — OD Fun

## 1. Windows PowerShell CLI (`npm.ps1` / `npx.ps1` Blocked)
- If PowerShell blocks `npm` or `npx` due to execution policy, invoke `npm.cmd` and `npx.cmd` directly.

## 2. Health & Connectivity Probe
- Check `GET /api/health` — returns `200 { status: "ok", checks: { postgres: "up", redis: "up" } }` or `503 degraded`.
- Ensure Docker containers `odfun-postgres` and `odfun-redis` are running (`docker compose ps`).

## 3. Financial Reconciliation Triage
- Run `POST /api/v1/reports/reconciliation` (as `MASTER_ADMIN`) or `POST /api/v1/cron/reconcile` (with `CRON_SECRET`) to verify:
  - `UNBALANCED_TRANSACTION`: Header `total_debit != total_credit`.
  - `ACCOUNT_LEDGER_MISMATCH`: `Account` operational balance diverges from `SUM(CREDIT) - SUM(DEBIT)`.
  - `COMMISSION_PAIRWISE_NET_MISMATCH` / `PL_PAIRWISE_NET_MISMATCH`: `ParentChildBalance` diverges from `ledger_entries`.
- **Never** edit `ledger_entries` directly (blocked by SQL triggers); inspect the offending `financial_transaction_id` and post a `REVERSAL` if needed.

## 4. Integration Test Pool Saturation
- `PL_CAP_EXCEEDED` in P&L integration tests indicates `masteradmin`'s 100% P&L pool was consumed by leftover test rows in `odfun_dev`. Ensure new tests clean up or stay within remaining headroom.
