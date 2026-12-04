# System Architecture — OD Fun (Proposed)

> [!NOTE]
> The current repository contains no existing framework or database. This architecture is finalized in Phase 2 (see [ARCHITECTURE-DECISIONS.md](./ARCHITECTURE-DECISIONS.md)) for review prior to Phase 3 scaffolding.

---

## 1. Recommended Technology Stack

| Layer | Recommended Choice | Justification |
|---|---|---|
| **Web Frontend** | **Next.js (App Router, TypeScript)** + **Tailwind CSS** + **shadcn/ui** | Mobile-first responsive components, SSR for public/SEO pages, strict route protection, single TS codebase |
| **Client State & Fetching** | **TanStack Query** + **Zod** | Clean loading/error/empty states, optimistic cache invalidation, shared schema validation |
| **Backend Domain & API** | **TypeScript Domain Services** (Next.js Route Handlers or dedicated **Fastify/NestJS** API service) | Strong typing shared with frontend, deterministic decimal math (`decimal.js`), clean middleware pipeline |
| **Primary Database** | **PostgreSQL 16+** with **Prisma** or **Drizzle ORM** + raw SQL migrations for triggers/locks | ACID transactions, `NUMERIC(18,4)`, `SELECT ... FOR UPDATE`, `CHECK` constraints, append-only triggers |
| **Cache / Rate Limit** | **Redis** (or PostgreSQL-backed fallback in dev) | Auth brute-force throttling, session revocation blacklist, distributed settlement lock |
| **Authentication** | **Hardened Cookie Sessions (HTTP-only, Secure, SameSite)** + **Argon2id** + **Google OAuth 2.0** + **TOTP MFA** | Full control over login history, device revocation, role-based session policies |
| **i18n (Hindi-English)** | **next-intl** (or typed dictionary provider) | Clean Hindi-English mixed UI (`hi-en`) and full English toggle |
| **Local Dev Infra** | **Docker Compose** (PostgreSQL + Redis) | Matches host Docker (`29.9.3`) & Node (`v26.13.1`) environment |

---

## 2. High-Level System Diagram

```mermaid
flowchart TB
    User["Mobile / Tablet / Desktop Browser"] --> Edge["HTTPS / Reverse Proxy + Rate Limiter"]
    Edge --> Web["Next.js Web App (Mobile-First UI)"]
    Web --> AuthGW["Auth & Session Guard (RBAC + MFA + Device Check)"]
    AuthGW --> API["Backend REST / Domain API Layer"]

    subgraph Domain["Core Domain Services (ACID + Idempotent)"]
        HierarchySvc["Hierarchy & Entitlement Service"]
        CoinSvc["Coins & Wallet Service"]
        BetSvc["Games & Bet Settlement Service"]
        PLCommSvc["P&L Share & Commission Engine"]
        LedgerSvc["Append-Only Ledger Service"]
        ReportSvc["Reports & Reconciliation Service"]
        AuditSvc["Audit Log Service"]
    end

    API --> HierarchySvc
    API --> CoinSvc
    API --> BetSvc
    API --> ReportSvc

    BetSvc --> PLCommSvc
    CoinSvc --> LedgerSvc
    PLCommSvc --> LedgerSvc
    HierarchySvc --> AuditSvc
    CoinSvc --> AuditSvc
    BetSvc --> AuditSvc

    Domain --> PG[("PostgreSQL 16+ (Primary ACID Store)")]
    AuthGW --> Redis[("Redis (Rate Limits & Session Revocation)")]
```

---

## 3. Modular Layering Rules

1. **Controllers / Route Handlers (Thin):** Parse & validate input via Zod, extract verified `actor` from server session, enforce `Idempotency-Key` header on financial mutations, delegate to Domain Services.
2. **Authorization Guard:** Every service call validates `(actor, action, targetUserId)` against `user_hierarchy_paths` before reading or writing domain rows.
3. **Domain Services (Pure Business Logic + DB Transactions):**
   - `PLShareCalculator`: Pure deterministic function taking `(netPlayerPL, hierarchyEntitlements[])` -> exact differential shares summing to `100%`.
   - **Edge Middleware (`src/middleware.ts`):** CSRF `Origin` / `Referer` validation on mutating `/api/**` routes.
- **Auth & RBAC Layer (`src/server/auth/`, `src/server/rbac/`):** Argon2id password hashing, TOTP MFA, session revocation, `CRON_SECRET` bearer verification (`cron.ts`), `UserHierarchyPath` closure-table scoping, and `requireAuthGuard`.
- **Financial & Reporting Domain Services (`src/server/finance/`):**
  - `ledger.service.ts` — Double-entry posting (`POSTED`/`REVERSED`) & `REVERSAL` engine.
  - `wallet.service.ts`, `coin-supply.service.ts`, `coin-allocation.service.ts` — `COINS` & `WALLET` operations.
  - `cash-transaction.service.ts` — Pairwise `CASH` ledger (`ParentChildBalance.cashNet`).
  - `pl-share.service.ts` & `bet-pl-settlement.service.ts` — Cumulative P&L pool caps, `BetPlSnapshot` (`OPTION A`), and differential P&L settlement.
  - `commission-policy.service.ts` & `commission.service.ts` — Match, Session & Casino Commission (`BetCommissionSnapshot`, `CommissionSettlement`, `CasinoGameCategoryConfig`).
  - `reports.service.ts` — Parent-Child 6-bucket statements, Reversals, Period Summary, Complete Activity, and 5,000-row batched UTF-8 BOM CSV export.
  - `reconciliation.service.ts` — Global conservation & pairwise parity verification (`POST /api/v1/cron/reconcile`).
4. **Ledger Service (Single Write Gateway):** No feature service directly mutates `accounts` balances without recording paired immutable `ledger_entries` inside the same DB transaction.
5. **Background Jobs:** Daily reconciliation verifier, expired session cleanup, asynchronous export generation (CSV/PDF reports).

---

## 4. Security & Reliability Boundaries

- **Zero Client Trust:** Balances, share percentages, commission percentages, and user roles are never accepted as authoritative from client payloads without server-side entitlement cap verification.
- **No Floating-Point Money:** All currency/coin math runs in `Decimal` (`decimal.js`) + PostgreSQL `NUMERIC(18,4)`.
- **Deadlock Prevention:** Multi-account transactions always lock `accounts` rows sorted by `user_id ASC`.
- **Fail-Closed Auth:** Missing/invalid session or failed hierarchy check rejects with `401` / `403` and logs security events.
