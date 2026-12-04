# Audit Log & Compliance Specification — OD Fun

## 1. Purpose

Every security-sensitive and financial-configuration action in OD Fun must produce an **immutable, tamper-evident audit record** (`audit_logs`) so Master Admin and compliance reviewers can trace *who did what, to whom, when, from where, and what changed*.

---

## 2. Mandatory Audited Events

| Category | Audited Actions |
|---|---|
| **Authentication** | Login success/failure, Google OAuth link/unlink, MFA enabled/disabled/failed, password change/reset, session revocation |
| **User & Hierarchy** | User created, profile updated, status changed (`ACTIVE`, `SUSPENDED`, `LOCKED`, `BET_LOCKED`) |
| **Entitlements** | P&L share % updated, Match Commission % updated, Session Commission % updated, Casino Commission config updated |
| **Financial Actions** | Coin allocation, Coin reclaim, Cash transaction, Manual reversal/adjustment, Market settlement trigger |
| **System / Security** | Role/permission configuration change, reconciliation failure alert, data export generated |

---

## 3. Audit Record Schema & Guarantees

Each record stores:
- `id` (`UUID`), `created_at` (`TIMESTAMPTZ`)
- `actor_user_id`, `actor_role`, `impersonated_by` (if ever applicable, default `NULL`)
- `action` (standardized enum/string, e.g., `ENTITLEMENT_UPDATED`, `COIN_ALLOCATED`, `USER_LOCKED`)
- `target_type` (`USER`, `ACCOUNT`, `MARKET`, `LEDGER_ENTRY`, `SESSION`), `target_id`
- `before_state` (`JSONB` — sanitized, secrets/passwords redacted)
- `after_state` (`JSONB` — sanitized)
- `ip_address`, `user_agent`, `request_id`

### Immutability & Privacy Rules
- Database trigger forbids `UPDATE` and `DELETE` on `audit_logs`.
- Passwords, password hashes, TOTP secrets, OAuth tokens, and session tokens must **never** be written into `before_state` or `after_state`.
- **Visibility Scoping:** `Master Admin` can query all audit logs; `Master` / `Super Agent` / `Agent` can view only branch-scoped operational audit events for their authorized descendants (and never another branch's logs).


---

## Phase 4.1 Audited Events

- `COIN_SUPPLY_CREDITED`: Target `FINANCIAL_TRANSACTION`, stores `beforeState.availableCoins`, `afterState.{transactionId, transactionRef, amount, reason, availableCoins}` (zero secrets).
- `ADMIN_PASSWORD_RESET_INITIATED`: Target `USER`, stores `targetUsername`, `targetRole`, `expiresAt` (never stores reset token or passwords).
- `PASSWORD_CHANGED`: Target `USER`, recorded on self-service password change / first-login forced update (never stores plaintext password or hash).
- `USER_CREATED`: Includes `mustChangePassword` boolean alongside `username`, `role`, `parentId`, `status` (zero credential data).


---

## Phase 4.2 Audited Events

- `CASH_TRANSACTION_RECORDED`: Target `CASH_TRANSACTION`, logs `cashTransactionId`, `financialTransactionId`, `transactionRef`, `direction`, `payerUserId`, `payerUsername`, `receiverUserId`, `receiverUsername`, `amount`, `paymentMethod`, `externalRef`, `status = 'RECORDED'`, and `recordedByPerspective` (zero credentials/secrets).
- `LEDGER_TRANSACTION_REVERSED`: Also audits compensating `CASH_SETTLEMENT` reversals updating `cash_transactions.status = 'REVERSED'` and inverse `parent_child_balances.cash_net`.


---

## Phase 4.3 Audited Events

- `LEGACY_SUB_ADMIN_ARCHIVED_AND_REPARENTED`: System migration batch record capturing total archived `SUB_ADMIN` accounts (`25`), reparented `MASTER` count (`45`), and total frozen Coins preserved (`128,950.0000`).
- `PL_SHARE_CONFIG_UPDATED`: Target `USER_ENTITLEMENT`, logs `beforeState.plSharePct`, `afterState.{plSharePct, actorCapPct, reason}`, actor ID/role, and timestamp whenever an authorized parent configures a direct child's P&L share %.
