# Role-Based Permission Matrix — OD Fun

Every permission listed below **must be enforced on the backend/API layer** (`requireAuth()` → `requireMfaIfEnforced()` → `requireRole()` → `requireHierarchyScope()`). Frontend UI hiding is convenience only and never a security boundary.

---

## 1. Hierarchy & Scope Definitions

- **Hierarchy Chain:** `Master Admin (0) → Master (1) → Super Agent (2) → Agent (3) → Client / Player (4)`
- **Scope Legend:**
  - **Global:** All records across all branches (Master Admin only)
  - **Downline:** Records belonging to users where `(actor_id, target_id)` exists in `user_hierarchy_paths`
  - **Direct Child:** Only users where `target.parent_id === actor.id`
  - **Self:** Only `target.id === actor.id`
  - **No (`403`):** Strictly forbidden on the server

---

## 2. Granular Server-Side Permission Matrix

| Module / Action | Master Admin | Master | Super Agent | Agent | Client / Player |
|---|---|---|---|---|---|
| **Dashboards & Analytics** | | | | | |
| System-wide Dashboard | Yes (Global) | No | No | No | No |
| Role-specific Branch Dashboard | Yes | Yes (Downline) | Yes (Downline) | Yes (Downline) | Yes (Self only) |
| View Sibling / Other Branch Data | No *(Global for Admin)* | No | No | No | No |
| **User & Hierarchy Management** | | | | | |
| Create Direct Child User | Yes (Master) | Yes (Super Agent) | Yes (Agent) | Yes (Client) | No |
| View User List & Tree | Global | Downline | Downline | Downline | No |
| View Individual User Profile | Global | Downline + Self | Downline + Self | Downline + Self | Self |
| Suspend / Lock / Bet-Lock User | Global | Downline | Downline | Downline (Client) | No |
| **Entitlements (Share & Commissions)** | | | | | |
| Set Direct Child P&L Share % (≤ own) | Yes | Yes | Yes | No *(Player = 0%)* | No |
| Set Direct Child Match Comm % (≤ own) | Yes | Yes | Yes | No *(Player = 0%)* | No |
| Set Direct Child Session Comm % (≤ own) | Yes | Yes | Yes | No *(Player = 0%)* | No |
| Configure Casino Commission Rules | Yes (Global) | Direct Child *(≤ own, TBD)* | Direct Child *(≤ own, TBD)* | No *(Player = 0%)* | No |
| **Coins & Wallet** | | | | | |
| Allocate Coins (`available_coins` → child) | Yes (Direct Child) | Yes (Direct Child) | Yes (Direct Child) | Yes (Direct Child) | No |
| View Coin Allocation History | Global | Downline + Self | Downline + Self | Downline + Self | Self (Credits) |
| **Games, Bets & Settlements** | | | | | |
| Browse Markets (Match / Session / Casino) | Yes (Admin view) | Yes (View) | Yes (View) | Yes (View) | Yes (Play) |
| Place Match / Session / Casino Bets | No | No | No | No | **Yes (Client only)** |
| View Bet Lists & Open Exposure | Global | Downline | Downline | Downline | Self |
| Create / Suspend / Settle Markets | Yes | No | No | No | No |
| **Ledger, Cash & Reports** | | | | | |
| View Ledger Entries | Global | Downline + Self | Downline + Self | Downline + Self | Self |
| Record Cash Transaction (`Lena`/`Dena`) | Direct Child | Direct Child | Direct Child | Direct Child | No |
| View Parent-Child Receivables/Payables | Global | Direct Parent & Children + Downline | Direct Parent & Children + Downline | Direct Parent & Clients | Self (vs. Agent) |
| View P&L & Commission Reports | Global | Downline + Self | Downline + Self | Downline + Self | Self Statement |
| Post Ledger Reversal / Adjustment | Yes (Audited) | No | No | No | No |
| Run System Reconciliation Report | Yes | No | No | No | No |
| **Security & Audit** | | | | | |
| View Security & Financial Audit Logs | Global | Downline | Downline (Limited) | Downline (Limited) | Self Logins |
| Manage Own 2FA, Sessions & Password | Yes | Yes | Yes | Yes | Yes |

---

## 3. Mandatory Enforcement Invariants

1. **Zero Role Escalation:** A parent can only create a child at `actor.level + 1` (unless Q6 permits skipped levels, which would require explicit Master Admin policy).
2. **Zero Entitlement Amplification:** `child.pl_share_pct <= actor.pl_share_pct`, `child.match_comm_pct <= actor.match_comm_pct`, `child.session_comm_pct <= actor.session_comm_pct`, `child.casino_comm_pct <= actor.casino_comm_pct`. If `actor` has `0`, `child` is forced to `0`.
3. **Zero Cross-Branch Leakage:** Any query with a `targetUserId` parameter joins/filters on `user_hierarchy_paths WHERE ancestor_id = actor.id AND descendant_id = targetUserId` (bypassed only when `actor.role === 'MASTER_ADMIN'`).


---

## Phase 4.3, 4.3.1 & 4.3.2 Updated Role Matrix (5-Tier + Cumulative P&L Pool)

| Capability | `MASTER_ADMIN` | `MASTER` | `SUPER_AGENT` | `AGENT` | `CLIENT` |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Manual Coin Supply (`POST /api/v1/coins/supply`) | Yes | No (`403`) | No (`403`) | No (`403`) | No (`403`) |
| Create Direct-Child Account | `MASTER` | `SUPER_AGENT` | `AGENT` | `CLIENT` | No (`403`) |
| Allocate Coins (`POST /api/v1/coins/allocate`) | To `MASTER` | To `SUPER_AGENT` | To `AGENT` | To `CLIENT` | No (`403`) |
| Record Cash Transaction (`POST /api/v1/cash/transactions`) | Direct Child (`MASTER`) | Direct Parent / Child | Direct Parent / Child | Direct Parent / Child (`CLIENT`) | No (`403`) |
| Modify Own Granted P&L Share % | N/A (`100%` ceiling) | No (`403` Read-Only) | No (`403` Read-Only) | No (`403` Read-Only) | No (`403`) |
| Configure Direct Child P&L Share % (`PATCH /api/v1/shares/[userId]`) | To `MASTER` (`SUM ≤ 100%`) | To `SUPER_AGENT` (`SUM ≤ own`, `≥ SUM(downline)`) | To `AGENT` (`SUM ≤ own`, `≥ SUM(downline)`) | No (`CLIENT = 0%`, Read-Only, `403`) | No (`403`) |
| Reverse Posted Financial Transaction | Yes | No (`403`) | No (`403`) | No (`403`) | No (`403`) |
| Run Reconciliation (`POST /api/v1/reports/reconciliation`) | Yes | No (`403`) | No (`403`) | No (`403`) | No (`403`) |


---

## Phase 4.2.1 Permission & Wallet Clarity

- **Direct-Child Coin Transfer (`/coins`, `POST /api/v1/coins/allocate`)**: Only an active direct parent (`MASTER_ADMIN` through `AGENT`) may transfer playable Coins into a direct child's Coin Wallet (`/coins?target=<childId>` shortcut integrated inside `/users` direct-child Details). Instant atomic posting — no child approval/rejection required.
- **Player Game Wallet (`CLIENT`)**: Views `Available Coins`, `Locked / Exposure Coins`, `Coins Received`, `Coins Used`, and Coin transaction history; cannot allocate Coins downward (`403`) or initiate Cash postings (`403`).
