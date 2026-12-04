# API Specification — OD Fun (Proposed)

All endpoints live under `/api/v1`, enforce JSON request/response envelopes, validate inputs with Zod, and verify **session + RBAC + hierarchy ancestry** on the server.

---

## 1. Standard Conventions

### Headers
- `Cookie`: `odfun_session` (HTTP-only, Secure, SameSite=Lax)
- `Idempotency-Key`: **Required** on all financial `POST` mutations (`/coins/allocate`, `/coins/reclaim`, `/cash/transactions`, `/bets`, `/markets/:id/settle`, `/ledger/reversals`, `/ledger/adjustments`)
- `X-Request-Id`: Correlation ID echoed in logs & `audit_logs`

### Standard Error Envelope
```json
{
  "error": {
    "code": "INSUFFICIENT_COINS",
    "message": "Available coins balance is insufficient for this allocation.",
    "messageHiEn": "Allocation ke liye available coins balance kam hai.",
    "requestId": "req_01J..."
  }
}
```

### Pagination & Filtering Query Params
`?page=1&limit=20&search=&status=&fromDate=&toDate=&sortBy=createdAt&sortOrder=desc`

---

## 2. Endpoint Inventory

### 2.1 Authentication & Security (`/api/v1/auth`)
| Method | Path | Purpose | Access |
|---|---|---|---|
| `POST` | `/auth/login` | Email/Username + Password login (returns MFA challenge if enabled) | Public (Rate-limited) |
| `POST` | `/auth/google` | Google OAuth Sign-In callback / token exchange | Public (Rate-limited) |
| `POST` | `/auth/mfa/verify` | Verify TOTP 2FA code or backup code to finalize session | Pending MFA Session |
| `POST` | `/auth/mfa/setup` | Generate TOTP secret & QR URI | Authenticated |
| `POST` | `/auth/mfa/enable` | Confirm TOTP code & issue hashed backup codes | Authenticated |
| `POST` | `/auth/logout` | Revoke current session | Authenticated |
| `GET` | `/auth/sessions` | List active devices/sessions & recent login history | Authenticated (Own) |
| `DELETE` | `/auth/sessions/:sessionId` | Revoke a specific device session | Authenticated (Own) |
| `POST` | `/auth/password/forgot` | Request password reset token | Public (Rate-limited) |
| `POST` | `/auth/password/reset` | Complete password reset + revoke old sessions | Public (Token) |
| `PATCH` | `/auth/preferences` | Update `preferred_locale` (`hi-en` / `en`) | Authenticated (Own) |

### 2.2 User Management & Hierarchy (`/api/v1/users`, `/api/v1/hierarchy`)
| Method | Path | Purpose | Access |
|---|---|---|---|
| `GET` | `/users` | List authorized downward users (filter by role/status/parent) | Master Admin → Agent |
| `POST` | `/users` | Create **direct child** user (with validated P&L & Commission caps) | Master Admin → Agent |
| `GET` | `/users/:userId` | Get authorized descendant profile, balances & entitlements | Ancestor or Self |
| `PATCH` | `/users/:userId/status` | Activate / Suspend / Lock / Bet-Lock descendant | Ancestor (with audit) |
| `GET` | `/hierarchy/tree` | Get scoped downward hierarchy tree & role counts | Master Admin → Agent |
| `GET` | `/hierarchy/ancestors/:userId` | Get authorized ancestor chain summary up to `actor` | Ancestor or Self |

### 2.3 Dashboards (`/api/v1/dashboard`)
| Method | Path | Purpose | Access |
|---|---|---|---|
| `GET` | `/dashboard/summary` | Role-specific KPI cards (users, coins, wallet, P&L, commissions, receivable/payable) | Authenticated (Role-scoped) |
| `GET` | `/dashboard/activity` | Recent authorized transactions & bet settlements | Authenticated (Role-scoped) |

### 2.4 Coins, Wallet & Cash (`/api/v1/coins`, `/api/v1/wallet`, `/api/v1/cash`)
| Method | Path | Purpose | Access |
|---|---|---|---|
| `POST` | `/coins/allocate` | Allocate Coins from parent `available_coins` to direct child | Master Admin → Agent |
| `POST` | `/coins/reclaim` | *(Pending Q1 confirmation)* Reclaim Coins from direct child | Master Admin → Agent |
| `GET` | `/coins/allocations` | Paginated Coin allocation history in authorized branch | Authenticated |
| `GET` | `/wallet` | Get Client `wallet_balance` and `exposure_locked` | Client / Player |
| `POST` | `/cash/transactions` | Record Cash received/paid between parent & direct child | Master Admin → Agent |
| `GET` | `/cash/balances` | Pairwise Receivable (`Lena`) & Payable (`Dena`) summary | Master Admin → Agent |

### 2.5 Share & Commission Configuration (`/api/v1/shares`, `/api/v1/commissions`)
| Method | Path | Purpose | Access |
|---|---|---|---|
| `GET` | `/shares` | View actor `myGrantedPlSharePct`, `totalAllocatedToChildrenPct`, `remainingAllocationCapacityPct`, `allocationStatus`, `maxAllocationLimitPct`, direct children (`totalDownlineAllocatedPct`, `maxPermittedPct`), `policyMetadata` & `auditLogs` (`actorId`, `actorRole`, `requestId`, `ipAddress`, `userAgent`) | `MASTER_ADMIN..AGENT` (`PLAYER` -> `403`) |
| `GET` | `/shares/:userId` | View effective P&L share %, aggregate downline total, version history (`user_entitlements`) & full audit trail | Direct Parent / Ancestor / Self |
| `PATCH` | `/shares/:userId` | Cumulative pool direct-child P&L update (`otherChildren + newPct <= parentGrantedPct`, `newPct >= sum(childDownline)`, returning `422 PL_CAP_EXCEEDED` / `DOWNLINE_TOTAL_EXCEEDS_NEW_CAP` & logging pool transition) | Direct Parent (`MASTER_ADMIN`, `MASTER`, `SUPER_AGENT`) |
| `GET` | `/commissions/:userId` | View Match, Session, and Casino commission entitlements | Direct Parent / Ancestor / Self |
| `PATCH` | `/commissions/:userId` | Update direct child's Match / Session / Casino commission % (`<= own`) | Direct Parent (Master Admin → Super Agent) |
| `GET` | `/commissions/statements` | Separate Match Commission, Session Commission & Casino statements | Master Admin → Agent |

### 2.6 Ledger & Adjustments (`/api/v1/ledger`)
| Method | Path | Purpose | Access |
|---|---|---|---|
| `GET` | `/ledger/entries` | Filterable immutable debit/credit ledger entries (by bucket/category/date/user) | Self or Ancestor |
| `GET` | `/ledger/statements/:userId` | Parent-child consolidated statement (Coins, P&L, Match Comm, Session Comm, Cash) | Self or Ancestor |
| `POST` | `/ledger/reversals` | Create traceable compensating reversal entry (`reverses_entry_id`) | Master Admin (audited) |
| `POST` | `/ledger/adjustments` | Create traceable manual adjustment entry with mandatory reason | Master Admin (audited) |

### 2.7 Games, Matches, Betting Sessions & Bets (`/api/v1/games`, `/api/v1/matches`, `/api/v1/sessions`, `/api/v1/bets`)
| Method | Path | Purpose | Access |
|---|---|---|---|
| `GET` | `/games` | List available game categories (`MATCH`, `SESSION`, `CASINO` placeholder) | Authenticated |
| `GET` | `/matches` | List active/settled Match markets | Authenticated |
| `GET` | `/sessions` | List active/settled Session markets *(note: Auth device sessions are under `/auth/sessions`)* | Authenticated |
| `POST` | `/bets` | Place Match or Session bet (atomic exposure lock from Player wallet) | Client / Player |
| `GET` | `/bets` | List bets (Player: own; Upline: downward branch only) | Authenticated |
| `POST` | `/markets/:marketId/settle` | Settle Match or Session market -> settle bets -> compute P&L Share & Commissions | Master Admin / Settlement Engine |

### 2.8 Reports & Audit Logs (`/api/v1/reports`, `/api/v1/audit-logs`)
| Method | Path | Purpose | Access |
|---|---|---|---|
| `GET` | `/reports/pl` | Hierarchy Profit & Loss share report (cumulative vs. differential retained) | Master Admin → Agent |
| `GET` | `/reports/reconciliation` | System balance & ledger invariant reconciliation check | Master Admin |
| `GET` | `/audit-logs` | Searchable tamper-evident audit trail | Master Admin (Global) / Scoped |


---

## Phase 4.0 Implemented Financial API Endpoints

| Method | Path | Allowed Roles | Key Controls |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/wallet` | All authenticated | Actor wallet summary; optional `?includeChildren=true` |
| `GET` | `/api/v1/wallet/[userId]` | Hierarchy (`canViewTargetUser`) | `403 BRANCH_FORBIDDEN` cross-branch protection |
| `GET` | `/api/v1/wallet/transactions` | Scoped self / authorized descendant | Direction, category, date range, pagination |
| `POST` | `/api/v1/coins/allocate` | `MASTER_ADMIN..AGENT` (`PLAYER` -> `403`) | `Idempotency-Key` required, Redis rate limit, direct-child check, `FOR UPDATE` row locks |
| `GET` | `/api/v1/coins/allocations` | Authenticated (branch scoped) | Filters (`userId`, `direction`, `page`, `limit`, `includeDirectChildren`) |
| `GET` | `/api/v1/coins/allocations/[allocationId]` | Authenticated (branch scoped) | Cross-branch isolation enforced |
| `GET` | `/api/v1/ledger/entries` | Authenticated (role/branch scoped) | `PLAYER` self-only; mid-tiers branch-only; `MASTER_ADMIN` global |
| `GET` | `/api/v1/ledger/transactions/[transactionId]` | Authenticated (participant/branch scoped) | Upline balances masked (`isBalanceMasked: true`) for non-admin viewers |
| `POST` | `/api/v1/ledger/reversals` | `MASTER_ADMIN` only | `Idempotency-Key`, Redis rate limit, duplicate-reversal block (`409`) |
| `GET` / `POST` | `/api/v1/reports/reconciliation` | `MASTER_ADMIN` only | Live ledger/account/treasury verification; `POST` persists `ReconciliationRun` + `AuditLog` |


---

## Phase 4.1 Implemented Coin Supply, User Management & Auth Endpoints

| Method | Path | Allowed Roles | Key Controls |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/coins/supply` | `MASTER_ADMIN` only | `Idempotency-Key`, Redis rate limit (`20/60s`), Zod positive decimal, balanced `COIN_SUPPLY` ledger |
| `GET` | `/api/v1/coins/supply` | `MASTER_ADMIN` only | Paginated Coin Supply history + active supplied aggregate |
| `GET` | `/api/v1/coins/supply/[transactionId]` | `MASTER_ADMIN` only | Coin Supply transaction details & ledger legs |
| `POST` | `/api/v1/users/[userId]/password-reset` | Ancestor / `MASTER_ADMIN` | `requireManageTargetGuard`, rate-limit, 15-min hashed reset token, audit log |
| `POST` | `/api/v1/auth/password/change` | Authenticated (Own) | Verifies current password, updates Argon2id hash, clears `mustChangePassword`, revokes other sessions |
| `GET` | `/api/v1/auth/google` (& `/callback`) | On Hold (Hidden UI) | Backend preserved; returns `503 GOOGLE_OAUTH_NOT_CONFIGURED` without credentials |


---

## Phase 4.2 Implemented Real Cash Transaction APIs (`/api/v1/cash`)

| Method | Path | Allowed Roles | Key Controls |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/cash/transactions` | `MASTER_ADMIN..AGENT` (`PLAYER` -> `403`) | `Idempotency-Key`, Redis limit (`30/60s`), Zod validation, direct parent/child guard, atomic shared ledger + `RECORDED` status |
| `GET` | `/api/v1/cash/transactions` | All authenticated (branch-scoped; `PLAYER` self-only) | Filter by `perspective`, `paymentMethod`, `status`, `userId`, `search`, `from`/`to` dates, pagination |
| `GET` | `/api/v1/cash/transactions/[transactionId]` | Scoped participants / ancestors / `MASTER_ADMIN` | Cross-branch `403`; shows shared ref, viewer perspective, `CASH` ledger legs & audit trail |
| `GET` | `/api/v1/cash/summary` | Authenticated (branch-scoped) | Returns gross Cash Received, gross Cash Paid, Net Cash Movement, status counts & optional counterparties |
| `GET` | `/api/v1/cash/balances` | Authenticated (branch-scoped) | Pairwise parent-child net cash movements + status disclosure |
| `GET` | `/api/v1/cash/reports` | Authenticated (branch-scoped) | Received, Paid, Method-wise, User-wise, Pairwise, Date-wise (IST), and Status reports |


---

## Phase 4.2.1 API Response Updates

- **`GET /api/v1/wallet` & `GET /api/v1/wallet/[userId]`**: Updated `currency` metadata to `"COINS"` and `coinParity` to `"Coins Only"`, and added `coinsUsed` (`BET_LOCK` + `BET_SETTLEMENT` net debits formatted cleanly via Decimal.js) to `WalletSummary` for **Player Game Wallet** views.
- **`POST /api/v1/coins/allocate`**: Unchanged endpoint & atomic implementation, explicitly integrated as the canonical Direct Parent → Direct Child Coin Wallet Transfer API.
- **`POST /api/v1/cash/transactions`**: Auto-generated ledger description strings now use `<amount> Coins` rather than `₹`.


---

## Phase 4.4 Endpoints — Markets, Bets (OPTION A Snapshot) & P&L Settlement Reports

| Method | Endpoint | Roles | Notes |
|---|---|---|---|
| `GET` | `/api/v1/markets` | Any Authenticated | Lists open and settled markets with bet counts |
| `POST` | `/api/v1/markets` | `MASTER_ADMIN` | Creates an `OPEN` market (`MATCH`, `SESSION`, `CASINO`) |
| `POST` | `/api/v1/markets/[marketId]/settle` | `MASTER_ADMIN` | Requires `Idempotency-Key` + `settlementKey`; settles `OPEN` bets against `bet_pl_snapshots` and posts `BET_SETTLEMENT` + `PL_SHARE` transactions |
| `GET` | `/api/v1/bets` | Any Authenticated | Branch-scoped bet listing (`PLAYER` sees self only) |
| `POST` | `/api/v1/bets` | `PLAYER` | Requires `Idempotency-Key`; locks `WALLET -> EXPOSURE` and atomically captures `OPTION A` `bet_pl_snapshots` |
| `GET` | `/api/v1/reports/pl` | `MASTER_ADMIN`, `MASTER`, `SUPER_AGENT`, `AGENT` | Branch-scoped P&L settlements, placement snapshots, differential distributions (no upline leakage), and pairwise `pl_net`; `PLAYER` -> `403` |

---

## Phase 6–10 Endpoints — Commissions, Unified Reports, CSV Export, Health & Cron

| Method | Endpoint | Roles | Notes |
|---|---|---|---|
| `GET` | `/api/health` | Public | Live PostgreSQL + Redis health probe (`200 ok` / `503 degraded`) |
| `GET` | `/api/v1/commissions` | `MASTER_ADMIN`, `MASTER`, `SUPER_AGENT`, `AGENT` | Actor Match/Session/Casino commission caps, remaining pool & direct children |
| `GET` / `PATCH` | `/api/v1/commissions/[userId]` | `GET`: Branch-scoped; `PATCH`: `MASTER_ADMIN..SUPER_AGENT` | Updates direct child `matchCommPct`, `sessionCommPct`, `casinoCommPct`, or `gameCategory`/`providerCode` override |
| `GET` | `/api/v1/commissions/statements` | `MASTER_ADMIN..AGENT` (`PLAYER` -> `403`) | Filterable by `commissionType`, `status`, `marketId`, `playerId`, `gameCategory`, `from`/`to`, `page`/`limit` |
| `GET` | `/api/v1/reports/parent-child` | `MASTER_ADMIN..AGENT` (`PLAYER` -> `403`) | Unified 6-bucket pairwise `ParentChildBalance` statement (`coinNet`, `plNet`, `matchCommNet`, `sessionCommNet`, `casinoCommNet`, `cashNet`) |
| `GET` | `/api/v1/reports/reversals` | Any Authenticated (scoped) | Dedicated `REVERSAL` report with original tx ref, category, reason, and date filters |
| `GET` | `/api/v1/reports/summary` | Any Authenticated (scoped) | Date-wise / Period-wise (`DAY`, `WEEK`, `MONTH`) ledger summary in `Asia/Kolkata` |
| `GET` | `/api/v1/reports/activity` | Any Authenticated (scoped) | Complete cross-module Financial Activity report (`bucket`, `category`, `from`/`to`, `page`/`limit`) |
| `GET` | `/api/v1/reports/export` | Any Authenticated (scoped) | RFC 4180 UTF-8 BOM (`\uFEFF`) CSV download (up to 5,000 rows) across 10 `reportType`s |
| `POST` | `/api/v1/cron/reconcile` | `CRON_SECRET` Bearer or `MASTER_ADMIN` | Runs `runReconciliationCheck({ persistRun: true })`, `auditParentPlAllocations()`, and stale session/idempotency cleanup |

### Upgraded Legacy Report Filters (Phase 8)
- `GET /api/v1/coins/allocations`: Added `from`/`to` date range filters.
- `GET /api/v1/bets`: Added `playerId`, `marketType`, `status`, `from`/`to`, `page`, `limit`.
- `GET /api/v1/reports/pl`: Added `marketType`, `status`, `from`/`to`, `page`.
