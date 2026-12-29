# LendLoop n8n Workflows

This directory contains the three secret-free exported n8n workflows for LendLoop:

1. **`workflows/01-request-notification.json`** — Triggered by Convex (`POST /webhook/lendloop/loan-events`) whenever a borrow request is created, approved, declined, cancelled, or returned. Verifies `X-LendLoop-Timestamp` (±300 s) and `X-LendLoop-Signature` (`v1=<hex HMAC-SHA256>`) over exact raw bytes using a Crypto Credential, responds `401` on failure or `200` on valid signature, and sends a minimal email notification via Mailpit SMTP.
2. **`workflows/02-overdue-reminders.json`** — Triggered daily at `09:00 UTC` via Schedule Trigger **and** optionally on demand via signed `POST /webhook/lendloop/overdue-run` (Admin "Run overdue check now"). Signs `GET /api/n8n/overdue-loans` (claim-at-fetch), iterates over each newly claimed overdue loan, sends a reminder email, and writes back an idempotent signed `POST /api/n8n/reminders/record`.
3. **`workflows/03-error-handler.json`** — Triggered automatically by n8n's `Error Trigger` whenever Workflow 01 or 02 fails after node retries. Sanitizes the error payload, signs `POST /api/n8n/errors` so the failure appears visibly in LendLoop's Admin Automation Health view, and sends a sanitized alert email.

## 4-Step Import Guide (Local or Hosted)

1. **Create 3 Credentials in n8n:**
   - **Crypto** → Name: `LendLoop · Convex to n8n` → Hmac Secret = `CONVEX_TO_N8N_HMAC_SECRET`
   - **Crypto** → Name: `LendLoop · n8n to Convex` → Hmac Secret = `N8N_TO_CONVEX_HMAC_SECRET`
   - **Delivery channel:**
     - **Local Docker (default in exported JSONs):** **SMTP** → Name: `LendLoop · Mailpit SMTP` → Host: `mailpit`, Port: `1025`, SSL/TLS: off, User/Password: empty
     - **Hosted (n8n Cloud):** **Discord Webhook** (`discordWebhookApi`) → Name: `LendLoop · Discord Webhook` (swap the `Send Email` nodes for Discord Webhook nodes; emails are omitted from Discord channel posts for data minimization)
2. **Import the 3 JSON files** from `n8n/workflows/` and bind the credentials in each Crypto and delivery node.
3. **Configure `Set: Config` in BOTH Workflow 02 and Workflow 03:**
   - Local Docker + Convex local deployment: `convexSiteUrl = http://host.docker.internal:3211`, `alertEmail = alerts@lendloop.example`
   - Hosted (n8n Cloud + Convex Prod): `convexSiteUrl = https://<your-prod-deployment>.convex.site`, `alertEmail = alerts@lendloop.example`
4. **Link Error Workflow & Activate:**
   - In Workflow Settings for `01-request-notification` and `02-overdue-reminders`, select `03-error-handler` under **Error Workflow**.
   - Activate all three workflows.

## Secret Hygiene & Negative Verification Audit

Before committing any exported workflow JSON, run:
```bash
npm run audit:workflows
```
This fails if any file contains plaintext secrets, provider tokens, non-local URLs, or non-placeholder email addresses.

Because n8n Crypto credential fields are optional in the UI, verify after binding credentials that neither webhook accepts an empty-key signature (both must return `HTTP 401`):
```bash
HMAC_SECRET="" ALLOW_EMPTY_HMAC_PROBE=1 npx tsx scripts/signed-curl.ts POST http://127.0.0.1:5678/webhook/lendloop/loan-events '{"eventId":"probe-1"}'
HMAC_SECRET="" ALLOW_EMPTY_HMAC_PROBE=1 npx tsx scripts/signed-curl.ts POST http://127.0.0.1:5678/webhook/lendloop/overdue-run '{"eventId":"probe-2"}'
```
