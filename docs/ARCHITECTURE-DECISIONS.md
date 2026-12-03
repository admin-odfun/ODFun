# Architecture Decision Records (ADRs) — OD Fun

This document captures finalized technical architecture decisions for **OD Fun** following the Phase 1 audit and Phase 2 review. No existing framework or database was present in the repository; all choices below are proposed for implementation in Phase 3+.

---

## ADR-001: Full-Stack TypeScript Monorepo with Next.js (App Router)
- **Status:** Proposed (Phase 2 Finalized)
- **Context:** OD Fun requires a mobile-first Hindi-English web UI, strict server-side authorization, public landing SEO (`/`), private portal `noindex` isolation, and unified validation between UI forms and financial APIs.
- **Decision:** Use **Next.js (App Router, TypeScript)** + **Tailwind CSS** + **shadcn/ui** + **Zod** + **TanStack Query**, with thin Route Handlers delegating to pure TypeScript Domain Services.
- **Consequences:**
  - Single codebase and shared Zod validation schemas across client and server.
  - Built-in SSR/SSG for `/` and clean middleware/server guards for private dashboards.
  - Clear separation between HTTP Route Handlers and pure Domain Services allows future extraction to a standalone Fastify/NestJS service if traffic requires.

---

## ADR-002: PostgreSQL 16+ as Primary ACID Transactional Store
- **Status:** Proposed (Phase 2 Finalized)
- **Context:** Multi-level Coin allocations, differential P&L share splits, per-bet Match/Session commissions, and parent-child receivables/payables require multi-row atomic guarantees and strict prevention of double-spend/silent overwrites.
- **Decision:** Use **PostgreSQL 16+** (with Prisma or Drizzle ORM + raw SQL migrations for triggers and constraints).
- **Consequences:**
  - Fixed-point `NUMERIC(18, 4)` arithmetic (`decimal.js` in Node + `NUMERIC` in SQL) eliminates floating-point rounding drift.
  - Row-level pessimistic locking (`SELECT ... FOR UPDATE` ordered by `user_id ASC`) prevents concurrent balance races and deadlocks.
  - Database `BEFORE UPDATE` / `BEFORE DELETE` triggers enforce append-only immutability on `ledger_entries` and `audit_logs`.
  - NoSQL/document databases are rejected as the primary financial store due to weaker multi-entity relational constraints and aggregation guarantees.

---

## ADR-003: Single Source of Truth for Financial Balances & Pairwise Settlements
- **Status:** Proposed (Phase 2 Finalized — Resolves Phase 1 Audit Gap)
- **Context:** Phase 1 `DATABASE.md` modeled a single `receivable_balance` / `payable_balance` per `user_id`, whereas `FINANCIAL-ARCHITECTURE.md` required parent-child pairwise positions (`Lena` / `Dena`) across Coins, P&L, Commissions, and Cash.
- **Decision:**
  1. `accounts` (`1:1` per user) holds **real-time lockable balances** (`available_coins`, `allocated_coins_total`, `wallet_balance`, `exposure_locked`) for fast `FOR UPDATE` balance guards.
  2. `ledger_entries` is the **sole immutable source of financial truth** across all buckets (`COINS`, `WALLET`, `EXPOSURE`, `PL_SHARE`, `MATCH_COMM`, `SESSION_COMM`, `CASINO_COMM`, `CASH`).
  3. `parent_child_balances` (`(parent_user_id, child_user_id)` PK) acts as a **transactionally maintained pairwise ledger projection** (updated atomically inside the same DB transaction as `ledger_entries` and verifiable via reconciliation) so parent-child `Lena` / `Dena` statements load in $O(1)$ without drifting from `ledger_entries`.
- **Consequences:** Eliminates duplicated/contradictory balance truth while keeping dashboard and settlement queries fast.

---

## ADR-004: Closure Table (`user_hierarchy_paths`) for Branch Isolation
- **Status:** Proposed (Phase 2 Finalized)
- **Context:** Every query and mutation must strictly isolate unrelated branches across 6 levels (`Master Admin → Sub Admin → Master → Super Agent → Agent → Client`).
- **Decision:** Maintain both `users.parent_id` (direct parent FK) and `user_hierarchy_paths (ancestor_id, descendant_id, depth)`.
- **Consequences:**
  - Ancestor/descendant checks execute via indexed primary-key lookup (`WHERE ancestor_id = :actorId AND descendant_id = :targetId`).
  - Subtree aggregations join directly without expensive recursive CTEs on every request.

---

## ADR-005: Hardened Server Sessions + Argon2id + Google OAuth + TOTP MFA
- **Status:** Proposed (Phase 2 Finalized)
- **Context:** Platform requires Email/Password (where supported), Google Sign-In, 2-Step Verification, device/session revocation, login history, and zero secret exposure in frontend code.
- **Decision:** Use opaque/revocable server-backed sessions (`auth_sessions` in PostgreSQL + Redis revocation/rate-limit store) stored exclusively in `HttpOnly`, `Secure`, `SameSite=Lax` cookies, with **Argon2id** password hashing, **Google OAuth 2.0 (PKCE + state)**, and **RFC 6238 TOTP MFA**.
- **Consequences:** Immediate per-device session revocation, full login auditability, and immunity to `localStorage` token theft.

---

## ADR-006: Strategy Pattern for Commission Engines (Match, Session, Casino)
- **Status:** Proposed (Phase 2 Finalized)
- **Context:** Match Commission (loss-only), Session Commission (all eligible bets on bet amount), and future Casino Commission have distinct rules and must remain strictly separate.
- **Decision:** Implement independent `MatchCommissionStrategy`, `SessionCommissionStrategy`, and stubbed `CasinoCommissionStrategy` behind a unified `CommissionEngine` interface, writing separate `commission_type` rows and distinct `ledger_entries.bucket` categories.
- **Consequences:** Future Casino Commission specification plugs in cleanly without modifying Match or Session settlement code.

---

## ADR-007: Local Package Manager & Windows Dev Environment
- **Status:** Accepted (Phase 1 Environment Finding)
- **Context:** Host has `Node v26.13.1`, `npm 11.20.0`, `Docker 29.9.3`, and `git 2.56.1`; `pnpm` binary is missing and PowerShell blocks `.ps1` shims.
- **Decision:** Standardize Phase 3+ project scripts on `npm` (`package-lock.json`) and Docker Compose (`postgres:16`, `redis:7`).
