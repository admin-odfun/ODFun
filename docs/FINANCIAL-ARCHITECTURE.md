# Financial Architecture — OD Fun

## 1. Core Architectural Principles

1. **Append-Only Ledger (No Silent Mutations):** Financial records in `ledger_entries` are immutable. Database triggers/permissions forbid `UPDATE` and `DELETE`. Mistakes are corrected exclusively via `REVERSAL` or `ADJUSTMENT` entries referencing the original `ledger_entry_id`.
2. **Exact Fixed-Point Arithmetic:** All monetary values (Coins, INR, stakes, P&L, commissions, receivables/payables) use `NUMERIC(18, 4)` (or `NUMERIC(18, 2)` for display). Floating-point types (`FLOAT`, `DOUBLE`, JS `Number` for final ledger math) are prohibited; backend calculations use arbitrary-precision decimals (e.g., `decimal.js` / PostgreSQL numeric) with deterministic rounding (`ROUND_HALF_EVEN` or explicit rule confirmed in Phase 1).
3. **Atomic Transactions & Row Locking:** Every Coin transfer, bet placement, settlement, or cash transaction executes inside a single ACID database transaction using `SELECT ... FOR UPDATE` ordered deterministically by `user_id` (ascending) to prevent deadlocks and race conditions.
4. **Idempotency Guarantees:** Every mutating financial endpoint requires an `Idempotency-Key` (and unique `transaction_ref` / `settlement_key`) stored with a `UNIQUE` database constraint so retries never double-credit or double-debit.
5. **Strict Separation of Buckets:**
   - **Coins (`available_coins` / `allocated_coins`)**
   - **Player Wallet (`wallet_balance` vs. `exposure_locked`)**
   - **P&L Share Balances (`receivable_balance` / `payable_balance`)**
   - **Match Commission**
   - **Session Commission**
   - **Casino Commission (isolated module)**
   - **Cash Settlement Ledger**

---

## 2. End-to-End Financial Flows

### 2.1 Coin Allocation Flow (Parent → Direct Child)
```mermaid
sequenceDiagram
    participant P as Parent User
    participant API as Backend API
    participant DB as PostgreSQL (ACID Tx)

    P->>API: POST /api/coins/allocate (childId, amount, idempotencyKey)
    API->>API: Verify Session + RBAC + Direct-Child Check
    API->>DB: BEGIN TRANSACTION
    API->>DB: Check idempotencyKey (abort if duplicate)
    API->>DB: Lock Parent & Child coin_accounts FOR UPDATE (sorted by ID)
    API->>DB: Verify amount > 0 AND parent.available_coins >= amount
    API->>DB: parent.available_coins -= amount; parent.allocated_coins += amount
    API->>DB: child.available_coins += amount (or player wallet_balance += amount)
    API->>DB: Insert coin_allocations (unique transaction_ref)
    API->>DB: Insert 2 ledger_entries (DEBIT Parent, CREDIT Child)
    API->>DB: Insert audit_logs entry
    API->>DB: COMMIT
    API-->>P: 201 Created (transaction_ref, updated balances)
```

---

### 2.2 Differential P&L Share Calculation Flow
Suppose a Player settles a bet resulting in Player Net Outcome $P$ (if Player loses ₹1,000, Player P&L = `-1000`, House/Upline Gross Profit = `+1000`; if Player wins ₹1,000, Player P&L = `+1000`, House/Upline Gross Loss = `-1000`):

1. Load hierarchy chain from Player's `Agent` up to `Master Admin` (`Agent → Super Agent → Master → Master Admin`), using the approved entitlement policy *(pending settlement formula confirmation)*.
2. Illustrative differential example once confirmed:
   - $R_{\text{Agent}} = E_{\text{Agent}}$
   - $R_{\text{SuperAgent}} = E_{\text{SuperAgent}} - E_{\text{Agent}}$
   - $R_{\text{Master}} = E_{\text{Master}} - E_{\text{SuperAgent}}$
   - $R_{\text{MasterAdmin}} = 100\% - E_{\text{Master}}$
3. Verify invariant:
   $$\sum_{i} R_i = 100.0000\%$$
4. Allocate $\text{ShareAmount}_i = (-P) \times \frac{R_i}{100}$ (with deterministic remainder handling on the last cent so sum of rounded shares equals exact $-P$).
5. Record individual `pl_share_distributions` and corresponding `ledger_entries` (`ENTRY_CATEGORY = 'PL_SHARE'`).

---

### 2.3 Match Commission vs. Session Commission Flows

| Dimension | Match Commission | Session Commission |
|---|---|---|
| **When Triggered** | **Only** when Player **loses** a settled Match Bet | On **every** eligible settled Session Bet (win or lose) |
| **When NOT Triggered** | Player wins (or void/cancelled bet) | Void/cancelled bet *(to confirm in Q5)* |
| **Granularity** | Individual `match_bet_id` settlement | Individual `session_bet_id` settlement |
| **Calculation Basis** | Configured Match Commission % *(base: stake vs. net loss — Q3)* | Configured Session Commission % × applicable Bet Amount *(Q4)* |
| **Entitlement Cap** | `0 <= child <= parent`, zero = cannot grant further | `0 <= child <= parent`, zero = cannot grant further |
| **Ledger Category** | `MATCH_COMMISSION` | `SESSION_COMMISSION` |

### 2.4 Casino Commission Module (Future-Ready)
- Isolated `casino_commission_configs` and `casino_commission_records` (or unified `commission_distributions` with `commission_type = 'CASINO'`) keyed by `game_provider`, `game_category`, and hierarchy entitlement.
- Zero coupling with Match/Session calculation strategies via a Strategy interface (`CommissionCalculator`).

---

## 3. Parent-Child Receivable / Payable & Cash Settlement
*(Detailed sequence diagrams in [FINANCIAL-FLOWS.md](./FINANCIAL-FLOWS.md).)*

- Every parent-child pair has a traceable net position stored in `parent_child_balances` (and derived authoritatively from `ledger_entries`) across:
  - Allocated Coins (`COINS` -> `COINS` for agents/admins, `COINS` -> `WALLET` for Clients/Players)
  - P&L Share obligations (`PL_SHARE`)
  - Match & Session Commissions (`MATCH_COMM`, `SESSION_COMM`)
  - Cash Transactions (`CASH_RECEIVED` / `CASH_PAID`)
- **Receivable (`Lena`):** Amount owed *by* child *to* parent.
- **Payable (`Dena`):** Amount owed *by* parent *to* child.
- Cash settlement entries reduce or clear receivable/payable obligations via `ledger_entries` (`bucket = 'CASH'`, `category = 'CASH_SETTLEMENT'`) with receipt/reference metadata and audit trail.
- Reversals enforce `UNIQUE (reverses_entry_id)` so a single ledger entry can never be reversed twice.

---

## 4. Daily & On-Demand Reconciliation Checks

Automated reconciliation job verifies:
1. $\sum \text{Credits} - \sum \text{Debits}$ matches expected system conservation invariants per currency/bucket.
2. For every `account_user_id` and `(parent_user_id, child_user_id)`, `accounts` and `parent_child_balances` match `SUM(ledger_entries)` within that bucket.
3. For every settled bet, sum of distributed P&L shares equals `100%` of upline net P&L.
4. No negative `available_coins`, `wallet_balance`, or `exposure_locked` exists anywhere in the database.


---

## Phase 4.0 Implemented Specification (Financial Core Foundation)

### Single Source of Financial Truth & Double-Entry Rules
- **Authoritative Ledger Header (`financial_transactions`)**: Every posted financial event creates one `FinancialTransaction` header (`POSTED` / `REVERSED`) enforcing `total_debit = total_credit AND total_debit > 0` at both domain (`validateBalancedPostingLines`) and PostgreSQL `CHECK` constraint levels.
- **Immutable Ledger Lines (`ledger_entries`)**: Linked via `financial_transaction_id` and `entry_group_id` with explicit `account_scope` (`USER` | `SYSTEM_TREASURY`). PostgreSQL `BEFORE UPDATE OR DELETE` trigger (`trg_financial_transactions_immutable`) permits only `POSTED -> REVERSED` status transitions on headers, while `trg_ledger_entries_immutable` blocks all updates and deletions on ledger lines.
- **Operational Balance Parity**:
  - `MASTER_ADMIN..AGENT` primary operational balance resides in `accounts.available_coins` (`COINS` bucket).
  - `PLAYER` primary operational balance resides in `accounts.wallet_balance` (`WALLET` bucket).
  - Across every account: `SUM(All CREDIT) - SUM(All DEBIT) === account operational balance`. When only `OPENING_BALANCE`, `COIN_ALLOCATION` receipts, and `COIN_ALLOCATION` disbursements exist: `Opening Balance + Coins Received - Coins Allocated === Available Balance`.
- **Precision**: `decimal.js` (`precision: 28`, `ROUND_HALF_EVEN`) paired with PostgreSQL `NUMERIC(18, 4)`. JavaScript `Number` is never used for monetary arithmetic.
- **Open Questions Q1 & Q2 Status**:
  - **Q1 (Coin Reclaim / Withdrawal)** remains **OPEN** (`Pending Q1 confirmation` per `BUSINESS-LOGIC.md` & `API.md`). Schema enums preserve `COIN_RECLAIM` / `RECLAIM` cleanly for future confirmation, while `executeCoinOperation` & `/coins` UI enforce allocation-only (`RECLAIM_PENDING_CONFIRMATION`) until approved.
  - **Q2 (Master Admin Coin Supply)** remains **OPEN** for production UI/API minting rules. Only development/testing seed (`prisma/seed.ts` -> `ensureDevSeedOpeningBalance`) initializes `masteradmin` with a balanced `SYSTEM_TREASURY DEBIT -> masteradmin CREDIT` (`OPENING_BALANCE`) transaction.


---

## Phase 4.1 Update — Master Admin Manual Coin Supply (`COIN_SUPPLY`)

- **Q2 Resolution (Master Admin Coin Supply)**: Confirmed exclusive `MASTER_ADMIN` manual Coin Supply (`COIN_SUPPLY`). Only `MASTER_ADMIN` can mint Coins into their own wallet via `POST /api/v1/coins/supply`. All other downstream roles (`MASTER..PLAYER`) receive `403 FORBIDDEN`.
- **Accounting Treatment**:
  - Posts a balanced `FinancialTransaction` (`category = 'COIN_SUPPLY'`, ref prefix `TXN-SUP-...`, `idempotencyKey`) with two immutable `LedgerEntry` lines:
    1. `SYSTEM_TREASURY` (`account_scope = 'SYSTEM_TREASURY'`, `account_user_id = NULL`) — `DEBIT` (`COINS`)
    2. `MASTER_ADMIN` (`account_scope = 'USER'`, `account_user_id = masterAdmin.id`) — `CREDIT` (`COINS`, updating `accounts.available_coins` atomically under `FOR UPDATE`)
  - Does **not** create a `CashTransaction`.
  - Distinguishable from both `OPENING_BALANCE` (dev/test seed) and `COIN_ALLOCATION` (parent-to-direct-child transfers).
  - Compensating reversals are supported strictly by `MASTER_ADMIN` via `POST /api/v1/ledger/reversals` provided `available_coins >= amount`.
- **Reconciliation Treatment**: [reconciliation.service.ts](file:///C:/Users/aa/.gemini/antigravity/scratch/ODFun/src/server/finance/reconciliation.service.ts) tracks `openingBalanceIssued` and `manualCoinSupplyIssued` cleanly inside `treasuryNetIssued` (`SUM(DEBIT) - SUM(CREDIT)` on `SYSTEM_TREASURY`), guaranteeing `treasuryNetIssued === totalUserHoldings`.


---

## Phase 4.2 Update — Real Cash Transaction Engine (`CASH` Bucket)

- **Strict Financial Separation (Coins vs. Cash)**:
  - **Cash Transaction (`CASH` / `CASH_SETTLEMENT`)**: Tracks real money received (`Cash Received / प्राप्त`) and paid (`Cash Paid / भुगतान`) between a direct parent and direct child. Stored in `cash_transactions`, `financial_transactions`, `ledger_entries` (`bucket = 'CASH'`), and `parent_child_balances.cash_net`.
  - **Zero Automatic Coin / Wallet Side-Effects**:
    - Recording a Cash Transaction **never** changes `accounts.available_coins`, `accounts.wallet_balance`, `accounts.exposure_locked`, `coin_net`, `pl_net`, or commissions.
    - **Coin Allocation** (`COIN_ALLOCATION`) and **Master Admin Coin Supply** (`COIN_SUPPLY`) **never** automatically create a Cash Transaction.
- **Single Shared Transaction Model**:
  - One `CashTransaction` (`TXN-CASH-...`) + one balanced `FinancialTransaction` (`totalDebit === totalCredit`) + two paired `LedgerEntry` lines (`DEBIT` Payer `CASH`, `CREDIT` Receiver `CASH`) represent both sides without double-counting.
  - Perspective (`CASH_RECEIVED` vs `CASH_PAID` vs `OVERSIGHT`) is computed dynamically from the authenticated viewer's user ID.
- **Status & Unresolved Confirmation Rules (`Q7` & Verification)**:
  - No two-party confirmation workflow or external payment gateway is approved yet; entries record with `status = 'RECORDED'` (explicitly labeled self-reported / unverified) and transition to `REVERSED` only via `MASTER_ADMIN` compensating ledger reversal (`POST /api/v1/ledger/reversals`).
  - `CashTransactionStatus` (`RECORDED`, `PENDING_CONFIRMATION`, `CONFIRMED`, `REJECTED`, `REVERSED`) keeps the model extensible without inventing unapproved settlement effects.
- **Cash Conservation & Pairwise Reconciliation**:
  - [reconciliation.service.ts](file:///C:/Users/aa/.gemini/antigravity/scratch/ODFun/src/server/finance/reconciliation.service.ts) asserts global `CASH` bucket conservation (`SUM(CASH CREDIT) === SUM(CASH DEBIT)`), per-user `CASH` running snapshot parity, and `parent_child_balances.cash_net` parity against active `cash_transactions`.


---

## Phase 4.2.1 Update — Global Coin-Only Display & Coin Wallet Transfer Integration

- **Approved Numeric & Visual Coin Rule**:
  - **Underlying Valuation**: `1 Coin = 1 Indian Rupee` remains intact mathematically across PostgreSQL `NUMERIC(18, 4)` and `Decimal.js` arithmetic (`precision: 28`, `ROUND_HALF_EVEN`).
  - **User-Facing Coin-Only Policy**: All user-facing screens display **Coins only** paired with the custom golden `<CoinIcon />` emblem (`src/components/brand/CoinIcon.tsx`) and `formatCoins()` — zero `₹`, `Rs.`, `INR`, or `Rupee` strings appear on any portal page.
- **Reused Coin Transfer Engine**: Parent-to-Direct-Child Coin transfers reuse `executeCoinOperation` (`POST /api/v1/coins/allocate`) atomically with no child confirmation required, single shared `TXN-COIN-...` reference, and opposite perspectives (`Coins Transferred` vs `Coins Received`).
- **Role Clarity**:
  - **Master Admin Coin Supply (`COIN_SUPPLY`)**: Manual minting exclusively for `MASTER_ADMIN`.
  - **Coin Allocation (`COIN_ALLOCATION`)**: Direct Parent → Direct Child playable Coin transfer.
  - **Cash Transaction (`CASH_SETTLEMENT`)**: External administrative cash recordkeeping (`CASH` bucket); never creates playable Coins.
  - **Player Game Wallet (`PLAYER`)**: Displays `Available Coins`, `Exposure Locked`, `Coins Received`, `Coins Used`, and immutable history ready for Session-wise & Bet-by-Bet play.


---

## Phase 4.4 Financial Architecture Update

- **`SYSTEM_TREASURY` Bucket Separation**: `reconciliation.service.ts` tracks Coin/Wallet conservation (`bucket IN ('COINS', 'WALLET')`, including `BET_SETTLEMENT` treasury net) independently from `PL_SHARE` bucket conservation (`SUM(CREDIT) === SUM(DEBIT)` on `bucket = 'PL_SHARE'`), plus `EXPOSURE` net balance parity and `parent_child_balances.pl_net` parity.
- **Reversals**: `MASTER_ADMIN` can reverse a `PL_SHARE` transaction via `POST /api/v1/ledger/reversals`, which posts balanced inverse `PL_SHARE` entries, marks `pl_settlements.status = 'REVERSED'`, and inversely adjusts `parent_child_balances.pl_net`.
