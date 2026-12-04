# Authentication & Security Architecture — OD Fun

> [!NOTE]
> Per the Phase 1 audit, **no authentication system currently exists in the repository**. This document specifies the finalized security architecture for Phase 3+ implementation.

---

## 1. Authentication Methods

1. **Email / Username + Password Login:**
   - Passwords hashed with **Argon2id** (memory-hard, salted; never plaintext/MD5/SHA).
   - Minimum password strength policy (length ≥ 10, breached-password check).
2. **Google Sign-In (OAuth 2.0 / OIDC):**
   - Verified `id_token` / authorization code flow with `state` & PKCE protection.
   - Links to an existing `users` record (`oauth_accounts`) or follows approved onboarding policy (**see Q10 in `BUSINESS-LOGIC.md`**: whether Players can self-register or must be pre-created by an Agent/Parent).
   - Admin/operator roles (`Master Admin` through `Agent`) require explicit account binding before Google login succeeds—never auto-grant elevated roles.
3. **Two-Step Verification (MFA / 2FA):**
   - **TOTP (RFC 6238)** authenticator app support + hashed one-time backup codes.
   - Mandatory policy recommended for privileged roles (`Master Admin`, `Master`, `Super Agent`, `Agent`), optional/configurable for `Client/Player`.

---

## 2. Session, Device & Recovery Management

- **Session Tokens:** Cryptographically random opaque session tokens (or short-lived JWT + revocable refresh session row in `auth_sessions`), stored in `HttpOnly`, `Secure`, `SameSite=Lax` cookies—**never** in `localStorage`.
- **Login History & Active Devices:** Every login attempt (`success=true/false`, IP, User-Agent, auth method) writes to `login_history`. Users can view active sessions and revoke individual devices (`Sign out this device` / `Sign out all other devices`).
- **Password Reset & Account Recovery:**
  - Time-limited (`15 min`), single-use cryptographically random reset token stored **hashed** in DB.
  - Successful reset immediately revokes all active `auth_sessions` and logs an `audit_logs` event.

---

## 3. Brute-Force, Rate Limiting & API Defense

- **Progressive Rate Limiting (Redis-backed):**
  - Login attempts limited per IP + per identifier (e.g., 5 failed attempts → temporary cooldown / exponential backoff + account lockout alert).
  - MFA verification attempts strictly capped (e.g., 5 failures → invalidate pending MFA challenge).
  - Password reset and Coin allocation endpoints rate-limited per actor & IP.
- **Server-Side RBAC & Hierarchy Guard:**
  - Every protected route runs `requireAuth()` → `requireMfaIfEnforced()` → `requireRole(...)` → `requireHierarchyScope(actor, target)`.
- **Sensitive Action Confirmation & Re-Authentication:**
  - High-risk actions (Coin allocation, P&L/Commission entitlement changes, User suspension/lock, Market settlement, Ledger reversal, Password/2FA changes) require an explicit UI confirmation dialog summarizing impact and, for security-settings/reversal mutations, fresh password/MFA step-up verification when configured.
- **Transport & App Hardening:**
  - Strict HTTPS/TLS, HSTS, CSP headers, CSRF token/Origin validation on cookie-authenticated mutations, parameterized ORM queries (SQLi prevention), strict Zod input validation.
- **Secrets Management:**
  - Zero secrets committed to Git (`.env*` ignored in `.gitignore`); zero secrets exposed in frontend bundles or `NEXT_PUBLIC_*` env vars; Google OAuth secrets, TOTP encryption keys, and DB credentials stored in server-only environment/secret manager with rotation support.


---

## Phase 4.1 Authentication Update — Google OAuth On Hold & First-Login Password Change

- **Google OAuth Deferred / On Hold**: Google Sign-In is disabled in the UI (`GOOGLE_OAUTH_ENABLED = false` on `/login`) and `/api/v1/auth/google` returns `503 GOOGLE_OAUTH_NOT_CONFIGURED` while server OAuth helper code stays dormant and unconfigured. Missing Google credentials never block login or user creation.
- **Username + Password Primary Auth**: All accounts authenticate using Username (or registered Email) + Password verified via **Argon2id**.
- **Optional First-Login Password Change (`must_change_password`)**: `user_credentials.must_change_password` supports marking newly provisioned accounts to redirect after sign-in to `/settings/security?forcePasswordChange=1`, clearing the flag upon `POST /api/v1/auth/password/change` (which verifies the current password, updates the Argon2id hash, revokes other sessions, and logs `PASSWORD_CHANGED`).
- **Authorized Admin Password Reset Initiation**: Ancestors (`requireManageTargetGuard`) can trigger `POST /api/v1/users/[userId]/password-reset` to mint a 15-minute single-use `PasswordResetToken` (stored SHA-256 hashed in PostgreSQL), without ever creating or displaying plaintext passwords.

---

## Phase 4.3–10 Security & Hierarchy Updates
- **Active 5-Tier Hierarchy:** `MASTER_ADMIN → MASTER → SUPER_AGENT → AGENT → PLAYER` (`SUB_ADMIN` permanently removed).
- **CSRF Origin / Referer Protection (`src/middleware.ts`):** All mutating `/api/**` requests (`POST`, `PUT`, `PATCH`, `DELETE`) validate `Origin` / `Referer` against the request origin and `APP_URL`, returning `403 CSRF_ORIGIN_MISMATCH` on cross-site mismatch.
- **Security Headers (`next.config.ts`):** Enforces `Strict-Transport-Security`, `Content-Security-Policy`, `Permissions-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Cache-Control: no-store` on `/api/**`, and `X-Robots-Tag: noindex, nofollow, noarchive` on all authenticated portal routes.
- **Cron Bearer Authentication (`src/server/auth/cron.ts`):** `POST /api/v1/cron/reconcile` accepts constant-time (`timingSafeEqual`) `Authorization: Bearer <CRON_SECRET>` or an authenticated `MASTER_ADMIN` session.
- **Rate Limiting (`src/server/auth/rate-limit.ts`):** Redis-backed sliding window (`odfun:rl:*`) with in-memory fallback when Redis is unreachable in isolated tests.
