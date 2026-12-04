# Database Architecture — OD Fun (Proposed)

> [!NOTE]
> No database exists in the repository yet. This document defines the **finalized PostgreSQL schema** (see [DATABASE-ERD.md](./DATABASE-ERD.md)) for Phase 3+ implementation.

---

## 1. Engine Recommendation: PostgreSQL 16+

PostgreSQL is selected because OD Fun requires:
- Multi-row ACID transactions across parent/child accounts, bets, shares, and commissions.
- Row-level pessimistic locking (`SELECT ... FOR UPDATE`) to prevent double-spend and concurrent allocation races.
- Fixed-point `NUMERIC(18, 4)` arithmetic with `CHECK` constraints (`available_coins >= 0`).
- Database-level immutability triggers on `ledger_entries` and `audit_logs`.
- Recursive CTEs / Closure Table (`user_hierarchy_paths`) for fast, leak-proof subtree queries.

---

## 2. Entity-Relationship Overview

```mermaid
erDiagram
    USERS ||--o{ USER_HIERARCHY_PATHS : "ancestor / descendant"
    USERS ||--|| ACCOUNTS : "has financial balances"
    USERS ||--o{ USER_ENTITLEMENTS : "holds share & comm %"
    USERS ||--o{ AUTH_SESSIONS : "has active sessions"
    USERS ||--o{ MFA_FACTORS : "has 2FA methods"

    ACCOUNTS ||--o{ COIN_ALLOCATIONS : "parent / child transfers"
    ACCOUNTS ||--o{ CASH_TRANSACTIONS : "parent / child cash"
    ACCOUNTS ||--o{ LEDGER_ENTRIES : "immutable debit/credit"

    MARKETS ||--o{ BETS : "contains match/session markets"
    USERS ||--o{ BETS : "client places bet"
    BETS ||--o{ PL_SHARE_DISTRIBUTIONS : "settled P&L split"
    BETS ||--o{ COMMISSION_DISTRIBUTIONS : "match/session/casino comm"

    LEDGER_ENTRIES ||--o| LEDGER_ENTRIES : "reverses_entry_id"
    USERS ||--o{ AUDIT_LOGS : "actor actions"
```

---

## 3. Core Tables & Columns

### 3.1 Users & Hierarchy
- **`users`**:
  - `id` (`UUID`, PK)
  - `username` (`VARCHAR(64)`, `UNIQUE`, NOT NULL)
  - `email` (`VARCHAR(255)`, `UNIQUE`, NULLABLE — if non-email username login or Google Sign-In)
  - `phone` (`VARCHAR(20)`, NULLABLE)
  - `full_name` (`VARCHAR(120)`, NOT NULL)
  - `role` (`ENUM`: `MASTER_ADMIN`, `MASTER`, `SUPER_AGENT`, `AGENT`, `PLAYER`)
  - `is_archived`, `archived_at`, `archived_reason` (added in Phase 4.3 for frozen legacy records)
  - `parent_id` (`UUID`, FK -> `users.id`, NULLABLE only for `MASTER_ADMIN`)
  - `status` (`ENUM`: `ACTIVE`, `SUSPENDED`, `LOCKED`, `BET_LOCKED`)
  - `preferred_locale` (`VARCHAR(10)`, default `'hi-en'`)
  - `created_by` (`UUID`, FK -> `users.id`)
  - `created_at`, `updated_at` (`TIMESTAMPTZ`)
- **`user_hierarchy_paths`** (Closure Table for $O(1)$ ancestor/descendant checks):
  - `ancestor_id` (`UUID`, FK -> `users.id`)
  - `descendant_id` (`UUID`, FK -> `users.id`)
  - `depth` (`SMALLINT`, `CHECK (depth >= 0)`)
  - Primary Key: `(ancestor_id, descendant_id)`

### 3.2 Authentication & Security
- **`user_credentials`**: `user_id` (PK/FK), `password_hash` (Argon2id), `password_updated_at`, `failed_login_attempts`, `locked_until`
- **`oauth_accounts`**: `id`, `user_id` (FK), `provider` (`'GOOGLE'`), `provider_account_id`, `UNIQUE(provider, provider_account_id)`
- **`mfa_factors`**: `id`, `user_id` (FK), `type` (`'TOTP'`), `encrypted_secret`, `is_verified`, `backup_codes_hash`, `created_at`
- **`mfa_challenges`**: `id`, `user_id` (FK), `token_hash` (`UNIQUE`), `attempts`, `expires_at`, `consumed_at`
- **`auth_sessions`**: `id` (`UUID`), `user_id` (FK), `refresh_token_hash`, `device_name`, `user_agent`, `ip_address`, `last_active_at`, `expires_at`, `revoked_at`
- **`password_reset_tokens`**: `id`, `user_id` (FK), `token_hash` (`UNIQUE`), `expires_at`, `used_at`, `created_at`
- **`login_history`**: `id`, `user_id`, `identifier_attempted`, `auth_method` (`PASSWORD`, `GOOGLE`, `MFA`), `success` (`BOOLEAN`), `failure_reason`, `ip_address`, `user_agent`, `created_at`

### 3.3 Entitlements (Share & Commissions — Versioned)
- **`user_entitlements`**:
  - `id` (`UUID`, PK)
  - `user_id` (`UUID`, FK -> `users.id`)
  - `pl_share_pct` (`NUMERIC(7,4)`, `CHECK (pl_share_pct BETWEEN 0 AND 100)`)
  - `match_comm_pct` (`NUMERIC(7,4)`, `CHECK (match_comm_pct >= 0)`)
  - `session_comm_pct` (`NUMERIC(7,4)`, `CHECK (session_comm_pct >= 0)`)
  - `casino_comm_pct` (`NUMERIC(7,4)`, `CHECK (casino_comm_pct >= 0)`, reserved)
  - `effective_from` (`TIMESTAMPTZ`)
  - `effective_to` (`TIMESTAMPTZ`, NULLABLE for current active row)
  - `configured_by` (`UUID`, FK -> `users.id`)

- **`legacy_sub_admin_archives`** (Added in Phase 4.3 non-destructive migration): preserves snapshot (`legacy_user_id`, `original_username`, `original_parent_id`, `available_coins_at_archive`, `cash_net_at_archive`, `reparented_children_ids`) when archiving legacy `SUB_ADMIN` records while reparenting direct `MASTER` children under `MASTER_ADMIN`.

### 3.4 Accounts & Pairwise Balances (Single Source of Truth)
*(See [ARCHITECTURE-DECISIONS.md](./ARCHITECTURE-DECISIONS.md) ADR-003 and [DATABASE-ERD.md](./DATABASE-ERD.md).)*
- **`accounts`** (1:1 with `users` — real-time lockable balances for atomic `FOR UPDATE` guards):
  - `user_id` (`UUID`, PK/FK -> `users.id`)
  - `available_coins` (`NUMERIC(18,4)`, NOT NULL, default `0`, `CHECK (available_coins >= 0)`)
  - `allocated_coins_total` (`NUMERIC(18,4)`, NOT NULL, default `0`)
  - `wallet_balance` (`NUMERIC(18,4)`, NOT NULL, default `0`, `CHECK (wallet_balance >= 0)`) — Player spendable balance
  - `exposure_locked` (`NUMERIC(18,4)`, NOT NULL, default `0`, `CHECK (exposure_locked >= 0)`) — Player open bet liability
  - `version` (`BIGINT`, optimistic lock helper alongside `FOR UPDATE`)
  - `updated_at` (`TIMESTAMPTZ`)
- **`parent_child_balances`** (Composite PK `(parent_user_id, child_user_id)` — transactionally maintained projection of `ledger_entries`, never updated independently):
  - `parent_user_id` (`UUID`, FK -> `users.id`)
  - `child_user_id` (`UUID`, FK -> `users.id`)
  - `coin_net`, `pl_net`, `match_comm_net`, `session_comm_net`, `casino_comm_net`, `cash_net` (`NUMERIC(18,4)`, default `0`)
  - `updated_at` (`TIMESTAMPTZ`)

### 3.5 Coins, Cash & Immutable Ledger
- **`coin_allocations`**:
  - `id` (`UUID`, PK)
  - `transaction_ref` (`VARCHAR(64)`, `UNIQUE`, NOT NULL)
  - `idempotency_key` (`VARCHAR(128)`, `UNIQUE`, NOT NULL)
  - `from_user_id` (`UUID`, FK -> `users.id`)
  - `to_user_id` (`UUID`, FK -> `users.id`)
  - `amount` (`NUMERIC(18,4)`, `CHECK (amount > 0)`)
  - `direction` (`ENUM`: `ALLOCATE`, `RECLAIM`)
  - `remarks` (`TEXT`)
  - `created_by` (`UUID`, FK -> `users.id`)
  - `created_at` (`TIMESTAMPTZ`)
- **`cash_transactions`**:
  - `id`, `transaction_ref` (`UNIQUE`), `idempotency_key` (`UNIQUE`), `parent_user_id`, `child_user_id`, `amount`, `direction` (`CHILD_TO_PARENT`, `PARENT_TO_CHILD`), `payment_mode`, `notes`, `created_by`, `created_at`
- **`ledger_entries`** *(APPEND-ONLY SOLE FINANCIAL TRUTH — DB trigger blocks `UPDATE` & `DELETE`)*:
  - `id` (`BIGSERIAL`, PK)
  - `entry_group_id` (`UUID`, NOT NULL — links paired debit/credit rows)
  - `account_user_id` (`UUID`, FK -> `users.id`)
  - `counterparty_user_id` (`UUID`, FK -> `users.id`, NULLABLE)
  - `direction` (`ENUM`: `DEBIT`, `CREDIT`)
  - `bucket` (`ENUM`: `COINS`, `WALLET`, `EXPOSURE`, `PL_SHARE`, `MATCH_COMM`, `SESSION_COMM`, `CASINO_COMM`, `CASH`)
  - `category` (`ENUM`: `COIN_ALLOCATION`, `COIN_RECLAIM`, `BET_LOCK`, `BET_SETTLEMENT`, `PL_SHARE`, `MATCH_COMMISSION`, `SESSION_COMMISSION`, `CASINO_COMMISSION`, `CASH_SETTLEMENT`, `REVERSAL`, `ADJUSTMENT`)
  - `amount` (`NUMERIC(18,4)`, `CHECK (amount > 0)`)
  - `bucket_balance_after` (`NUMERIC(18,4)`, NOT NULL — running balance within `(account_user_id, bucket)`)
  - `reference_type` (`VARCHAR(40)`), `reference_id` (`UUID`)
  - `reverses_entry_id` (`BIGINT`, NULLABLE, `UNIQUE`, FK -> `ledger_entries.id` — prevents double reversal)
  - `idempotency_key` (`VARCHAR(128)`, NOT NULL)
  - `created_at` (`TIMESTAMPTZ`, NOT NULL, default `NOW()`)

### 3.6 Games, Bets, P&L & Commissions
- **`markets`**: `id`, `sport_or_category`, `event_name`, `market_type` (`MATCH`, `SESSION`, `CASINO`), `status` (`OPEN`, `SUSPENDED`, `SETTLED`, `VOID`), `created_at`, `settled_at`
- **`market_settlements`**: `id`, `market_id` (FK -> `markets.id`), `settlement_key` (`UNIQUE`), `declared_result`, `settled_by` (FK -> `users.id`), `settled_at`
- **`bets`**:
  - `id` (`UUID`, PK)
  - `player_id` (`UUID`, FK -> `users.id`)
  - `market_id` (`UUID`, FK -> `markets.id`)
  - `bet_type` (`ENUM`: `MATCH`, `SESSION`, `CASINO`)
  - `selection`, `side` (`BACK`, `LAY`, `YES`, `NO`), `odds_or_run`, `stake` (`NUMERIC(18,4)`), `liability` (`NUMERIC(18,4)`), `potential_profit` (`NUMERIC(18,4)`)
  - `status` (`ENUM`: `OPEN`, `WON`, `LOST`, `VOID`, `CANCELLED`)
  - `player_net_pl` (`NUMERIC(18,4)`, NULLABLE until settled)
  - `entitlement_snapshot` (`JSONB` — captures hierarchy percentages at placement/settlement per Q8)
  - `placed_at`, `settled_at`
- **`pl_share_distributions`**:
  - `id`, `bet_id` (FK -> `bets.id`), `beneficiary_user_id` (FK), `role`, `cumulative_pct`, `retained_differential_pct`, `amount` (`NUMERIC(18,4)` — positive=profit share, negative=loss share), `created_at`
  - `UNIQUE (bet_id, beneficiary_user_id)`
- **`commission_distributions`**:
  - `id`, `bet_id` (FK -> `bets.id`), `commission_type` (`MATCH`, `SESSION`, `CASINO`), `beneficiary_user_id` (FK), `role`, `rate_pct`, `basis_amount`, `commission_amount` (`NUMERIC(18,4)`), `created_at`
  - `UNIQUE (bet_id, commission_type, beneficiary_user_id)` — prevents duplicate commission payouts per bet.

### 3.7 Idempotency, Audit Logs & Reconciliation
- **`idempotency_records`**: `id`, `actor_user_id` (FK), `endpoint`, `idempotency_key`, `request_hash`, `response_status`, `response_body` (`JSONB`), `expires_at`, `UNIQUE(actor_user_id, endpoint, idempotency_key)`
- **`audit_logs`** *(APPEND-ONLY)*:
  - `id`, `actor_user_id`, `actor_role`, `action`, `target_type`, `target_id`, `before_state` (`JSONB`), `after_state` (`JSONB`), `ip_address`, `user_agent`, `request_id`, `created_at`
- **`reconciliation_runs`**: `id`, `status` (`PASS`, `DISCREPANCY`), `discrepancies_count`, `summary` (`JSONB`), `run_at`

---

## 4. Indexing Strategy
- `ledger_entries (account_user_id, created_at DESC)` — fast mobile-first paginated statements
- `ledger_entries (entry_group_id)` and `(reference_type, reference_id)` — instant drill-down
- `user_hierarchy_paths (ancestor_id, depth, descendant_id)` — fast branch scoping
- `bets (player_id, status, placed_at DESC)` and `(market_id, status)` — fast settlement & reports
- Partial `UNIQUE` index on `user_entitlements (user_id) WHERE effective_to IS NULL`


---

## Phase 4.0 Migration (`0002_phase4_financial_core`) Additions

- **`LedgerCategory` Enum**: Added `OPENING_BALANCE` before `COIN_ALLOCATION`.
- **`FinancialTransactionStatus` Enum**: `POSTED`, `REVERSED`.
- **`LedgerAccountScope` Enum**: `USER`, `SYSTEM_TREASURY`.
- **`financial_transactions` Table**:
  - Header table storing `transaction_ref`, `category`, `status`, `total_debit`, `total_credit`, `reference_type`, `reference_id`, `reverses_transaction_id`, `description`, `idempotency_key`, `created_by`, `created_at`.
  - Enforces `CHECK ("total_debit" = "total_credit" AND "total_debit" > 0)`.
  - Enforces trigger `trg_financial_transactions_immutable` (blocks `DELETE`; permits only `POSTED -> REVERSED` status transitions when all other fields are unchanged).
- **`ledger_entries` Extensions**: Added `financial_transaction_id`, `account_scope`, made `account_user_id` nullable for `SYSTEM_TREASURY` rows, added `CHECK` constraint `chk_ledger_account_scope_integrity`, and added index `(account_user_id, bucket, created_at DESC)`.
- **`coin_allocations` Extensions**: Added unique FK `financial_transaction_id` linking every allocation to its balanced `FinancialTransaction`.


---

## Phase 4.1 Migration (`0003_phase4_1_supply_and_users`) Additions

- **`LedgerCategory` Enum**: Added `COIN_SUPPLY` after `OPENING_BALANCE`.
- **`user_credentials.must_change_password`**: Added `BOOLEAN NOT NULL DEFAULT false` supporting optional first-login password change enforcement cleanly without altering existing users or triggers.


---

## Phase 4.2 Migration (`0004_phase4_2_cash_transactions`) Additions

- **`CashPaymentMethod` Enum**: `CASH`, `BANK_TRANSFER`, `UPI`, `OTHER`.
- **`CashTransactionStatus` Enum**: `RECORDED`, `PENDING_CONFIRMATION`, `CONFIRMED`, `REJECTED`, `REVERSED`.
- **`cash_transactions` Extensions**:
  - Added unique nullable `financial_transaction_id` FK -> `financial_transactions.id`.
  - Added `payer_user_id` & `receiver_user_id` FKs -> `users.id` with composite date indexes (`[payer_user_id, transaction_date DESC]`, `[receiver_user_id, transaction_date DESC]`, `[status, transaction_date DESC]`).
  - Added `payment_method`, `external_ref` (`VARCHAR(120)`), `transaction_date` (`TIMESTAMPTZ`), and `status` (default `'RECORDED'`).
  - Added SQL constraints: `chk_cash_positive_amount` (`amount > 0`), `chk_cash_distinct_parties`, and `chk_cash_direction_parties`.
  - Added append-only immutability trigger `trg_cash_transactions_immutable` forbidding `DELETE` and allowing `UPDATE` strictly on valid transitions to `'REVERSED'`.
- **Pairwise Convention (`parent_child_balances.cash_net`)**: Incremented (`+amount`) on `CHILD_TO_PARENT` cash flow and decremented (`-amount`) on `PARENT_TO_CHILD` cash flow; verified automatically in system reconciliation.


---

## Phase 4.2.1 Database Preservation & Field Notes

- **Zero Schema Migration Required**: All Phase 3 through Phase 4.2 migrations (`0001_init` through `0004_phase4_2_cash_transactions`) and historical ledger records remain 100% preserved and untouched.
- Stored `NUMERIC(18, 4)` values continue storing exact numeric Coin quantities (`1 Coin = 1 INR` underlying basis); display formatting happens purely at the presentation layer via `formatCoins()` and `<CoinAmount />`.


---

## Phase 4.4 Update — PLAYER Role Migration & P&L Settlement Tables (`0006_phase4_4_player_role_and_pl_settlement`)

- **`UserRole` Enum**: Renamed `CLIENT` -> `PLAYER` in-place via `ALTER TYPE "UserRole" RENAME VALUE 'CLIENT' TO 'PLAYER'`, preserving all user IDs, balances, Coin/Cash ledger entries, and historical audit logs.
- **`bet_pl_snapshots`**: Immutable per-bet P&L hierarchy snapshot (`OPTION A`) captured inside the same serializable/locked bet placement transaction (`bet_id`, `player_id`, `root_ceiling_pct`, `chain`, `policy_version_ids`, `snapshot_hash`). Protected against `UPDATE`/`DELETE` via `trg_bet_pl_snapshots_immutable`.
- **`bets.entitlement_snapshot`**: Mirrored canonical snapshot JSON protected by `protect_bet_entitlement_snapshot_update` trigger once written.
- **`pl_settlements` & `pl_share_distributions`**: Records per-bet `player_net_pl`, `upline_pool_amount`, `total_distributed`, `status` (`POSTED | ZERO_NOOP | REVERSED`), linked `financial_transaction_id` (`PL_SHARE` bucket), and individual differential retained shares per ancestor. Enforced by `chk_pl_settlement_pool_conservation` and `trg_pl_share_distributions_immutable`.

---

## Phase 6–8 Migrations — Commission Engine & Snapshot Immutability

### Phase 6 (`20261204120830_phase6_commission_engine`)
- **`CommissionSettlementStatus` Enum**: `POSTED`, `ZERO_NOOP`, `REVERSED`.
- **`bet_commission_snapshots`**: Immutable per-bet Commission hierarchy snapshot (`OPTION A`, separate from `bet_pl_snapshots`) storing `bet_id`, `player_id`, `commission_type`, `root_ceiling_pct`, `chain`, `policy_version_ids`, `snapshot_hash`.
- **`commission_settlements`**: Records `settlement_ref`, `bet_id`, `commission_type`, `market_settlement_id`, `financial_transaction_id`, `basis_amount`, `total_commission`, `status`, `settled_by`, `settled_at`, with `UNIQUE (bet_id, commission_type)`.
- **`commission_distributions`**: Added nullable FK `commission_settlement_id` linking to `commission_settlements.id`.

### Phase 7 (`20261204130335_phase7_casino_commission`)
- **`casino_game_category_configs`**: Per-user, per-category/provider Casino Commission overrides (`user_id`, `game_category`, `provider_code`, `casino_comm_pct`, `effective_from`, `effective_to`, `configured_by`), falling back to `user_entitlements.casino_comm_pct` when no category override exists.

### Phase 8 (`20261204140000_phase8_commission_snapshot_trigger`)
- **`trg_bet_commission_snapshots_immutable`**: Enforces `BEFORE UPDATE OR DELETE` append-only immutability on `bet_commission_snapshots` using `prevent_append_only_mutation()`.
