# Database Entity-Relationship Diagram & Key Map — OD Fun

This document complements [DATABASE.md](./DATABASE.md) with a complete relational ERD, primary/foreign key map, and transaction boundary summary.

---

## 1. Full Entity-Relationship Diagram

```mermaid
erDiagram
    USERS {
        uuid id PK
        varchar username UK
        varchar email UK
        enum role
        uuid parent_id FK
        enum status
        timestamptz created_at
    }

    USER_HIERARCHY_PATHS {
        uuid ancestor_id PK,FK
        uuid descendant_id PK,FK
        smallint depth
    }

    USER_CREDENTIALS {
        uuid user_id PK,FK
        text password_hash
        int failed_login_attempts
        timestamptz locked_until
    }

    OAUTH_ACCOUNTS {
        uuid id PK
        uuid user_id FK
        varchar provider
        varchar provider_account_id
    }

    MFA_FACTORS {
        uuid id PK
        uuid user_id FK
        varchar type
        text encrypted_secret
        boolean is_verified
    }

    MFA_CHALLENGES {
        uuid id PK
        uuid user_id FK
        varchar token_hash UK
        int attempts
        timestamptz expires_at
    }

    AUTH_SESSIONS {
        uuid id PK
        uuid user_id FK
        text refresh_token_hash
        varchar ip_address
        timestamptz expires_at
        timestamptz revoked_at
    }

    PASSWORD_RESET_TOKENS {
        uuid id PK
        uuid user_id FK
        text token_hash UK
        timestamptz expires_at
        timestamptz used_at
    }

    LOGIN_HISTORY {
        uuid id PK
        uuid user_id FK
        varchar auth_method
        boolean success
        timestamptz created_at
    }

    USER_ENTITLEMENTS {
        uuid id PK
        uuid user_id FK
        numeric pl_share_pct
        numeric match_comm_pct
        numeric session_comm_pct
        numeric casino_comm_pct
        timestamptz effective_from
        timestamptz effective_to
        uuid configured_by FK
    }

    ACCOUNTS {
        uuid user_id PK,FK
        numeric available_coins
        numeric allocated_coins_total
        numeric wallet_balance
        numeric exposure_locked
        bigint version
    }

    PARENT_CHILD_BALANCES {
        uuid parent_user_id PK,FK
        uuid child_user_id PK,FK
        numeric coin_net
        numeric pl_net
        numeric match_comm_net
        numeric session_comm_net
        numeric casino_comm_net
        numeric cash_net
        timestamptz updated_at
    }

    COIN_ALLOCATIONS {
        uuid id PK
        varchar transaction_ref UK
        varchar idempotency_key UK
        uuid from_user_id FK
        uuid to_user_id FK
        numeric amount
        enum direction
        timestamptz created_at
    }

    CASH_TRANSACTIONS {
        uuid id PK
        varchar transaction_ref UK
        varchar idempotency_key UK
        uuid parent_user_id FK
        uuid child_user_id FK
        numeric amount
        enum direction
        timestamptz created_at
    }

    LEDGER_ENTRIES {
        bigserial id PK
        uuid entry_group_id
        uuid account_user_id FK
        uuid counterparty_user_id FK
        enum direction
        enum bucket
        enum category
        numeric amount
        numeric bucket_balance_after
        varchar reference_type
        uuid reference_id
        bigint reverses_entry_id FK
        varchar idempotency_key
        timestamptz created_at
    }

    MARKETS {
        uuid id PK
        varchar sport_or_category
        varchar event_name
        enum market_type
        enum status
        timestamptz settled_at
    }

    MARKET_SETTLEMENTS {
        uuid id PK
        uuid market_id FK
        varchar settlement_key UK
        varchar declared_result
        uuid settled_by FK
        timestamptz settled_at
    }

    BETS {
        uuid id PK
        uuid player_id FK
        uuid market_id FK
        enum bet_type
        numeric stake
        numeric liability
        enum status
        numeric player_net_pl
        jsonb entitlement_snapshot
        timestamptz placed_at
    }

    PL_SHARE_DISTRIBUTIONS {
        uuid id PK
        uuid bet_id FK
        uuid beneficiary_user_id FK
        numeric cumulative_pct
        numeric retained_differential_pct
        numeric amount
    }

    COMMISSION_DISTRIBUTIONS {
        uuid id PK
        uuid bet_id FK
        enum commission_type
        uuid beneficiary_user_id FK
        numeric rate_pct
        numeric basis_amount
        numeric commission_amount
    }

    IDEMPOTENCY_RECORDS {
        uuid id PK
        uuid actor_user_id FK
        varchar endpoint
        varchar idempotency_key
        varchar request_hash
        int response_status
        jsonb response_body
        timestamptz expires_at
    }

    AUDIT_LOGS {
        uuid id PK
        uuid actor_user_id FK
        varchar action
        varchar target_type
        uuid target_id
        jsonb before_state
        jsonb after_state
        timestamptz created_at
    }

    RECONCILIATION_RUNS {
        uuid id PK
        varchar status
        int discrepancies_count
        jsonb summary
        timestamptz run_at
    }

    USERS ||--o{ USER_HIERARCHY_PATHS : "ancestor / descendant"
    USERS ||--|| USER_CREDENTIALS : "password auth"
    USERS ||--o{ OAUTH_ACCOUNTS : "Google OAuth"
    USERS ||--o{ MFA_FACTORS : "TOTP 2FA"
    USERS ||--o{ MFA_CHALLENGES : "pending MFA"
    USERS ||--o{ AUTH_SESSIONS : "active devices"
    USERS ||--o{ PASSWORD_RESET_TOKENS : "recovery"
    USERS ||--o{ LOGIN_HISTORY : "login audit"
    USERS ||--o{ USER_ENTITLEMENTS : "versioned %"
    USERS ||--|| ACCOUNTS : "lockable balances"
    USERS ||--o{ PARENT_CHILD_BALANCES : "pairwise net"
    USERS ||--o{ COIN_ALLOCATIONS : "from / to"
    USERS ||--o{ CASH_TRANSACTIONS : "parent / child"
    USERS ||--o{ LEDGER_ENTRIES : "account / counterparty"
    LEDGER_ENTRIES ||--o| LEDGER_ENTRIES : "reverses_entry_id (UK)"
    MARKETS ||--o{ MARKET_SETTLEMENTS : "idempotent result"
    MARKETS ||--o{ BETS : "contains"
    USERS ||--o{ BETS : "placed by client"
    BETS ||--o{ PL_SHARE_DISTRIBUTIONS : "settled P&L"
    BETS ||--o{ COMMISSION_DISTRIBUTIONS : "match/session/casino"
    USERS ||--o{ IDEMPOTENCY_RECORDS : "API replay protection"
    USERS ||--o{ AUDIT_LOGS : "actor"
```

---

## 2. Transaction Boundaries Summary

| Operation | Locked Rows (`FOR UPDATE`) | Tables Written Atomically |
|---|---|---|
| **Create Child User** | `parent` (`users`, active `user_entitlements`) | `users`, `user_hierarchy_paths`, `user_credentials`, `user_entitlements`, `accounts`, `parent_child_balances`, `audit_logs` |
| **Allocate Coins** | `accounts` (`min(parent,child)`, `max(parent,child)`), `parent_child_balances` | `accounts`, `coin_allocations`, `ledger_entries` (x2), `parent_child_balances`, `idempotency_records`, `audit_logs` |
| **Place Bet** | `client` `accounts`, `markets` | `accounts`, `bets`, `ledger_entries` (x2: `WALLET`->`EXPOSURE`), `idempotency_records` |
| **Settle Market** | `markets`, `bets` (OPEN), involved `accounts` (sorted IDs), `parent_child_balances` | `markets`, `market_settlements`, `bets`, `accounts`, `pl_share_distributions`, `commission_distributions`, `ledger_entries`, `parent_child_balances`, `audit_logs`, `idempotency_records` |
| **Cash Transaction** | `parent_child_balances` | `cash_transactions`, `ledger_entries` (x2), `parent_child_balances`, `audit_logs`, `idempotency_records` |
| **Ledger Reversal** | Original `ledger_entries`, affected `accounts`, `parent_child_balances` | `ledger_entries` (compensating rows), `accounts`, `parent_child_balances`, `audit_logs`, `idempotency_records` |


---

## Phase 4.0 ERD Addition (`FinancialTransaction` & `SYSTEM_TREASURY`)

```mermaid
erDiagram
    FINANCIAL_TRANSACTIONS ||--|{ LEDGER_ENTRIES : groups
    FINANCIAL_TRANSACTIONS ||--o| COIN_ALLOCATIONS : backs
    FINANCIAL_TRANSACTIONS ||--o| FINANCIAL_TRANSACTIONS : reverses
    USERS ||--o{ FINANCIAL_TRANSACTIONS : initiates

    FINANCIAL_TRANSACTIONS {
        uuid id PK
        varchar transaction_ref UK
        enum category
        enum status
        numeric total_debit
        numeric total_credit
        varchar reference_type
        uuid reference_id
        uuid reverses_transaction_id UK,FK
        varchar idempotency_key UK
        uuid created_by FK
        timestamptz created_at
    }
```


---

## Phase 4.1 Schema Attribute Addition

- `USER_CREDENTIALS.must_change_password` (`boolean`, default `false`) added via incremental migration `0003_phase4_1_supply_and_users`.
- `LedgerCategory` includes `COIN_SUPPLY` linking `SYSTEM_TREASURY` issuance to `MASTER_ADMIN` `COINS` wallet inside `FINANCIAL_TRANSACTIONS` / `LEDGER_ENTRIES`.


---

## Phase 4.2 Schema Additions (`CASH_TRANSACTIONS` & `FINANCIAL_TRANSACTIONS` Link)

- `FINANCIAL_TRANSACTIONS ||--o| CASH_TRANSACTIONS : backs` (`cash_transactions.financial_transaction_id` unique FK).
- `CASH_TRANSACTIONS` stores explicit `payer_user_id` & `receiver_user_id`, `payment_method`, `external_ref`, `transaction_date`, and extensible `status` (`RECORDED`, `PENDING_CONFIRMATION`, `CONFIRMED`, `REJECTED`, `REVERSED`), protected by `chk_cash_direction_parties` and `trg_cash_transactions_immutable`.
