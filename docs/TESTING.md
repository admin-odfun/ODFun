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
- **Integration (`tests/integration/finance-core.integration.test.ts`)**: Real PostgreSQL triggers (`trg_financial_transactions_immutable`, `trg_ledger_entries_immutable`) and `CHECK` constraints, 4-level Coin Allocation chain (`MASTER_ADMIN -> MASTER -> SUPER_AGENT -> AGENT -> CLIENT`), cross-branch `403`, skip-level `403`, inactive user `422`, insufficient balance `422`, concurrent lock serialization (`Promise.allSettled`), `MASTER_ADMIN` transaction reversal & duplicate reversal prevention, upline balance masking, and `runReconciliationCheck()` `PASS` assertion (`0` discrepancies).
- **End-to-End (`tests/e2e/finance-core.spec.ts`)**: Browser workflows for `/wallet`, `/coins` confirmation modal, `/transactions/[transactionId]`, `/ledger` reconciliation check, Branch B cross-branch `403` verification, and `390x844` mobile responsiveness.


---

## Phase 4.1 Test Suites

- **Unit (`tests/unit/phase41-supply-and-users.unit.test.ts`)**: `MASTER_ADMIN`-only Coin Supply authorization (`401`/`403`), zero/negative/precision validation, `Idempotency-Key` replay/conflict, `COIN_SUPPLY` double-entry checks, all active role direct-child creation & skip-level blocks, `confirmPassword` mismatch, duplicate `409`, admin password-reset RBAC, `503 GOOGLE_OAUTH_NOT_CONFIGURED` (hold state), and password-change validation.
- **Integration (`tests/integration/phase41-supply-and-users.integration.test.ts`)**: Live PostgreSQL + Redis execution of manual Coin Supply, concurrent supply serialization, reversal & `PASS (0 discrepancies)` reconciliation, full 5-tier user creation (`Argon2id` verification, `mustChangePassword`, duplicate & skip-level rejection), session revocation on status suspension and password reset.
- **End-to-End (`tests/e2e/phase41-supply-and-users.spec.ts`)**: Verifies Google Sign-In hidden on `/login`, `MASTER_ADMIN` Add Coins modal -> `/ledger` reconciliation -> `/coins` allocation, non-`MASTER_ADMIN` Add Coins absence on `/wallet`, `/users` role-locked creation + first-login forced password change + User Details + Reset Link + Suspend confirmation + zero overflow on mobile `390×844`.


---

## Phase 4.3 & 4.3.1 Test Suites

- **Unit (`tests/unit/phase43-hierarchy-pl.unit.test.ts`)**: Verifies `SUB_ADMIN` completely excluded from `UserRole` and hierarchy maps, `POST /api/v1/users` rejects `role: "SUB_ADMIN"` (`400`), `parsePlSharePercentage()` decimal validation (`0..100`), `AGENT`/`CLIENT` share mutation blocks (`403`), self-edit (`403 SELF_PL_EDIT_FORBIDDEN`), parent/ancestor/skip-level edit (`403 NOT_DIRECT_CHILD`), downline reduction block (`422 DOWNLINE_SHARE_EXCEEDS_NEW_PCT`), and the Phase 4.3.1 numerical matrix (`50%` cap -> `49, 40, 30, 25, 50` valid; `51, 70` -> `422 PL_CAP_EXCEEDED`).
- **Integration (`tests/integration/phase43-migration-pl.integration.test.ts`)**: Verifies all `25` legacy `SUB_ADMIN` accounts snapshotted in `legacy_sub_admin_archives`, frozen Coins (`128,950`) & Cash (`42,000` `cashNet`) preserved with `0`-discrepancy `runReconciliationCheck()`, `45` `MASTER` accounts reparented directly under `MASTER_ADMIN`, the end-to-end Phase 4.3.1 chain (`MASTER_ADMIN -> MASTER (70%) -> SUPER_AGENT (50%) -> AGENT (49/40/30/25/50 allowed, 51 & 70 rejected 422)`), self/parent/sibling/cross-branch/skip-level/`AGENT`/`CLIENT` `403`s, downline reduction guards (`DOWNLINE_SHARE_EXCEEDS_NEW_PCT`), versioned `user_entitlements` preservation, full `PL_SHARE_CONFIG_UPDATED` audit log metadata (`requestId`, `actorRole`, `ipAddress`, `userAgent`), concurrent update serialization (`Promise.allSettled`), and zero Coin/Cash side effects.
- **End-to-End (`tests/e2e/phase43-hierarchy-pl.spec.ts`)**: Mobile (`390×844`) & Desktop (`1280×800`) verification blocking legacy `subadmin_a` login, confirming `/sub-admin/dashboard` returns `404`, verifying `MASTER_ADMIN` creates direct `MASTER`, configuring `/pl-shares` for `master_a` (`70%`) -> `superagent_a` (`50%`) -> `agent_a` (`51%`/`70%` rejected `422` + inline cap warning -> `40%` saved with audit `Req:`), verifying `agent_a` read-only (`0.00%` limit, 0 edit buttons) & `player_a` `403` / redirect with zero horizontal overflow.


---

## Phase 4.2 Cash Transaction Test Suites

- **Unit (`tests/unit/cash-transactions.unit.test.ts`)**: `401` unauthenticated blocks across all 5 Cash routes, `403` `CLIENT` write restriction & sibling/cross-branch/self blocks, Redis `429` rate limit, missing `Idempotency-Key` & replay/conflict (`409`), decimal/date/payment-method validation, and negative `CASH` net double-entry check.
- **Integration (`tests/integration/cash-transactions.integration.test.ts`)**: Live PostgreSQL + Redis execution verifying single shared `CashTransaction` + `FinancialTransaction` (`CASH_SETTLEMENT`) + 2 `LedgerEntry` rows, opposite participant perspective resolution, PostgreSQL `trg_cash_transactions_immutable` & CHECK constraints, concurrent write serialization (`Promise.allSettled`), suspended account & rollback safety, bidirectional Cash-vs-Coin Wallet & Coin Allocation/Supply separation (`0.0000` wallet mutation), `MASTER_ADMIN` reversal, reports, and `runReconciliationCheck()` = `PASS (0 discrepancies)`.
- **End-to-End (`tests/e2e/cash-transactions.spec.ts`)**: Browser verification of `agent_a` Cash Paid -> unchanged Coin Wallet -> `superagent_a` Cash Received with matching shared `TXN-CASH-...` reference, report tabs, detail view, search/method filters, mobile `390×844` zero horizontal overflow, and Branch B `403` isolation.


---

## Phase 4.2.1 Coin-Only & Transfer Integration Test Suites

- **Unit (`tests/unit/phase421-coin-display.unit.test.ts` & `finance-core.unit.test.ts`)**: Verifies `formatCoins()` / `formatCoinsWithUnit()` without `₹`/`Rs`/`INR`, verifies `wallet.service.ts` `currency: "COINS"` and `coinsUsed` Player Wallet calculation, and executes a recursive source scan across `src/components/**`, `src/app/(portal)/**`, and `src/app/(auth)/**` enforcing **zero** user-facing currency strings.
- **End-to-End (`tests/e2e/phase421-coin-only.spec.ts`)**: Logs into real portal pages (`/` through `/settings/security`, `/wallet`, `/coins`, `/cash-transactions`, `/ledger`, `/users`, `/player/dashboard`), asserts zero rendered `₹`, `Rs.`, `INR`, or `Rupee` text anywhere in the DOM, confirms `<CoinIcon />` SVGs render visibly, executes an instant `agent_a -> player_a` Coin Wallet Transfer (`TXN-COIN-...`), verifies `agent_a` sees *Coins Transferred*, `player_a` sees *Coins Received* + Player Wallet `Coins Used` & gameplay readiness with zero horizontal overflow, and verifies Cash KPIs remain unaffected.
