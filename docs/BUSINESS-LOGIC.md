# Business Logic Specification — OD Fun

This document separates **Confirmed Rules**, **Architectural Invariants**, and **Unresolved Questions** so no undocumented rules are invented silently.

---

## 1. Confirmed Financial Systems (Must Remain Separate)

### 1.1 Coins System
- **1 Coin = 1 INR** (exact numerical parity; stored in fixed-point decimal, never floating-point).
- **Parent-to-Child Allocation:** A parent allocates Coins strictly from their `available_coins` balance to a **direct child**.
- **Balance Conservation:** On allocation of amount $A > 0$:
  - Parent `available_coins` decreases by $A$.
  - Child `available_coins` (or `wallet_balance` for Client/Player) increases by $A$.
  - `A <= parent.available_coins` is strictly enforced atomically on the server.
- **Traceability:** Every allocation generates a unique `transaction_ref`, an immutable `coin_allocations` record, corresponding `ledger_entries` (Debit parent, Credit child), and an audit log.
- **Separation of Balances:** Player `wallet_balance` (spendable/bettable funds) and other obligations (exposure, pending bets, cash receivables/payables, commissions) must remain cleanly distinguishable.

---

### 1.2 Profit & Loss (P&L) Share Distribution
- Share percentages represent participation in **both profit and loss**.
- **Cumulative Entitlement Model:** A parent grants a cumulative share entitlement $E_{\text{child}}$ to a direct child, constrained by:
  $$0 \le E_{\text{child}} \le E_{\text{parent}} \le 100$$
- **Differential Retention Formula:** Each level's actual retained share is:
  $$\text{Retained}(\text{node}) = E_{\text{node}} - E_{\text{direct\_child}}$$
  (For the Agent directly above a Client/Player, $E_{\text{player}} = 0$, so Agent retains $E_{\text{agent}}$.)

#### Illustrative Example *(Confirmed Removal of Sub Admin; Settlement Payout Formula Pending Stakeholder Confirmation)*
| Role | Configurable P&L Share % | Notes |
|---|---|---|
| Master Admin | 100% platform root ceiling | Configures per-user `%` for direct `Master` accounts (no hardcoded defaults) |
| Master | Configurable (`0%–100%`) | Cannot grant child more than own configured `%` |
| Super Agent | Configurable (`0%–Master%`) | Cannot grant child more than own configured `%` |
| Agent | Configurable (`0%–SuperAgent%`) | Leaf operator above Client (`Client` fixed at `0%`) |
| Client | 0% | End player; never holds downline share |

- **Zero-Entitlement Guard:** If a parent does not grant share entitlement ($E_{\text{node}} = 0$), that child **cannot** grant any share further down ($E_{\text{grandchild}}$ must remain $0$).
- **Unallocated Share:** Any unallocated differential ($E_{\text{parent}} - E_{\text{child}}$) remains with the parent/appropriate upper-level account.

---

### 1.3 Match Commission
- **Trigger Condition:** Applies **only when the Player loses** a settled Match Bet.
- **Win Condition:** **Zero Match Commission** is generated when the Player wins.
- **Granularity:** Calculated and recorded at the **individual Match Bet / settlement level** using the applicable configured percentage.
- **Hierarchy Distribution:** Distributed across eligible hierarchy levels according to granted Match Commission entitlements.
- **Separation:** Completely separate from Session Commission and P&L Share.

---

### 1.4 Session Commission
- **Trigger Condition:** Applies to **every eligible Session Bet**, regardless of whether the Player **wins or loses**.
- **Calculation Basis:** Calculated using the configured percentage and the applicable **Bet Amount** (must **not** be calculated only from Player net profit or loss).
- **Granularity:** Every eligible Session Bet produces its own traceable commission record linked to that bet.
- **Separation:** Completely separate from Match Commission and P&L Share.

---

### 1.5 Commission Entitlements & Casino Module
- **Top-Down Authorization Chain:**
  - `Master Admin` configures entitlement for `Master`.
  - `Master` grants a permitted portion to `Super Agent`.
  - `Super Agent` grants a permitted portion to `Agent`.
- **Upper-Bound Rule:** A user can **never** grant more commission entitlement than they possess:
  $$0 \le C_{\text{child}} \le C_{\text{parent}}$$
- **Zero-Entitlement Guard:** If a level receives `0` entitlement, it cannot grant that commission type further down.
- **Casino Commission:** Must be architected as a **separate configurable module** (`commission_type = 'CASINO'`) for later rule specification without refactoring Match/Session tables.

---

## 2. Ledger & Cross-Connection Rules
- Every financial event is visible up the authorized ancestor chain (`Client → Agent → Super Agent → Master → Master Admin`), while sibling and unrelated branches remain strictly isolated.
- Financial entries are **append-only**: silent edits or deletions are prohibited. Errors are corrected strictly via traceable **Reversal** or **Adjustment** entries referencing the original record.

---

## 3. Unresolved Questions & Pending Business Decisions

> [!IMPORTANT]
> The following questions must be finalized with the stakeholder before implementing financial settlement code in Phase 3/4. No undocumented assumptions will be hardcoded.

| ID | Topic | Question to Confirm | Impacted Modules |
|---|---|---|---|
| **Q1** | **Coin Reclaim / Withdrawal** | Can a parent reclaim/deduct Coins back from a direct child (or only allocate)? Can a child request withdrawal? | Coins, Wallet, Ledger |
| **Q2** | **Master Admin Coins Supply** | Does Master Admin mint/add Coins arbitrarily (with audit log) or start from a fixed treasury balance? | Coins, Master Admin Dashboard |
| **Q3** | **Match Commission Base & Formula** | On a losing Match Bet, is Match Commission calculated on the **stake** or on the **net loss amount**? And is the hierarchy split **differential** (like P&L share: parent% minus child%) or **fixed/additive per level**? | Match Commission, Ledger |
| **Q4** | **Session Commission Base & Formula** | For Session Bets (especially lay/back or fancy markets), is "applicable Bet Amount" the **stake** or **max liability/risk**, and is the hierarchy distribution **differential** (`parent% - child%`) or **per-tier additive**? | Session Commission, Ledger |
| **Q5** | **Void / Cancelled / Draw Bets** | If a Match or Session Bet is voided, cancelled, or abandoned, are commissions strictly `0` and exposures released? | Bets, Commissions, Ledger |
| **Q6** | **Skipped Hierarchy Levels** | Must users always follow the strict 5-step path (`Master Admin → Master → Super Agent → Agent → Client`), or can an upper role (e.g., Master Admin) create a Client/Agent directly? If allowed, how does unallocated share roll up? | User Hierarchy, P&L Share |
| **Q7** | **Cash vs. Coin Settlement** | How are "Cash transactions" and "Receivable / Payable balances" settled between parent and child? Does a Cash settlement clear P&L/Commission dues separately from Coins, or also adjust Coin balances? | Cash Ledger, Receivable/Payable |
| **Q8** | **Mid-Bet Entitlement Edits** | If a parent changes a child's P&L share or Commission % while bets are open, do open bets use the **snapshot at bet placement** or the **rate at settlement**? *(Recommended: snapshot or explicit rule)* | Bet Settlement, Audit |
| **Q9** | **Games & Odds Source** | Are Match/Session games simulated/manual admin-settled initially, or integrated with an external sports/odds feed API? | Games, Integrations |
| **Q10** | **Player Self-Registration vs. Agent-Only** | Can Clients/Players self-register (with Google/Email) under a referral/agent code, or are all accounts strictly created by their parent? | Auth, Onboarding |


---

## Phase 4.2.1 Approved Business Clarifications

- **1 Coin = 1 Indian Rupee (Underlying Valuation) / Coins-Only Display**:
  - Numerically `1 Coin = 1 Indian Rupee` across internal accounting and decimal storage (`NUMERIC(18, 4)`), while the **user-facing platform displays Coins only** with the custom metallic-gold **OD Fun `CoinIcon`** (`src/components/brand/CoinIcon.tsx`) and never renders `₹`, `Rs.`, or `INR`.
- **Direct Parent-to-Child Coin Transfers**: Instant atomic transfers via existing `CoinAllocation` flow without counterparty acceptance/rejection delays.
- **Player Game Wallet (`PLAYER`)**: Separates `Available Coins` (`wallet_balance`), `Exposure Locked` (`exposure_locked`), `Coins Received`, and `Coins Used` (`BET_LOCK` / `BET_SETTLEMENT` net usage) cleanly ahead of Phase 5 Session-wise and Bet-by-Bet play.


---

## Phase 4.3, 4.3.1 & 4.3.2 Approved Business Decisions & Pending P&L Semantics

- **Permanent 5-Tier Role Hierarchy:** `MASTER_ADMIN → MASTER → SUPER_AGENT → AGENT → PLAYER` (`SUB_ADMIN` permanently removed from active roles, creation flows, dashboards, and Prisma/PostgreSQL enums; legacy accounts archived non-destructively in `legacy_sub_admin_archives` with frozen Coins/Cash preserved).
- **Cumulative Downline P&L Share Allocation Pool (Phase 4.3.2):**
  - Exact `Decimal.js` arithmetic (`ROUND_HALF_EVEN`, zero floating-point cap validation) stored in versioned `user_entitlements` rows with non-destructive history and `PL_SHARE_CONFIG_UPDATED` audit logging (`previousAggregateAllocatedPct`, `newAggregateAllocatedPct`, `remainingCapacityPct`, `actorRole`, `requestId`, `ipAddress`, `userAgent`).
  - **Shared Parent Pool Formula:** `Total Direct Child Allocation = SUM(all active direct children's granted %)`, `Remaining Allocation Capacity = Parent Effective Granted % - Total Direct Child Allocation`. Updating child `i` excludes child `i`'s prior share first and requires `SUM(other active direct children) + newPct <= Parent Granted %` (`422 PL_CAP_EXCEEDED`).
  - **Cumulative Downline Reduction Guard:** A parent cannot reduce a direct child below the aggregate sum already distributed across all active direct children of that child (`newPct < SUM(target direct children)` -> `422 DOWNLINE_TOTAL_EXCEEDS_NEW_CAP`).
  - **Self-Edit Prohibition & Direct-Parent Isolation:** No child can modify its own granted percentage (`403 SELF_PL_EDIT_FORBIDDEN`) or modify any ancestor/parent/sibling/cross-branch/skip-level account (`403 NOT_DIRECT_CHILD`).
  - **Over-Allocated Legacy Exception Policy (`A2`):** Existing data exceptions are never silently auto-reduced; strict downward remediation (`newPct < currentPct` and `>= downlineTotal`) is permitted to restore compliance while positive increases remain blocked (`422 PL_CAP_EXCEEDED`).
  - **PLAYER Policy Confirmation:** `PLAYER` remains fixed at `0.00%` entitlement; `AGENT` sees `0.00%` maximum allocation limit and views direct `PLAYER` accounts read-only (`PATCH` by `AGENT` rejected `403 PL_CONFIG_FORBIDDEN`).
- **Pending Phase 5 Settlement Semantics (`settlementExecutionActive = false`):**
  - Bet-time P&L settlement payout calculations (`Q8` bet-time snapshot rule, exact match/session settlement distribution formulas) remain explicitly deferred to Phase 5; Coin Wallet & Cash Ledgers are completely untouched by P&L share changes.


---

## Phase 4.4 Business Logic — OPTION A Bet Snapshots & Differential P&L Distribution

- **Active Hierarchy**: `MASTER_ADMIN → MASTER → SUPER_AGENT → AGENT → PLAYER` (`PLAYER` fixed at `0%` P&L). Legacy `"CLIENT"` is rejected (`400`) on user creation.
- **OPTION A Placement Snapshot**: At `POST /api/v1/bets`, the system snapshots the player's entire verified ancestor chain (`grantedPlSharePct`, `retainedDifferentialPct`, `entitlementId`, `snapshotHash`) into `bet_pl_snapshots` and `bets.entitlement_snapshot`. Subsequent edits to `user_entitlements` never affect open bets.
- **Differential Share Formula**:
  - `MASTER_ADMIN = 100% - E_M`
  - `MASTER = E_M - E_SA`
  - `SUPER_AGENT = E_SA - E_A`
  - `AGENT = E_A`
  - Any `0.0001` rounding residual is deterministically assigned to `MASTER_ADMIN` so `SUM(distributions) === -playerNetPl` strictly.
- **Symmetry & Zero-P&L**: Player Net P&L `< 0` yields positive upline profit; Player Net P&L `> 0` yields negative upline loss; Player Net P&L `= 0` (`VOID`/`CANCELLED`) records `ZERO_NOOP` with zero ledger postings.
- **Isolation**: `PL_SHARE` posts solely to the `PL_SHARE` ledger bucket + `parent_child_balances.pl_net`, leaving `available_coins`, `cash_transactions`, and dormant commission distributions (`MATCH_COMM`, `SESSION_COMM`, `CASINO_COMM`) untouched.
