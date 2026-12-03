# Testing & Quality Assurance Strategy — OD Fun

## 1. Testing Pyramid & Mandatory Coverage

Because OD Fun handles multi-tier money/Coin flows, P&L splits, and commissions, financial and authorization logic require **100% deterministic automated test coverage** before release.

| Layer | Recommended Tooling | Key Test Scope |
|---|---|---|
| **Unit Tests** | Vitest / Jest | Differential P&L share math, Match Commission (loss-only), Session Commission (all eligible bets), rounding & remainder conservation, entitlement cap validation |
| **Database & Concurrency Integration Tests** | Vitest + Testcontainers / Docker PostgreSQL | Atomic Coin allocations, concurrent double-spend race conditions (`SELECT ... FOR UPDATE`), idempotency key replay, append-only trigger enforcement |
| **API Security & RBAC Tests** | Supertest / Playwright API | Cross-branch isolation (`403` across sibling Sub Admins/Masters/Agents), direct-child enforcement, MFA gate, rate limiting, CSRF/session revocation |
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
