# Phased Development Plan — OD Fun

## Phase 1: Project Audit & Requirement Finalization *(Completed)*
- Repository & environment audit (`PROJECT-AUDIT.md`)
- Initial 17-document product, financial, database, UI/UX, auth, SEO, testing & deployment suite (`/docs/*`)

---

## Phase 2: Architecture Review & Finalization *(Current Phase — Completed for Review)*
- Cross-document consistency audit across `README.md` and all `/docs/*` specifications
- Finalized ADRs (`ARCHITECTURE-DECISIONS.md`), sequence/waterfall flows (`FINANCIAL-FLOWS.md`), full RBAC matrix (`PERMISSION-MATRIX.md`), complete ERD (`DATABASE-ERD.md`), and mobile-first navigation map (`UI-NAVIGATION-MAP.md`)
- Pending stakeholder sign-off on **Unresolved Questions (Q1–Q10 in `BUSINESS-LOGIC.md`)** and **Proposed Stack (`ARCHITECTURE.md`)** before coding begins

---

## Phase 3: Foundation, Database, Auth & Hierarchy Core
**Execution Order:**
1. Initialize Next.js (TypeScript) + Tailwind CSS + shadcn/ui + ESLint/Vitest/Playwright + Docker Compose (PostgreSQL 16 + Redis) using `npm`.
2. Implement PostgreSQL schema, `user_hierarchy_paths` closure table, `accounts`, `parent_child_balances`, `user_entitlements`, append-only `ledger_entries` & `audit_logs` triggers, and seed `Master Admin`.
3. Implement Auth & Security module: Email/Username + Argon2id login, Google Sign-In, TOTP 2FA/MFA, password reset, active session/device management, Redis rate limiting.
4. Implement Hierarchy & User Management API + server-side RBAC/branch-isolation middleware + automated security tests.

---

## Phase 4: Financial Engines (Coins, Ledger, P&L Share, Commissions & Cash)
**Execution Order:**
1. Implement `LedgerService` (atomic transactions, ordered `SELECT ... FOR UPDATE`, `Idempotency-Key`, reversal/adjustment flow).
2. Implement `CoinService` (Parent → direct child INR-pegged Coin allocation + unique `transaction_ref`).
3. Implement `PLShareCalculator` (configurable cumulative entitlements & differential retention) + unit/property tests.
4. Implement `CommissionEngine` (Match Commission loss-only per bet, Session Commission all eligible bets per bet, Casino Commission extensible interface) + tests.
5. Implement Cash Transactions & pairwise Receivable/Payable (`Lena`/`Dena`) engine + daily reconciliation job.

---

## Phase 5: Games/Markets Integration & Mobile-First Role Dashboards
**Execution Order:**
1. Build Match, Session & Casino (placeholder) Market & Bet placement/settlement workflows (Client/Player bet slip, exposure lock, atomic settlement triggering P&L & Commissions).
2. Build Bilingual (`hi-en` / `en`) Mobile-First UI Shell (bottom navigation, drawer, desktop sidebar, responsive card-table components, loading/empty/error/confirm states).
3. Build all 6 role-specific Dashboards (`Master Admin`, `Sub Admin`, `Master`, `Super Agent`, `Agent`, `Client/Player`) and Reports/Statements pages.
4. Configure SEO metadata, `robots.txt`, `noindex` headers for private portals, and `audit_logs` viewer.

---

## Phase 6: End-to-End Verification, Hardening & Production Launch
**Execution Order:**
1. Run full automated unit, concurrency, RBAC security, and mobile/desktop Playwright E2E test suites.
2. Perform reconciliation audit and security review (OWASP checklist, rate-limit verification, secret check).
3. Configure CI/CD, managed PostgreSQL + Redis, PITR backups, monitoring, and deploy Staging -> Production.
