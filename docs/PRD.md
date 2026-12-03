# Product Requirements Document (PRD) — OD Fun

**Version:** 1.0 (Phase 1 Draft)  
**Product Name:** OD Fun  
**Target Interface:** Mobile-First Web Application (Hindi-English Mixed / Bilingual UI)

---

## 1. Product Vision & Objectives

**OD Fun** is a centralized, role-based, multi-level management platform uniting user hierarchy management, INR-equivalent Coin distribution, configurable Profit & Loss (P&L) share distribution, Match & Session commissions, Wallet & Ledger accounting, Games/Bets tracking, and auditable Reports.

### Primary Goals
1. **Centralized & Auditable Data Architecture:** Single source of truth with atomic financial processing and immutable ledger entries.
2. **Strict Hierarchy Isolation:** Every user only sees and manages authorized users within their own downward branch (except Master Admin with system-wide administrative visibility).
3. **Deterministic Financial Accuracy:** Zero silent overwrites, idempotent settlements, clear separation between Coins, Wallet balance, P&L share, Match Commission, Session Commission, and Cash settlements.
4. **Mobile-First Usability:** Designed primarily for fast, clear operation on smartphones in a clean Hindi-English mixed interface, scaling smoothly to tablets and desktops.

---

## 2. User Personas & Hierarchy

1. **Master Admin:** Platform owner/root operator. System-wide visibility, configures Sub Admins, top-level Coins, P&L share entitlements, Commission entitlements, global audit & reconciliation.
2. **Sub Admin:** Regional/top-tier partner created by Master Admin. Manages Masters, allocates Coins, distributes permitted P&L share and Commission entitlements.
3. **Master:** Mid-tier operator under Sub Admin. Manages Super Agents, tracks branch Coins, P&L, and commissions.
4. **Super Agent:** Manages Agents under their branch, monitors Agent performance, receivables/payables, and commissions.
5. **Agent:** Directly onboards and manages Clients/Players, allocates/collects Coins, views Player bets, commissions, and cash settlements.
6. **Client / Player:** End user who holds a Player Wallet, places Match/Session/Casino bets, views wallet balance, bet history, and personal ledger/statement.

*(Details in [USER-ROLES.md](./USER-ROLES.md).)*

---

## 3. Core Modules & Functional Requirements

| Module | Summary | Primary Roles |
|---|---|---|
| **Authentication & Security** | Email/password, Google Sign-In, 2FA/MFA, password recovery, active sessions/devices, login history | All Roles |
| **User & Hierarchy Management** | Create/edit/suspend child users, view downward tree, enforce parent entitlements | Master Admin → Agent |
| **Coins & Wallet** | 1 Coin = 1 INR allocation from parent available balance, unique transaction refs, wallet vs. obligations | All Roles |
| **P&L Share Engine** | Configurable cumulative entitlements, automatic differential retention calculation | Master Admin → Agent |
| **Commission Engine** | Match Commission (loss only), Session Commission (all eligible bets), Casino Commission (extensible module) | Master Admin → Agent |
| **Ledger & Cash Management** | Immutable debit/credit entries, cash transactions, receivable/payable balances, reversals/adjustments | All Roles |
| **Games & Bets** | Match & Session bet lifecycle, settlement triggers, Casino integration placeholder | Client/Player + Upline Visibility |
| **Reports & Statements** | Parent-child ledger views, commission statements, P&L summaries, reconciliation & audit exports | Master Admin → Agent (+ Player statements) |
| **Audit & Compliance** | Tamper-evident logs of logins, user edits, entitlement changes, coin transfers, settlements | Master Admin (+ scoped branch audit) |

---

## 4. Non-Functional Requirements

- **Security:** Backend/API-level RBAC and ancestor-descendant checks on every endpoint; Argon2id password hashing; CSRF/XSS/SQLi protection; rate limiting on auth & sensitive mutations; no secret leakage.
- **Data Integrity:** ACID database transactions, fixed-point decimal precision (`NUMERIC(18,2)` / `NUMERIC(18,4)`), idempotency keys on all financial writes, zero silent deletes/updates on ledger records.
- **Performance & Responsiveness:** Mobile-first layout (`360px` minimum width tested), fast initial load, paginated/indexed ledger queries, optimistic locking or row locks for balance updates.
- **Localization:** Clean Hindi-English mixed UI (Hinglish/Devanagari-friendly labels with consistent terminology across navigation, tables, cards, and alerts).
- **Observability:** Structured logs, request correlation IDs, health checks, and reconciliation discrepancy alerts.

---

## 5. Scope Boundaries (Phase 1 vs. Later Phases)

- **In Scope (Phase 1):** Repository audit, requirements consolidation, financial/database/system architecture, API & UI/UX blueprint, unresolved business-rule identification, execution roadmap.
- **Out of Scope (Phase 1):** Application coding, database provisioning, third-party odds/casino provider integration, production deployment.
- **Deferred Specification:** Detailed **Casino Commission** rules (designed now as an isolated, configurable module for future specification).
