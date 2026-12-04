# Project Roadmap & Phase Plan — OD Fun

## Completed Phases
- **Phases 1–3:** Architecture, PostgreSQL schema (`0001_init`), Argon2id auth, TOTP MFA, session revocation, closure-table RBAC.
- **Phases 4.0–4.2.1:** Double-entry `FinancialTransaction`/`LedgerEntry`, `MASTER_ADMIN` `COIN_SUPPLY`, pairwise `CASH` transactions, Coins-only `<CoinIcon />` UI.
- **Phases 4.3–4.4:** `SUB_ADMIN` archival & `MASTER` reparenting, `CLIENT → PLAYER` migration, cumulative downline P&L pool caps, `OPTION A` `BetPlSnapshot` & differential P&L settlement.
- **Phase 5:** 100% Hindi UI standardization & 5 role-based dashboards.
- **Phase 6:** Match Commission (net loss) & Session Commission (stake) + `BetCommissionSnapshot` (`OPTION A`).
- **Phase 7:** Casino Commission (turnover/stake) + `CasinoGameCategoryConfig` per-category overrides.
- **Phase 8:** Unified `/reports` hub, 5,000-row UTF-8 BOM CSV export, `trg_bet_commission_snapshots_immutable`, Hindi error fixes.
- **Phase 9–10:** Production Readiness Audit + Security Hardening (HSTS/CSP, CSRF `Origin` middleware, `POST /api/v1/cron/reconcile`, GitHub Actions CI, `scripts/backup-postgres.sh`, `npm audit fix`).
- **Phase 11–12:** Complete 15-file documentation audit, test isolation fixes, and full documentation synchronization.

## Remaining Staging & Production Milestones
- Isolated PostgreSQL backup/restore drill (`scripts/backup-postgres.sh` -> empty test DB -> `prisma migrate deploy`).
- Provision staging/production SSL, managed Postgres/Redis, SMTP mailer (for forgot-password), APM/monitoring, and external cron scheduler.
- Plan major-version upgrades (`next@16.5+`, `zod@4.6.7+`) to clear remaining `npm audit --omit=dev` advisories.
