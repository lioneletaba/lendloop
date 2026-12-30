# LendLoop

> **Borrow what you need. Lend what you don't.**

LendLoop is a neighborhood tool-lending board where neighbors list tools they are willing to share, request to borrow for specific date ranges, approve or decline incoming requests, mark loans returned, and receive automated notifications and daily overdue reminders powered by **n8n**.

---

## Stack

- **Frontend:** Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS v4, native browser motion APIs (`<dialog>` + `@starting-style`, Popover API, View Transitions API, `prefers-reduced-motion`) — hosted on **Vercel Hobby** (free tier)
- **Authentication & Roles:** Clerk (`publicMetadata.role` forwarded as a custom JWT claim)
- **Backend & Database:** Convex (real-time queries, serializable ACID mutations, internal actions/scheduler, HTTP actions using Web Crypto `crypto.subtle`) — hosted on **Convex Free**
- **Workflow Automation:** **n8n** — self-hosted via **Docker Compose + Mailpit SMTP** locally, and hosted on **n8n Cloud** (14-day free trial) emitting minimal **logged mock notifications** in the hosted demo

---

## Architecture

Convex is the single system of record. It owns the database (`users`, `tools`, `loans`, `automationEvents`), enforces every authorization rule inside server functions, runs a transactional outbox with bounded retries, and validates every incoming n8n HTTP call. Next.js is a thin UI client. n8n holds no business state — it either receives a minimal signed webhook payload or pulls a minimal signed list of newly claimed overdue loans.

```text
Browser (Next.js App Router)
  ├─ Public "/"           ──► Convex query tools.listPublic({ todayUtc })  [ONLY { name, category }]
  ├─ Auth "/board/*"      ──► Clerk RS256 JWT (aud: "convex", role, email, name)
  │                       ──► Convex queries/mutations (RBAC + ownership enforced in every handler)
  │
  ▼ (atomic outbox in Convex mutation -> scheduled internalAction with 4 retries)
Convex ──► Signed POST (HMAC-SHA256, CONVEX_TO_N8N_HMAC_SECRET) ──► n8n WF 01 (Request Notification) ──► Mailpit SMTP (local) / Logged Mock (hosted)
                                                                ──► n8n WF 02 (Overdue Reminders: Daily 09:00 UTC + signed admin Run Now)
Convex ◄── Signed GET  /api/n8n/overdue-loans    (claim at fetch) ◄─┘
Convex ◄── Signed POST /api/n8n/reminders/record (idempotent)     ◄─┘
Convex ◄── Signed POST /api/n8n/errors           (WF 03 Error Handler, visible in Admin Automation Health)
```

### Data Model (4 Convex Tables)
- **`users`**: `tokenIdentifier`, `clerkId`, `name`, `email` *(server-only)*, `isTrustedLender`, `trustedSetBy`, `trustedSetAt`, `isDemo`. **Roles are intentionally not stored in Convex** — they live in Clerk `publicMetadata.role` and are verified from the signed JWT on every call.
- **`tools`**: `ownerId`, `name`, `category` (7 categories), `condition`, `description`, `isActive`, `removedBy`, `removedAt`, `removedAs` (`"owner" | "admin"`).
- **`loans`**: `toolId`, `lenderId`, `borrowerId`, `startDate`, `endDate` (`YYYY-MM-DD` UTC inclusive), `status` (`pending | approved | declined | cancelled | returned`), `statusReason` (`"tool_removed"`), `decidedAt`, `returnedAt`. Both `overdue` (`approved && todayUtc > endDate`) and `expired` (`pending && todayUtc > endDate`) are **derived**, never stored, preventing stale flags.
- **`automationEvents`**: Unified transactional outbox, idempotency ledger (`by_idempotency_key`), error log, and per-loan automation activity feed (`by_loan`).

### Loan & Availability Rules
- **UTC Calendar Dates (`YYYY-MM-DD`):** All date math uses canonical UTC calendar dates across Convex, the browser date picker, and n8n (`GENERIC_TIMEZONE=UTC`). Queries accept a validated `todayUtc` argument (bounded within ±1 day of server UTC) so subscribed views update cleanly across `00:00 UTC`; mutations always read server UTC.
- **Transactional Overlap & Open-Ended Overdue Blocking:** `loans.request` and `loans.approve` check overlaps against approved loans inside serializable Convex mutations. Non-overdue approved loans block `[startDate, endDate]`; overdue unreturned loans block `[startDate, ∞)` until the lender marks the loan returned.
- **Expiry Guard:** `loans.approve` rejects pending requests whose `endDate < todayUtc` with `REQUEST_EXPIRED`.
- **Soft Delete:** `tools.remove` sets `isActive: false`, records audit fields (`removedBy`, `removedAt`, `removedAs`), and atomically declines all pending requests (`statusReason: "tool_removed"`) while allowing active approved loans to be returned cleanly.

---

## Security & Data-Minimization Decisions

### 1. Server-Enforced RBAC (Clerk `publicMetadata.role` → Convex Guards)
- `src/proxy.ts` (`clerkMiddleware`) redirects unauthenticated visitors away from `/board/*` as a UX convenience only.
- **Every Convex query and mutation enforces auth and ownership server-side** as its first line (`requireUser`, `requireAdmin`, `requireToolOwner`, `requireLoanParty`, or inline owner-or-admin check on `tools.remove`).
- `parseRoleFromIdentity` fails closed: `"admin"` → admin; `"user"`, `undefined`, `null`, or `""` → `"user"`; **any other value throws `FORBIDDEN`**.
- **Admin is not a master key:** Admins can remove any listing, view all loans, mark lenders as Trusted Lender, and view/trigger automation health, but cannot edit another user's listing or approve/decline/cancel/return another user's loan.
- **Audit fields** (`trustedSetBy`, `trustedSetAt`, `removedBy`, `removedAt`, `removedAs`, `statusReason`) are written strictly server-side; validators reject them as client arguments.

### 2. Strict Data Minimization
| Surface / Channel | Included Fields | Explicitly Excluded |
| :--- | :--- | :--- |
| Public page (`tools.listPublic`) | `name`, `category` (2 keys only, available tools only) | `_id`, owner info, emails, condition, description, loans |
| Authenticated UI queries | Tool fields, availability, neighbor display name, Trusted Lender badge, sanitized activity timestamps | **Zero email addresses** (not even masked, not even for admins), `clerkId`, internal secrets |
| Convex → n8n webhook (`loan-events`) | `eventId`, `type`, `loanId`, `toolName`, `startDate`, `endDate`, `recipient.{name,email}`, `actorFirstName` | Roles, Clerk IDs, tool descriptions, unrelated loans |
| n8n → Convex (`GET /api/n8n/overdue-loans`) | `loanId`, `toolName`, `endDate`, `daysOverdue`, `borrowerName`, `borrowerEmail`, `idempotencyKey` | Lender PII, non-overdue loans, already-claimed loans |
| Error Workflow (`POST /api/n8n/errors`) | `executionId?`, `workflowId`, `workflowName`, `lastNode?`, sanitized `message` (emails/tokens stripped) | Secrets, HMAC headers, recipient emails, raw payloads |

### 3. Bidirectional HMAC-SHA256, Idempotency & Failure Visibility
- **Two Separate Per-Direction Secrets:** `CONVEX_TO_N8N_HMAC_SECRET` and `N8N_TO_CONVEX_HMAC_SECRET` (minimum 32 chars; missing/short secrets fail closed with `401`). Stored strictly in Convex env vars and n8n **Crypto Credentials** — never in code or exported workflow JSON (`N8N_BLOCK_ENV_ACCESS_IN_NODE=true`).
- **Canonical Signed String:** `${timestamp}.${METHOD}.${pathname + search}.${rawBody}` signed with HMAC-SHA256 hex (`X-LendLoop-Signature: v1=<64-hex>`, `X-LendLoop-Timestamp: <unix-sec>`). Binding method + path + timestamp + exact raw body bytes prevents payload tampering, replay attacks (±300 s window), and cross-endpoint replay.
- **Constant-Time Verification:** Both Convex (`convex/lib/hmac.ts`) and n8n (`Code: Check signature`) verify signatures over exact raw request bytes (`request.text()` / n8n Webhook `Raw Body: true`) using constant-time comparison and return a generic `401 { error: "unauthorized" }` on failure.
- **Claim-at-Fetch Idempotency:** `GET /api/n8n/overdue-loans` executes `internal.automation.claimOverdue`, atomically inserting a `pending` row keyed by `overdue:<loanId>:<YYYY-MM-DD>` and returning only newly claimed loans (preventing duplicate emails across concurrent or retried runs). `POST /api/n8n/reminders/record` transitions `pending → delivered | failed` idempotently.
- **Visible Failures (No Silent Drops):** Convex outbound deliveries retry up to 4 times (`10s`, `60s`, `300s` backoff) and mark permanent failures or stuck pending rows (>15 min) visibly in Admin Automation Health. n8n HTTP Request and Send Email nodes retry 3× on failure, and unhandled failures trigger `03-error-handler.json` (`Error Trigger`), which posts a signed error summary to `/api/n8n/errors` and sends a sanitized alert email.

---

## Local Setup

### Prerequisites
- Node.js 20+ (`v22` recommended)
- Docker & Docker Compose
- A free [Clerk](https://clerk.com) account and free [Convex](https://convex.dev) account

### 1. Clone & Install
```bash
git clone https://github.com/lioneletaba/lendloop.git
cd lendloop
npm install
cp .env.example .env.local
cp n8n/.env.example n8n/.env
```
Replace `N8N_ENCRYPTION_KEY` in `n8n/.env` with a generated 48-character hex key (`openssl rand -hex 24`).

### 2. Configure Clerk (Required for Roles & Convex Auth)
1. Create a free Clerk application (**Email + Password** sign-in).
2. Under **Configure → User & authentication**, enable **First and last name** and mark both **Required**.
3. Under **Integrations → Convex**, click **Activate Convex integration** and copy the **Frontend API URL** (e.g. `https://<slug>.clerk.accounts.dev`).
4. Under **Configure → Sessions → Customize session token**, **merge** with existing claims — **keep `"aud": "convex"` intact**:
   ```json
   {
     "aud": "convex",
     "role": "{{user.public_metadata.role}}",
     "email": "{{user.primary_email_address}}",
     "name": "{{user.full_name}}"
   }
   ```
5. Paste `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY` into `.env.local`.
6. To grant a user the **admin** role, open **Users → select user → Metadata → Public metadata** and set:
   ```json
   { "role": "admin" }
   ```
   (Users without `publicMetadata.role` default safely to `"user"`.)

### 3. Start Local Convex + Docker (n8n & Mailpit)
```bash
# Terminal 1: Start local Convex deployment (port 3210 RPC, port 3211 HTTP actions)
npx convex dev --local

# Terminal 2: Configure Convex env vars (generate two distinct 64-char hex secrets)
CONVEX_TO_N8N="$(openssl rand -hex 32)"
N8N_TO_CONVEX="$(openssl rand -hex 32)"
npx convex env set CLERK_JWT_ISSUER_DOMAIN "https://<your-clerk-slug>.clerk.accounts.dev"
npx convex env set N8N_LOAN_EVENTS_URL "http://localhost:5678/webhook/lendloop/loan-events"
npx convex env set N8N_OVERDUE_RUN_URL "http://localhost:5678/webhook/lendloop/overdue-run"
npx convex env set CONVEX_TO_N8N_HMAC_SECRET "$CONVEX_TO_N8N"
npx convex env set N8N_TO_CONVEX_HMAC_SECRET "$N8N_TO_CONVEX"
npx convex env set DEMO_MODE "true"

# Read them back anytime when pasting into n8n Credentials:
#   npx convex env get CONVEX_TO_N8N_HMAC_SECRET
#   npx convex env get N8N_TO_CONVEX_HMAC_SECRET

# Start n8n (http://127.0.0.1:5678) and Mailpit (http://127.0.0.1:8025)
docker compose up -d
```

> **Alternative (Convex Cloud + Tunnel):** If you prefer a Convex Cloud dev deployment (`npx convex dev`) instead of `--local`, expose local n8n via `cloudflared tunnel --url http://127.0.0.1:5678`, set `N8N_WEBHOOK_URL` in `n8n/.env` to your tunnel URL, point `N8N_LOAN_EVENTS_URL` / `N8N_OVERDUE_RUN_URL` to your tunnel URL, and set `convexSiteUrl` in n8n's `Set: Config` nodes to `https://<your-dev>.convex.site`.

### 4. Import n8n Workflows & Create Credentials
See [`n8n/README.md`](n8n/README.md) for the 4-step import guide:
1. Open `http://127.0.0.1:5678` and create your local owner account.
2. Create 3 credentials:
   - **Crypto:** `LendLoop · Convex to n8n` (Hmac Secret = `CONVEX_TO_N8N_HMAC_SECRET`)
   - **Crypto:** `LendLoop · n8n to Convex` (Hmac Secret = `N8N_TO_CONVEX_HMAC_SECRET`)
   - **SMTP:** `LendLoop · Mailpit SMTP` (Host `mailpit`, Port `1025`, SSL/TLS off)
3. Import all 3 JSON files from `n8n/workflows/`:
   - `01-request-notification.json`
   - `02-overdue-reminders.json` (confirm `Set: Config` → `convexSiteUrl = http://host.docker.internal:3211`)
   - `03-error-handler.json` (confirm `Set: Config` → `convexSiteUrl = http://host.docker.internal:3211`)
4. In Workflow Settings for **01** and **02**, set **Error Workflow** to `03-error-handler`, then **Activate** all three workflows.

### 5. Run the App & Tests
```bash
npm run dev              # http://localhost:3000
npm run typecheck        # TypeScript strict check
npm run lint             # ESLint (Next.js core-web-vitals + TypeScript)
npm test                 # Vitest + convex-test (RBAC, email privacy, statechart, HMAC, idempotency)
npm run audit:workflows  # Verifies zero secrets/prod URLs/real emails in n8n/workflows/*.json
```

---

## Environment Variables

| Variable | Secret? | Where Set (Local) | Where Set (Hosted) | Purpose |
| :--- | :---: | :--- | :--- | :--- |
| `NEXT_PUBLIC_CONVEX_URL` | No | `.env.local` | Vercel (Production) | Convex RPC endpoint |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | No | `.env.local` | Vercel (Production) | Clerk frontend publishable key |
| `CLERK_SECRET_KEY` | Yes | `.env.local` | Vercel (Production Secret) | Clerk Next.js proxy/server verification |
| `NEXT_PUBLIC_DEMO_MODE` | No | `.env.local` (`false`) | Vercel (`true`) | Shows demo banner & hides Clerk profile editor |
| `CLERK_JWT_ISSUER_DOMAIN` | No | `convex env set` | `convex env set --prod` | Trusted Clerk OIDC issuer for JWT verification |
| `N8N_LOAN_EVENTS_URL` | No | `convex env set` | `convex env set --prod` | Workflow 01 production webhook URL (`*.app.n8n.cloud/webhook/lendloop/loan-events`) |
| `N8N_OVERDUE_RUN_URL` | No | `convex env set` | `convex env set --prod` | Workflow 02 signed run-now webhook URL (`*.app.n8n.cloud/webhook/lendloop/overdue-run`) |
| `CONVEX_TO_N8N_HMAC_SECRET` | Yes | `convex env set` + n8n Credential | `convex env set --prod` + n8n Cloud Credential | Signs Convex → n8n webhooks |
| `N8N_TO_CONVEX_HMAC_SECRET` | Yes | `convex env set` + n8n Credential | `convex env set --prod` + n8n Cloud Credential | Signs n8n → Convex HTTP calls |
| `DEMO_MODE` | No | `convex env set` | `convex env set --prod` | Gates `internal.demo.reset` |
| `N8N_ENCRYPTION_KEY` | Yes | `n8n/.env` | Managed by n8n Cloud | Encrypts local self-hosted n8n credentials at rest |
| `N8N_WEBHOOK_URL` | No | `n8n/.env` (`http://localhost:5678/`) | Managed by n8n Cloud | Public webhook base URL advertised by self-hosted n8n |

> **Security Guardrail:** `CONVEX_DEPLOY_KEY` is **never** stored as a Vercel runtime environment variable. Production Convex functions are deployed via CLI (`npx convex deploy`) or a dedicated CI job.

---

## What I Would Change for Production

1. **Authentication & Role Revocation:** Upgrade Clerk from a Development instance to a **Clerk Production instance** on a custom domain (`auth.lendloop.app`), disable Test Mode, enforce MFA for admins, and subscribe to Clerk `user.updated` webhooks (verified via Svix) to record role changes in an append-only audit trail and invalidate stale sessions immediately rather than waiting up to ~60 s for JWT refresh.
2. **Infrastructure & n8n Reliability (AWS / Managed):** Move off the 14-day n8n Cloud trial onto either a paid **n8n Cloud Pro** plan or self-hosted n8n in queue mode on **AWS ECS/Fargate** backed by **RDS PostgreSQL** + **ElastiCache Redis**, with **AWS Secrets Manager** for rotated HMAC keys and **ALB + WAF** (or Cloudflare WAF) enforcing payload size limits, rate limiting, and nonce-based replay protection inside the 300 s window on `/api/n8n/*` and `/webhook/*`.
3. **Email Delivery & Privacy:** Replace local Mailpit / hosted logged mock notifications with **AWS SES** or **Resend** on a verified domain with SPF/DKIM/DMARC, bounce/complaint webhooks, and per-user notification preferences so each neighbor receives private email directly.
4. **Replay & Idempotency Hardening:** Add a short-TTL nonce store (or Redis `SET NX EX 600`) to block same-window replays of `GET /api/n8n/overdue-loans`, and upgrade reminder claiming to include a lease expiry + run token so a crashed n8n worker can safely auto-recover after lease timeout.
5. **Auditability & Observability:** Add an immutable append-only `auditLog` table (actor, role, action, target, before/after diff, timestamp) for all admin and loan actions, and ship structured JSON logs + traces + dead-letter alerts to **Datadog** and **Sentry** with alerts on failed/stuck `automationEvents` and `workflow.error` spikes.
6. **Domain Scale:** Add per-neighborhood IANA time zones (instead of a single UTC cutoff), cursor-based pagination and full-text search on tools, and moderated photo uploads via Convex file storage with EXIF stripping.

---

## How I worked

I researched LendLoop and built a detailed plan with the help of an LLM. That plan went through an adversarial review before I settled on the final version for implementation. I made the design decisions, and an LLM helped write the code, which went through several rounds of review. Automated tests cover access control, privacy, signed requests, and duplicate prevention.
