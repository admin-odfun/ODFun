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

## Phase 3: Foundation, Database, Auth & Hierarchy Core *(Completed & Runtime Verified)*
**Completed Foundation:**
1. Initialized Next.js 15 App Router (TypeScript), Tailwind CSS v4, shadcn/ui-style primitives, Zod, `decimal.js`, Vitest, Playwright, and `docker-compose.yml` (PostgreSQL 16 + Redis 7).
2. Implemented `prisma/schema.prisma` and `prisma/migrations/0001_init/migration.sql` with `user_hierarchy_paths` closure table, `accounts`, `parent_child_balances`, `user_entitlements`, `CHECK` constraints, append-only triggers on `ledger_entries` & `audit_logs`, `/api/health`, and idempotent dev/test `prisma/seed.ts`.
3. Implemented Auth & Security (`src/server/auth/*`, `/api/v1/auth/*`): Argon2id login, HTTP-only sessions, Google OAuth 2.0 PKCE (pending OAuth client credentials), TOTP 2FA/MFA + backup codes, password reset tokens, device/session revocation, login history, and Redis rate limiting.
4. Implemented Hierarchy & Server-Side RBAC (`src/server/rbac/*`, `/api/v1/users/*`, `/api/v1/hierarchy/*`) and mobile-first bilingual (`hi-en`/`en`) UI shell with OD Fun brand logo, uncropped favicons, 10% center watermark, branded loader, and cricket visual theme.
5. **Phase 3.2 Runtime Verification:** `db:migrate:deploy` (`0001_init`), idempotent `db:seed`, Redis `PING`, `/api/health`, `typecheck`, `lint`, `24/24` unit/HTTP-RBAC tests, `4/4` PostgreSQL integration tests, `next build` (`39/39` routes), and `8/8` Playwright E2E tests (mobile & desktop) all passed.
6. **Phase 3 Boundary Preserved:** No Coin minting/allocation, P&L share calculations, Match/Session/Casino commissions, or betting settlements implemented yet.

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
3. Build all 5 active role-specific Dashboards (`Master Admin`, `Master`, `Super Agent`, `Agent`, `Client/Player`) and Reports/Statements pages.
4. Configure SEO metadata, `robots.txt`, `noindex` headers for private portals, and `audit_logs` viewer.

---

## Phase 6: End-to-End Verification, Hardening & Production Launch
**Execution Order:**
1. Run full automated unit, concurrency, RBAC security, and mobile/desktop Playwright E2E test suites.
2. Perform reconciliation audit and security review (OWASP checklist, rate-limit verification, secret check).
3. Configure CI/CD, managed PostgreSQL + Redis, PITR backups, monitoring, and deploy Staging -> Production.


---

## Phase 4.0 Status — Financial Core Foundation (Completed Implementation)
- **Completed**: Incremental migration `0002_phase4_financial_core` (`FinancialTransaction`, `LedgerAccountScope`, `OPENING_BALANCE`, balanced & immutability DB triggers), financial services (`ledger.service.ts`, `wallet.service.ts`, `coin-allocation.service.ts`, `reconciliation.service.ts`), 10 RBAC-enforced financial API routes, bilingual mobile-first UI (`/wallet`, `/coins`, `/ledger`, `/transactions/[transactionId]`, dashboard Wallet KPI card), unit/integration/E2E test suites, and Phase 4.0 documentation updates.
- **Scope Exclusions Maintained**: P&L Sharing Engine, Match/Session/Casino Commissions, Cash Transactions module, and Betting Settlement remain scheduled for Phase 4.1+.


---

## Phase 4.1 Status — Master Admin Coin Supply & Hierarchical User Management
- **Completed**: Incremental migration `0003_phase4_1_supply_and_users` (`COIN_SUPPLY` category & `user_credentials.must_change_password`), `coin-supply.service.ts` + reconciliation breakdown, `/api/v1/coins/supply*` APIs, `/wallet` Add Coins + Coin Supply History UI for `MASTER_ADMIN`, Google OAuth placed cleanly on hold (`GOOGLE_OAUTH_ENABLED = false`), enhanced `/users` provisioning/details/filter/reset UI + `/api/v1/users/[userId]/password-reset` & `/api/v1/auth/password/change`, unit/integration/E2E test suites, and documentation across all 12 files.
- **Deferred Scope Maintained**: Cash Transaction Engine, P&L Sharing, Match/Session/Casino Commissions, Betting Settlement, and Google OAuth credential activation remain deferred to subsequent phases.


---

## Phase 4.2 Status — Real Cash Transaction Engine (Implemented)
- **Completed**: Incremental migration `0004_phase4_2_cash_transactions` (extensible `CashPaymentMethod` & `CashTransactionStatus` enums, shared payer/receiver FKs, `financial_transaction_id` link, CHECK constraints, and immutability trigger), `cash-transaction.service.ts` + `CASH_SETTLEMENT` reversal & `CASH` conservation reconciliation support, 5 RBAC-enforced REST APIs (`/api/v1/cash/*`), bilingual responsive UI (`/cash-transactions`, `/cash-transactions/new`, `/cash-transactions/[transactionId]`), unit/integration/E2E test suites, and documentation updates across all 10 affected `/docs/*.md` files.


---

## Phase 4.3, 4.3.1 & 4.3.2 Status — Role Hierarchy Refactor & Cumulative Downline P&L Pool (Implemented)
- **Completed**: Non-destructive migration `0005_phase4_3_remove_subadmin_and_pl_config` removing `SUB_ADMIN` from Prisma/PostgreSQL `"UserRole"` enum, snapshotting all `25` legacy accounts in `legacy_sub_admin_archives`, freezing non-zero Coin/Cash balances, reparenting `45` `MASTER` accounts directly under `MASTER_ADMIN`, and implementing Cumulative Downline P&L Allocation Pool (`pl-share.service.ts` with exact `Decimal.js` pool math, `FOR UPDATE` locking + hierarchy revalidation, `PL_CAP_EXCEEDED` & `DOWNLINE_TOTAL_EXCEEDS_NEW_CAP` enforcement, `A2` strict downward remediation support, `auditParentPlAllocations()`, enriched `/pl-shares` + role dashboard cumulative KPIs & modal disclosures, and `PL_SHARE_CONFIG_UPDATED` audit trail recording pool deltas + `actorRole`/`requestId`/`ipAddress`/`userAgent`).
- **Unresolved Rules & Deferred Scope**: Two-party Cash Confirmation workflow (`CONFIRMED` / `REJECTED`), `Q7` (Cash vs. Coin/P&L clearing), and Phase 5 P&L settlement execution/payout formulas (`Q8` bet-time snapshot, `settlementExecutionActive = false`) remain deferred pending Phase 5. Match/Session/Casino Commissions, Betting Settlement, Payment Gateway integration, and Google OAuth remain deferred to subsequent phases.


---

## Phase 4.2.1 Status — Coin Wallet Transfer Integration & Global Coin-Only Display (Implemented)
- **Completed**: Custom metallic-gold `<CoinIcon />` + `<CoinAmount />` (`src/components/brand/CoinIcon.tsx`), `formatCoins()` / `formatCoinsWithUnit()` (`format-helpers.ts`), global removal of every user-facing `₹`/`Rs.`/`INR`/`Rupee` display across all frontend routes & API presentation fields, Player Game Wallet `coinsUsed` + Session-wise/Bet-by-Bet ready summary (`wallet.service.ts`, `/wallet`, `/player/dashboard`), `/users` → `/coins?target=` direct Coin transfer integration, viewer-perspective transfer badges (`Coins Transferred` vs `Coins Received`), unit/currency-audit & Playwright E2E tests, and documentation updates across all 9 affected specs.
- **Database Preservation**: Zero schema migrations or ledger edits required (`0001`–`0004` untouched); financial reconciliation preserved at `0` discrepancies.


---

## Phase 4.4 — P&L Settlement Engine & PLAYER Role Renaming (Verified)

- Migrated `UserRole.CLIENT` -> `PLAYER` (`0006_phase4_4_player_role_and_pl_settlement`), preserving all existing users, balances, and historical audit logs.
- Implemented `OPTION A` immutable bet placement snapshots (`bet_pl_snapshots` + `bets.entitlement_snapshot`), `createMarketForAdmin`, `placePlayerBetWithSnapshot`, `settleMarketAndPostPl`, `queryPlSettlementReportForActor`, `PL_SHARE` reversals, and full reconciliation parity checks.
- Added `/api/v1/markets`, `/api/v1/markets/[marketId]/settle`, `/api/v1/bets`, `/api/v1/reports/pl`, `/pl-settlements` UI, and `PLAYER` bet workbench on `/wallet`.
- Match/Session/Casino Commissions remain separate and deferred to Phase 5 (pending explicit user approval).
