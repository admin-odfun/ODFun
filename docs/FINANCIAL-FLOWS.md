# Financial Flows & Ledger Mechanics — OD Fun

This document provides deterministic step-by-step diagrams and accounting rules for every financial system in OD Fun.

> **Accounting Invariant:** Coins, P&L Share, Match Commission, Session Commission, Casino Commission, and Cash Transactions are **separate buckets** in `ledger_entries` and never silently merged.

---

## 1. Coin Allocation Flow (`1 Coin = 1 INR`)

### Rules
- Only a direct parent can allocate Coins to a direct child (`Master Admin → Sub Admin → Master → Super Agent → Agent → Client`).
- Parent's `available_coins` decreases; child's `available_coins` (for Sub Admin through Agent) or `wallet_balance` (for Client/Player) increases.
- Cross-bucket pairing: When Agent allocates to Client, Agent's ledger records `DEBIT` in `COINS` and Client's ledger records `CREDIT` in `WALLET` under the same `entry_group_id`.

```mermaid
sequenceDiagram
    autonumber
    participant Parent as Parent (e.g. Agent)
    participant API as POST /api/v1/coins/allocate
    participant Guard as Auth + Direct-Child Guard
    participant DB as PostgreSQL (ACID Tx)

    Parent->>API: { childId, amount, remarks } + Idempotency-Key
    API->>Guard: Verify session, MFA (if required), role, target.parent_id == actor.id
    Guard-->>API: Authorized
    API->>DB: BEGIN TRANSACTION
    API->>DB: Check idempotency_records(actor_id, key)
    alt Duplicate Key (same payload)
        DB-->>API: Return cached 201 response
    else New Key
        API->>DB: Lock accounts [min(parent,child), max(parent,child)] FOR UPDATE
        API->>DB: Assert amount > 0 AND parent.available_coins >= amount
        API->>DB: parent.available_coins -= amount; parent.allocated_coins_total += amount
        API->>DB: If child is CLIENT -> child.wallet_balance += amount else child.available_coins += amount
        API->>DB: Insert coin_allocations (unique transaction_ref)
        API->>DB: Insert 2 ledger_entries (DEBIT parent COINS, CREDIT child COINS/WALLET)
        API->>DB: Update parent_child_balances (coin_net += amount)
        API->>DB: Insert audit_logs + idempotency_records
        API->>DB: COMMIT
        API-->>Parent: 201 Created (transaction_ref, balances)
    end
```

---

## 2. Bet Placement & Exposure Lock (Client / Player)

```mermaid
flowchart LR
    A["Client places Match / Session Bet"] --> B{"Server Check: Client ACTIVE & not BET_LOCKED?"}
    B -- No --> X["403 Forbidden"]
    B -- Yes --> C["BEGIN TX: Lock Client account FOR UPDATE"]
    C --> D{"wallet_balance >= required_liability?"}
    D -- No --> Y["400 INSUFFICIENT_WALLET_BALANCE"]
    D -- Yes --> E["wallet_balance -= liability; exposure_locked += liability"]
    E --> F["Insert bets (OPEN) + entitlement_snapshot (if snapshot rule)"]
    F --> G["Insert ledger_entries (DEBIT WALLET, CREDIT EXPOSURE)"]
    G --> H["COMMIT"]
```

---

## 3. Match & Session Settlement Flow (P&L Share + Separate Commissions)

When a market (`MATCH` or `SESSION`) settles, each `OPEN` bet under that market settles idempotently inside a transaction (keyed by `settlement_key = market_id + bet_id`):

```mermaid
flowchart TD
    S["POST /api/v1/markets/:marketId/settle (Idempotency-Key)"] --> L["Lock Market & Open Bets FOR UPDATE"]
    L --> B{"Bet Outcome"}

    B -- "VOID / CANCELLED" --> V1["Release exposure_locked -> wallet_balance"]
    V1 --> V2["P&L Share = 0 | Match Comm = 0 | Session Comm = per Q5"]

    B -- "MATCH BET: WON" --> MW["Credit wallet_balance (liability + profit)"]
    MW --> MW1["Compute Differential P&L Share across hierarchy (Upline Loss)"]
    MW1 --> MW2["Match Commission = 0 (CONFIRMED: no comm on player win)"]

    B -- "MATCH BET: LOST" --> ML["Consume exposure_locked (Player loses liability)"]
    ML --> ML1["Compute Differential P&L Share across hierarchy (Upline Profit)"]
    ML1 --> ML2["Generate Match Commission per bet (CONFIRMED: loss only; base/split per Q3)"]

    B -- "SESSION BET: WON or LOST" --> SB["Settle wallet_balance & exposure_locked"]
    SB --> SB1["Compute Differential P&L Share across hierarchy"]
    SB1 --> SB2["Generate Session Commission per bet on Bet Amount (CONFIRMED: win AND loss; base/split per Q4)"]

    MW2 --> FIN["Write ledger_entries + parent_child_balances + audit_logs -> COMMIT"]
    ML2 --> FIN
    SB2 --> FIN
    V2 --> FIN
```

---

## 4. Differential P&L Share Waterfall (Illustrative Hierarchy)

For a Player losing `₹1,000` (so upline net profit = `+₹1,000`):

```text
Master Admin (100% root) ── passes 90% ──▶ retains 10% = +₹100
  └── Sub Admin (90%)    ── passes 70% ──▶ retains 20% = +₹200
        └── Master (70%) ── passes 50% ──▶ retains 20% = +₹200
              └── Super Agent (50%) ── passes 30% ──▶ retains 20% = +₹200
                    └── Agent (30%) ── passes 0%  ──▶ retains 30% = +₹300
                                                      ──────────────────
                                                      Total = 100% = +₹1,000
```

If a parent grants **0%** to a child (e.g., Master `70%` grants `0%` to Super Agent):
- Super Agent gets `0%` and **cannot** grant > `0%` to Agent (`Agent = 0%`).
- Master retains the unallocated `70% - 0% = 70%` (`+₹700`).

---

## 5. Cash Settlement & Receivable / Payable (`Lena` / `Dena`)

- **Receivable (`Lena`):** Net positive amount child owes parent across settled P&L, Commissions, and Coin/Cash rules *(exact interaction confirmed via Q7)*.
- **Payable (`Dena`):** Net amount parent owes child.
- Recording a Cash Transaction (`POST /api/v1/cash/transactions`):
  1. Validates `parent_user_id === actor.id` and `child.parent_id === actor.id`.
  2. Inserts `cash_transactions` with unique `transaction_ref`.
  3. Writes paired `ledger_entries` under `bucket = 'CASH'`, `category = 'CASH_SETTLEMENT'`.
  4. Updates `parent_child_balances.cash_net` atomically.
  5. Writes `audit_logs`.

---

## 6. Reversals, Adjustments & Concurrency Guarantees

1. **No Silent Edits:** `ledger_entries` has DB triggers rejecting `UPDATE` and `DELETE`.
2. **Reversal Flow (`POST /api/v1/ledger/reversals`):**
   - References exact `original_entry_group_id` / `reverses_entry_id`.
   - Inserts exact opposite `DEBIT`/`CREDIT` entries with `category = 'REVERSAL'`, adjusts `accounts` / `parent_child_balances` atomically, and logs mandatory `reason` in `audit_logs`.
   - Enforces a unique constraint on `reverses_entry_id` so the same entry cannot be reversed twice!
3. **Concurrent Protection:**
   - Ordered row locks (`user_id ASC`) eliminate deadlocks.
   - `Idempotency-Key` + `UNIQUE (bet_id, commission_type, beneficiary_user_id)` prevent duplicate payouts on network retries or double-clicks.


---

## Phase 4.0 Implemented Transaction Flows

### 1. Parent-to-Direct-Child Coin Allocation (`ALLOCATE` / `RECLAIM`)
1. Authenticate caller via cookie-backed session (`MASTER_ADMIN..AGENT`; `CLIENT` -> `403`).
2. Enforce Redis rate limit (`coins:allocate:{actorUserId}`, 30 requests / 60s) and require `Idempotency-Key` header.
3. Validate `targetUserId !== actor.userId`, direct child relationship (`target.parentId === actor.userId` and `target.role === DIRECT_CHILD_ROLE[actor.role]`), and `ACTIVE` status on both accounts.
4. Compute payload SHA-256 hash; replay cached response if identical key+payload, or return `409 IDEMPOTENCY_CONFLICT` if payload differs.
5. Acquire PostgreSQL `FOR UPDATE` row locks on `accounts` ordered deterministically by `user_id ASC`.
6. Verify `senderBalance >= amount` (422 `INSUFFICIENT_BALANCE` if violated), update `accounts`, upsert `parent_child_balances.coin_net`, create balanced `FinancialTransaction` + 2 `LedgerEntry` lines + `CoinAllocation` + `AuditLog` + `IdempotencyRecord` inside a single Prisma transaction.

### 2. Master Admin Transaction Reversal Flow (`POST /api/v1/ledger/reversals`)
1. Restricted strictly to `MASTER_ADMIN` (`403` for all other roles).
2. Locks original `financial_transactions` row (`FOR UPDATE`), blocks duplicate reversals (`409 ALREADY_REVERSED`), and blocks non-reversible/chained reversals (`400`).
3. Locks involved `USER` `accounts` in `user_id ASC` order, verifies recipient post-reversal balance remains `>= 0` (`422` if already spent), updates `accounts` and `parent_child_balances`, sets original header status to `REVERSED`, and inserts compensating `REVERSAL` transaction + `LedgerEntry` lines linked via `reverses_transaction_id` and `reverses_entry_id` + `AuditLog`.


---

## Phase 4.1 Implemented Flows — Manual Coin Supply & User Provisioning

### 3. Master Admin Manual Coin Supply (`POST /api/v1/coins/supply`)
1. Guard enforces `actor.role === 'MASTER_ADMIN'` (`403` otherwise), Redis rate-limit (`20/60s`), and mandatory `Idempotency-Key`.
2. Validates `amount > 0` (`Decimal <= 4` decimals) and optional `reason` (`<= 500` chars).
3. Acquires `FOR UPDATE` row lock on `MASTER_ADMIN`'s `accounts` row, credits `available_coins`, posts balanced `COIN_SUPPLY` double-entry (`SYSTEM_TREASURY DEBIT`, `MASTER_ADMIN CREDIT`), logs `COIN_SUPPLY_CREDITED` in `audit_logs`, and caches response in `idempotency_records`.

### 4. Hierarchical User Creation & Reset Flows
- **Provisioning (`POST /api/v1/users`)**: Derives parent from server session, validates `password === confirmPassword` & strength, enforces `role === DIRECT_CHILD_ROLE[actor.role]`, hashes with Argon2id (never logged/returned), stores `user_credentials.must_change_password`, writes closure paths, zero-balance `accounts`/`entitlements`, and `USER_CREATED` audit record.
- **Reset Initiation (`POST /api/v1/users/[userId]/password-reset`)**: Enforces `requireManageTargetGuard`, validates non-suspended/non-locked target, stores hashed 15-min `PasswordResetToken`, logs `ADMIN_PASSWORD_RESET_INITIATED`, and outputs a one-time `/reset-password?token=...` path.


---

## Phase 4.2 Implemented Flows — Shared Cash Received / Cash Paid Engine

### 5. Parent-Child Cash Transaction Flow (`POST /api/v1/cash/transactions`)
1. Guard enforces `actor.role IN ['MASTER_ADMIN'..'AGENT']` (`CLIENT` receives `403`), Redis rate-limit (`cash:create:{actorId}`, 30/60s), and mandatory `Idempotency-Key`.
2. Validates `perspectiveType` (`CASH_RECEIVED` | `CASH_PAID`), `counterpartyUserId !== actor.userId`, positive Decimal amount (`<= 4` decimals), `paymentMethod` (`CASH` | `BANK_TRANSFER` | `UPI` | `OTHER`), optional `externalRef` / `notes`, and valid `transactionDate`.
3. Inside `prisma.$transaction`, verifies `counterparty` is strictly `actor`'s direct parent OR direct child (`NOT_DIRECT_PARENT_OR_CHILD` -> `403`), and both accounts are `ACTIVE` (`422` otherwise).
4. Derives canonical `(parentUserId, childUserId, payerUserId, receiverUserId, direction)` once:
   - `CHILD_TO_PARENT` when child pays parent (`cash_net += amount`)
   - `PARENT_TO_CHILD` when parent pays child (`cash_net -= amount`)
5. Acquires deterministic `FOR UPDATE` locks on `accounts` (`user_id ASC`), posts **one** `FinancialTransaction` (`CASH_SETTLEMENT`) + **two** `LedgerEntry` (`CASH` bucket: `DEBIT` Payer, `CREDIT` Receiver), writes **one** shared `CashTransaction` (`RECORDED`), updates `parent_child_balances.cash_net`, writes `CASH_TRANSACTION_RECORDED` audit log, and stores idempotency cache.
6. Compensating reversal (`MASTER_ADMIN` via `POST /api/v1/ledger/reversals`) writes opposite `CASH` ledger entries, marks `cash_transactions.status = 'REVERSED'`, and inversely adjusts `parent_child_balances.cash_net`.


---

## Phase 4.2.1 Flow Clarifications — Coin Transfer Integration & Player Wallet

- **Parent-to-Child Coin Wallet Transfer**:
  - Accessed via `/coins` (or `/coins?target=<childId>` launched from `/users` direct-child Details).
  - Reuses the exact `POST /api/v1/coins/allocate` flow: atomic `FOR UPDATE` locks, instant credit into the child's Coin Wallet (or Player `wallet_balance` for `CLIENT`), no child approval required, same `TXN-COIN-...` reference shown to both participants (Parent sees *Coins Transferred / भेजे गए*, Child sees *Coins Received / प्राप्त*).
- **Cash vs. Coin Isolation**:
  - Recording Cash (`POST /api/v1/cash/transactions`) writes only to `cash_transactions` + `CASH` ledger bucket and never generates playable Coins.
