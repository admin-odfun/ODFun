# Testing & Quality Assurance Strategy — OD Fun

## 1. Testing Pyramid & Mandatory Coverage

Because OD Fun handles multi-tier money/Coin flows, P&L splits, and commissions, financial and authorization logic require **100% deterministic automated test coverage** before release.

| Layer | Recommended Tooling | Key Test Scope |
|---|---|---|
| **Unit Tests** | Vitest / Jest | Differential P&L share math, Match Commission (loss-only), Session Commission (all eligible bets), rounding & remainder conservation, entitlement cap validation |
| **Database & Concurrency Integration Tests** | Vitest + Testcontainers / Docker PostgreSQL | Atomic Coin allocations, concurrent double-spend race conditions (`SELECT ... FOR UPDATE`), idempotency key replay, append-only trigger enforcement |
| **API Security & RBAC Tests** | Supertest / Playwright API | Cross-branch isolation (`403` across sibling Masters/Super Agents/Agents), direct-child enforcement, MFA gate, rate limiting, CSRF/session revocation |
| **End-to-End (E2E) Mobile & Desktop** | Playwright (Mobile `390×844` + Desktop `1280×800`) | Login + MFA flow, Hindi-English UI rendering, responsive card-table switching, full Coin → Bet → Settlement → Ledger → Report flow |

---

## 2. Critical Financial Invariant Test Cases (Must Pass in CI)

1. **Coin Conservation:** Parent allocates `5,000` -> parent decreases `5,000`, child increases `5,000`, attempting `parent_balance + 1` fails cleanly with zero mutation.
2. **Concurrent Allocation Race:** Two simultaneous `POST /coins/allocate` requests each spending `80%` of parent's balance -> exactly one succeeds, one fails with `INSUFFICIENT_COINS`.
3. **Idempotent Retry:** Re-sending identical `Idempotency-Key` returns the original result without double-debiting.
4. **Differential P&L Sum:** Across arbitrary valid entitlement chains (including `0%` levels), sum of all retained shares equals exact `100%` of upline net outcome.
5. **Match vs. Session Commission:**
   - Winning Match Bet -> `Match Commission = 0`.
   - Losing Match Bet -> Match Commission generated per bet and distributed per hierarchy entitlements.
   - Winning AND Losing Session Bets -> Session Commission generated per bet from configured % × Bet Amount.
6. **Ledger Immutability:** SQL `UPDATE` or `DELETE` on `ledger_entries` fails at the DB level; reversal creates a compensating entry and preserves history.


---

## Phase 4.0 Financial Core Test Suites

- **Unit (`tests/unit/finance-core.unit.test.ts`)**: `decimal.js` parsing/formatting without float drift, double-entry `DEBIT == CREDIT` validation, all 10 financial endpoint `401`/`403` RBAC checks, `Idempotency-Key` validation/replay/conflict, and self-allocation guards.
- **Integration (`tests/integration/finance-core.integration.test.ts`)**: Real PostgreSQL triggers (`trg_financial_transactions_immutable`, `trg_ledger_entries_immutable`) and `CHECK` constraints, 4-level Coin Allocation chain (`MASTER_ADMIN -> MASTER -> SUPER_AGENT -> AGENT -> PLAYER`), cross-branch `403`, skip-level `403`, inactive user `422`, insufficient balance `422`, concurrent lock serialization (`Promise.allSettled`), `MASTER_ADMIN` transaction reversal & duplicate reversal prevention, upline balance masking, and `runReconciliationCheck()` `PASS` assertion (`0` discrepancies).
- **End-to-End (`tests/e2e/finance-core.spec.ts`)**: Browser workflows for `/wallet`, `/coins` confirmation modal, `/transactions/[transactionId]`, `/ledger` reconciliation check, Branch B cross-branch `403` verification, and `390x844` mobile responsiveness.


---

## Phase 4.1 Test Suites

- **Unit (`tests/unit/phase41-supply-and-users.unit.test.ts`)**: `MASTER_ADMIN`-only Coin Supply authorization (`401`/`403`), zero/negative/precision validation, `Idempotency-Key` replay/conflict, `COIN_SUPPLY` double-entry checks, all active role direct-child creation & skip-level blocks, `confirmPassword` mismatch, duplicate `409`, admin password-reset RBAC, `503 GOOGLE_OAUTH_NOT_CONFIGURED` (hold state), and password-change validation.
- **Integration (`tests/integration/phase41-supply-and-users.integration.test.ts`)**: Live PostgreSQL + Redis execution of manual Coin Supply, concurrent supply serialization, reversal & `PASS (0 discrepancies)` reconciliation, full 5-tier user creation (`Argon2id` verification, `mustChangePassword`, duplicate & skip-level rejection), session revocation on status suspension and password reset.
- **End-to-End (`tests/e2e/phase41-supply-and-users.spec.ts`)**: Verifies Google Sign-In hidden on `/login`, `MASTER_ADMIN` Add Coins modal -> `/ledger` reconciliation -> `/coins` allocation, non-`MASTER_ADMIN` Add Coins absence on `/wallet`, `/users` role-locked creation + first-login forced password change + User Details + Reset Link + Suspend confirmation + zero overflow on mobile `390×844`.


---

## Phase 4.3, 4.3.1 & 4.3.2 Test Suites

- **Unit (`tests/unit/phase43-hierarchy-pl.unit.test.ts`)**: Verifies `SUB_ADMIN` exclusion, `parsePlSharePercentage()`, `AGENT`/`PLAYER` `403` blocks, self/parent/skip-level `403`, Phase 4.3.1 numerical matrix (`49/40/30/25/50` allowed, `51/70` -> `422 PL_CAP_EXCEEDED`), Phase 4.3.2 cumulative Examples A/B (`50% -> 30+15+5=50%`, `6%` rejected; `70% -> 40+20+10=70%`, `11%` rejected), Example C (`DOWNLINE_TOTAL_EXCEEDS_NEW_CAP`), updating existing child (`30->35%` + `15%`), exact `Decimal.js` 4-decimal pool conservation (`33.3333+33.3333+33.3334`), and `A2` downward remediation vs increase rejection.
- **Integration (`tests/integration/phase43-migration-pl.integration.test.ts`)**: Verifies `25` legacy `SUB_ADMIN` archives, frozen Coin/Cash preservation & `PASS` reconciliation (`0` discrepancies), Phase 4.3/4.3.1 regression matrix (`70->50->49/40/30/25/50`, unauthorized `403`s, versioned `user_entitlements` history), and full Phase 4.3.2 live PostgreSQL cumulative pool suite (Examples A/B/C, capacity release on child reduction, simultaneous `Promise.allSettled` sibling allocation race guaranteeing at most one succeeds within cap, full `AuditLog` pool deltas & `Request ID`/`IP`/`UA`/`ActorRole`, and `auditParentPlAllocations() === COMPLIANT`).
- **End-to-End (`tests/e2e/phase43-hierarchy-pl.spec.ts`)**: Mobile (`390×844`) & Desktop (`1280×800`) verification blocking legacy `subadmin_a` login, confirming `/sub-admin/dashboard` returns `404`, configuring `/pl-shares` across `master_a` (`70%`) -> `superagent_a` (`50%`) -> multi-child `agent_a` (`30%`) + `e2e_agtb` (`15%`) + `e2e_agtc` (`6%` rejected inline + `422`, `5%` hits `50.00%` Fully Allocated), verifying `master_a` reduction `50->40%` blocked (`DOWNLINE_TOTAL_EXCEEDS_NEW_CAP`), `agent_a` read-only (`0.00%` limit, `0` edit buttons), `player_a` `403`/redirect, and zero horizontal overflow.


---

## Phase 4.2 Cash Transaction Test Suites

- **Unit (`tests/unit/cash-transactions.unit.test.ts`)**: `401` unauthenticated blocks across all 5 Cash routes, `403` `PLAYER` write restriction & sibling/cross-branch/self blocks, Redis `429` rate limit, missing `Idempotency-Key` & replay/conflict (`409`), decimal/date/payment-method validation, and negative `CASH` net double-entry check.
- **Integration (`tests/integration/cash-transactions.integration.test.ts`)**: Live PostgreSQL + Redis execution verifying single shared `CashTransaction` + `FinancialTransaction` (`CASH_SETTLEMENT`) + 2 `LedgerEntry` rows, opposite participant perspective resolution, PostgreSQL `trg_cash_transactions_immutable` & CHECK constraints, concurrent write serialization (`Promise.allSettled`), suspended account & rollback safety, bidirectional Cash-vs-Coin Wallet & Coin Allocation/Supply separation (`0.0000` wallet mutation), `MASTER_ADMIN` reversal, reports, and `runReconciliationCheck()` = `PASS (0 discrepancies)`.
- **End-to-End (`tests/e2e/cash-transactions.spec.ts`)**: Browser verification of `agent_a` Cash Paid -> unchanged Coin Wallet -> `superagent_a` Cash Received with matching shared `TXN-CASH-...` reference, report tabs, detail view, search/method filters, mobile `390×844` zero horizontal overflow, and Branch B `403` isolation.


---

## Phase 4.2.1 Coin-Only & Transfer Integration Test Suites

- **Unit (`tests/unit/phase421-coin-display.unit.test.ts` & `finance-core.unit.test.ts`)**: Verifies `formatCoins()` / `formatCoinsWithUnit()` without `₹`/`Rs`/`INR`, verifies `wallet.service.ts` `currency: "COINS"` and `coinsUsed` Player Wallet calculation, and executes a recursive source scan across `src/components/**`, `src/app/(portal)/**`, and `src/app/(auth)/**` enforcing **zero** user-facing currency strings.
- **End-to-End (`tests/e2e/phase421-coin-only.spec.ts`)**: Logs into real portal pages (`/` through `/settings/security`, `/wallet`, `/coins`, `/cash-transactions`, `/ledger`, `/users`, `/player/dashboard`), asserts zero rendered `₹`, `Rs.`, `INR`, or `Rupee` text anywhere in the DOM, confirms `<CoinIcon />` SVGs render visibly, executes an instant `agent_a -> player_a` Coin Wallet Transfer (`TXN-COIN-...`), verifies `agent_a` sees *Coins Transferred*, `player_a` sees *Coins Received* + Player Wallet `Coins Used` & gameplay readiness with zero horizontal overflow, and verifies Cash KPIs remain unaffected.

---

## Phase 5–12 Implemented Test Suites

### Unit Tests (`npx vitest run tests/unit` — 10 Files, 60 Tests)
- `tests/unit/phase44-pl-settlement.unit.test.ts` — Differential P&L math, rounding conservation, and snapshot validation.
- `tests/unit/phase6-commission.unit.test.ts` — `MatchCommissionStrategy` (net loss on losing Match bets), `SessionCommissionStrategy` (stake on WIN/LOST Session bets), `CasinoCommissionStrategy` (stake/turnover on WIN/LOST Casino bets), differential hops, and percentage bounds.
- `tests/unit/phase10-hardening.unit.test.ts` — `isAllowedCsrfOrigin`, `verifyCronBearerToken`, and `next.config.ts` HSTS/CSP/Permissions-Policy/`X-Robots-Tag` headers.

### Integration Tests (`npm run test:integration` — 10 Files)
- `tests/integration/phase44-pl-settlement.integration.test.ts` — `OPTION A` bet snapshots, mid-bet P&L isolation, differential settlement, `VOID`, tamper triggers, reversal, and reconciliation.
- `tests/integration/phase6-commission.integration.test.ts` — Cumulative downline commission pool caps, `OPTION A` commission snapshots, Match/Session settlements, reversal, and reconciliation.
- `tests/integration/phase7-casino-commission.integration.test.ts` — `CasinoGameCategoryConfig` overrides, WIN+LOST Casino turnover, reversal, and reconciliation.
- `tests/integration/phase8-reports-qa.integration.test.ts` — Casino fallback rate, concurrent settlement race (`Promise.allSettled`), Session reversal, `bet_commission_snapshots` trigger, cross-branch report isolation, and UTF-8 BOM CSV export.
- `tests/integration/phase10-cron-reconcile.integration.test.ts` — `POST /api/v1/cron/reconcile` (`401` unauthorized vs `200` `CRON_SECRET` reconciliation & cleanup).

### Playwright E2E Tests (`npm run test:e2e`, `mobile-chromium` `390x844` & `desktop-chromium` `1280x800`)
- `tests/e2e/phase5-hindi-dashboards.spec.ts` — 100% Hindi landing page (`5-स्तरीय पदानुक्रम`) & all 5 role dashboards.
- `tests/e2e/phase6-commissions.spec.ts` — Hindi `/commissions` (Match/Session/Casino KPIs, filters, policy modal) & `PLAYER` `403` block.
- `tests/e2e/phase8-reports.spec.ts` — Hindi `/reports` hub tabs, CSV download, and `PLAYER` `403` block on `/api/v1/reports/parent-child`.
