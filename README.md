# ODFun

OD Fun — Role-Based Financial, Betting, P&L & Commission Management Platform.

---

## Project Status (Phases 1–10 Completed)

**OD Fun** is a production-hardened, role-based, 5-tier management platform uniting **Users & Hierarchy**, **Coins (`1 Coin = 1 INR` internal parity, Coins-only UI)**, **Differential P&L Share Distribution (`OPTION A` Bet Snapshots)**, **Match, Session & Casino Commissions (with per-category overrides)**, **Immutable Double-Entry Ledger**, **Cash Settlements**, **Unified Financial Reports & CSV Export**, and **Security Hardening**, built with a **100% Hindi user-facing interface** for mobile and desktop.

### Implemented Capabilities
- **5-Tier Role Hierarchy & RBAC:** `MASTER_ADMIN → MASTER → SUPER_AGENT → AGENT → PLAYER` (`SUB_ADMIN` archived non-destructively; `CLIENT` migrated to `PLAYER`). Strict direct-parent creation and closure-table (`user_hierarchy_paths`) branch isolation.
- **Authentication & Security Hardening:** Argon2id password hashing, `httpOnly` `odfun_session` cookies, TOTP 2FA, Redis sliding-window rate limiting, `src/middleware.ts` CSRF `Origin`/`Referer` validation, HSTS/CSP/Permissions-Policy/`X-Robots-Tag` headers, and constant-time `CRON_SECRET` verification.
- **Immutable Double-Entry Financial Core:** `financial_transactions` + append-only `ledger_entries` across 8 isolated buckets (`COINS`, `WALLET`, `EXPOSURE`, `PL_SHARE`, `MATCH_COMM`, `SESSION_COMM`, `CASINO_COMM`, `CASH`), `Decimal.js` (`ROUND_HALF_EVEN`), `SELECT ... FOR UPDATE`, idempotency keys, and `MASTER_ADMIN` reversals.
- **P&L & Commission Engines:** Bet placement `OPTION A` snapshots (`bet_pl_snapshots`, `bet_commission_snapshots` with SQL append-only triggers), cumulative downline pool caps, Match Commission (net loss on losing bets), Session Commission (stake on all settled bets), and Casino Commission (turnover/stake + `casino_game_category_configs`).
- **Financial Reports, Reconciliation & Ops:** `/reports` hub + 5,000-row batched UTF-8 BOM CSV export, `POST /api/v1/cron/reconcile`, `/api/health`, GitHub Actions CI (`.github/workflows/ci.yml`), and `scripts/backup-postgres.sh`.

### Local Quick Start
```bash
# 1. Start PostgreSQL 16 & Redis 7
docker compose up -d

# 2. Configure local environment
cp .env.example .env

# 3. Install dependencies, apply migrations & seed dev/test hierarchy
npm install
npx prisma migrate deploy
npm run db:seed

# 4. Run development server & verification
npm run dev
npm run typecheck
npm run lint
npx vitest run tests/unit
npm run test:integration
npm run test:e2e
```

---

## Complete Documentation Index

| # | Document | Purpose |
|---|---|---|
| 1 | [Agents.md](./Agents.md) | AI/Developer engineering rules, RBAC boundaries, and verification commands |
| 2 | [BRD.md](./docs/BRD.md) | Business Requirements Document & confirmed Phase 4–8 financial rules |
| 3 | [PRD.md](./docs/PRD.md) | Product vision, personas, and scope |
| 4 | [FEATURES.md](./docs/FEATURES.md) | Complete Phase 1–10 role-wise feature inventory |
| 5 | [DESIGN.md](./docs/DESIGN.md) | 100% Hindi UI design system, Coins-only policy, and responsive layouts |
| 6 | [UI-UX.md](./docs/UI-UX.md) | Visual tokens, typography, and component standards |
| 7 | [UI-NAVIGATION-MAP.md](./docs/UI-NAVIGATION-MAP.md) | Responsive navigation & route map |
| 8 | [PAGES-AND-MODULES.md](./docs/PAGES-AND-MODULES.md) | Role-wise dashboards, routes, and portal modules |
| 9 | [ARCHITECTURE.md](./docs/ARCHITECTURE.md) | System architecture, middleware, services, and tech stack |
| 10 | [ARCHITECTURE-DECISIONS.md](./docs/ARCHITECTURE-DECISIONS.md) | Architecture Decision Records (`ADR-001` to `ADR-007`) |
| 11 | [DATABASE.md](./docs/DATABASE.md) | PostgreSQL schema, Phase 1–8 migrations, indexes, and triggers |
| 12 | [DATABASE-ERD.md](./docs/DATABASE-ERD.md) | Relational ERD, keys, and transaction boundaries |
| 13 | [API.md](./docs/API.md) | Complete REST API reference (`/api/health`, `/api/v1/**`) |
| 14 | [AUTH.md](./docs/AUTH.md) | Argon2id, TOTP MFA, CSRF Origin middleware, and Cron auth |
| 15 | [USER-ROLES.md](./docs/USER-ROLES.md) | 5-tier role hierarchy & branch isolation |
| 16 | [PERMISSION-MATRIX.md](./docs/PERMISSION-MATRIX.md) | Granular server-side role & scope permission matrix |
| 17 | [BUSINESS-LOGIC.md](./docs/BUSINESS-LOGIC.md) | Confirmed financial formulas & pending stakeholder items |
| 18 | [FINANCIAL-ARCHITECTURE.md](./docs/FINANCIAL-ARCHITECTURE.md) | Ledger invariants, accounting buckets, and reconciliation |
| 19 | [FINANCIAL-FLOWS.md](./docs/FINANCIAL-FLOWS.md) | Sequence & waterfall diagrams for Coins, P&L, Commissions & Cash |
| 20 | [AUDIT-LOG.md](./docs/AUDIT-LOG.md) | Immutable security & financial audit trail |
| 21 | [INTEGRATIONS.md](./docs/INTEGRATIONS.md) | Google OAuth, CSV export, Casino categories, and external feed placeholders |
| 22 | [MCP.md](./docs/MCP.md) | Model Context Protocol (MCP) status and developer tooling notes |
| 23 | [SETUP.md](./docs/SETUP.md) | Local, staging, environment variables, and backup/restore setup |
| 24 | [DEPLOYMENT.md](./docs/DEPLOYMENT.md) | Production checklist, CI/CD, PITR backups, and monitoring |
| 25 | [TESTING.md](./docs/TESTING.md) | Unit, integration, Playwright E2E, and reconciliation test suite |
| 26 | [DEBUGGING.md](./docs/DEBUGGING.md) | Troubleshooting guide, reconciliation triage, and Windows CLI notes |
| 27 | [PLAN.md](./docs/PLAN.md) | Phased execution roadmap (Phases 1–12+) |
| 28 | [DEVELOPMENT-PLAN.md](./docs/DEVELOPMENT-PLAN.md) | Historical phase-by-phase delivery log |
| 29 | [PROJECT-AUDIT.md](./docs/PROJECT-AUDIT.md) | Initial Phase 1 repository & environment audit |
| 30 | [SEO.md](./docs/SEO.md) | Public landing SEO vs. private portal `noindex` governance |
