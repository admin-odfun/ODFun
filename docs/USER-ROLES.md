# User Roles & Hierarchy Specification — OD Fun

## 1. Role Hierarchy Tree

```text
Master Admin (Level 0 - Root)
 └── Sub Admin (Level 1)
      └── Master (Level 2)
           └── Super Agent (Level 3)
                └── Agent (Level 4)
                     └── Client / Player (Level 5 - Leaf)
```

---

## 2. Role Definitions & Responsibilities

| Level | Role | Can Create / Manage | Visibility Scope | Key Financial Capabilities |
|---|---|---|---|---|
| **0** | **Master Admin** | Sub Admins (and system-wide config) | Entire platform across all branches | Global Coin supply/allocation, Sub Admin P&L & Commission entitlements, global ledger, system audit |
| **1** | **Sub Admin** | Masters in own branch | Own profile + entire downward subtree | Allocate Coins to Masters, set Master P&L & Commission entitlements (capped by own), view branch ledger/reports |
| **2** | **Master** | Super Agents in own branch | Own profile + entire downward subtree | Allocate Coins to Super Agents, set Super Agent P&L & Commission entitlements, view branch ledger/reports |
| **3** | **Super Agent** | Agents in own branch | Own profile + entire downward subtree | Allocate Coins to Agents, set Agent P&L & Commission entitlements, view branch ledger/reports |
| **4** | **Agent** | Clients / Players in own branch | Own profile + direct Clients/Players | Allocate Coins to Players, view Player bets/exposure/P&L/commissions, settle cash balances |
| **5** | **Client / Player** | None (leaf account) | Own profile, wallet, bets, own ledger only | Receive Coins into Wallet, place Match/Session/Casino bets, view personal statements |

---

## 3. Authorization & Branch Isolation Rules

### 3.1 Server-Side Enforcement (Mandatory)
- Every API endpoint and server action **must** resolve the authenticated actor (`session.userId`, `session.role`) from a verified server session—never from client-supplied `role` or `parentId` headers/fields.
- Before returning or mutating any target user, ledger, bet, or report:
  1. **Role Capability Check:** Does `actor.role` have permission for this action?
  2. **Hierarchy Ancestry Check:** Is `targetUser` either `actor` itself (where allowed) or a descendant of `actor` in the hierarchy tree (unless `actor.role === MASTER_ADMIN`)?
  3. **Direct-Child Check (for mutations):** Operations like Coin allocation, P&L share editing, and Commission entitlement editing apply strictly to **direct children** (`target.parent_id === actor.id`), unless Master Admin administrative override is explicitly defined and audited.

### 3.2 Sibling & Cross-Branch Isolation
- A Sub Admin `A` must **never** view, search, enumerate, or mutate users, wallets, bets, or ledgers under Sub Admin `B`.
- Same isolation applies at every tier (`Master`, `Super Agent`, `Agent`, `Client/Player`).
- API error responses for unauthorized cross-branch access must return `403 Forbidden` (or `404` where existence leakage is a risk) without leaking branch metadata.

---

## 4. Role Permission Matrix (Summary)

| Capability | Master Admin | Sub Admin | Master | Super Agent | Agent | Client/Player |
|---|---|---|---|---|---|---|
| View System-Wide Analytics | Yes | No | No | No | No | No |
| Create Direct Child User | Yes (Sub Admin) | Yes (Master) | Yes (Super Agent) | Yes (Agent) | Yes (Client) | No |
| Lock / Suspend Downward User | Yes | Branch | Branch | Branch | Branch (Client) | No |
| Allocate Coins to Direct Child | Yes | Yes | Yes | Yes | Yes | No |
| Set Child P&L Share % | Yes | Yes (≤ own) | Yes (≤ own) | Yes (≤ own) | No (leaf above Player) | No |
| Set Child Match/Session Comm % | Yes | Yes (≤ own) | Yes (≤ own) | Yes (≤ own) | No (leaf above Player) | No |
| Configure Casino Module | Yes | Direct Child *(≤ own, TBD)* | Direct Child *(≤ own, TBD)* | Direct Child *(≤ own, TBD)* | No (leaf above Player) | No |
| Place Bets / Play Games | No (admin) | No (admin) | No (admin) | No (admin) | No (admin) | Yes |
| View Own + Branch Ledger | Global | Branch | Branch | Branch | Branch | Own Only |
| Record Reversal / Adjustment | Yes (Audited) | Restricted? *(TBD)* | No | No | No | No |
| View Security Audit Logs | Global | Branch-scoped | Branch-scoped | Limited | Limited | Own Logins |

*(See [PERMISSION-MATRIX.md](./PERMISSION-MATRIX.md) for the complete module-level matrix. Whether Sub Admin can record adjustments/reversals or only Master Admin can perform reversals remains pending stakeholder review.)*


---

## Phase 4.1 Update — Hierarchical Account Creation & Google OAuth Hold

- **Primary Access Method**: Manual **Username + Password** (`Argon2id` hashed) is the primary onboarding and login mechanism.
- **Google OAuth Status**: **On Hold / Hidden (`GOOGLE_OAUTH_ENABLED = false`)**. `/login` hides Google Sign-In and `/api/v1/auth/google` remains dormant (`503 GOOGLE_OAUTH_NOT_CONFIGURED` without credentials).
- **Direct-Child Account Creation**: Every upstream parent role creates strictly its immediate next direct child role (`MASTER_ADMIN → SUB_ADMIN → MASTER → SUPER_AGENT → AGENT → CLIENT`), verified server-side from session identity with Argon2id hashing and zero plaintext password storage or disclosure.
