#!/usr/bin/env tsx
/**
 * Helper CLI to send an HMAC-signed HTTP request to Convex `/api/n8n/*` or n8n `/webhook/*`.
 * Usage:
 *   HMAC_SECRET=<secret> npx tsx scripts/signed-curl.ts GET http://127.0.0.1:3211/api/n8n/overdue-loans
 *   HMAC_SECRET=<secret> npx tsx scripts/signed-curl.ts POST http://localhost:5678/webhook/lendloop/loan-events '{"eventId":"test"}'
 */
import { createSignedHeaders } from "../convex/lib/hmac";

async function main() {
  const [methodArg, urlArg, bodyArg] = process.argv.slice(2);
  if (!methodArg || !urlArg) {
    console.error("Usage: HMAC_SECRET=... tsx scripts/signed-curl.ts <GET|POST> <url> [jsonBody]");
    process.exit(1);
  }

  const secret = process.env.HMAC_SECRET;
  if (!secret) {
    console.error("ERROR: HMAC_SECRET environment variable is required.");
    process.exit(1);
  }

  const method = methodArg.toUpperCase();
  const rawBody = bodyArg ?? "";
  const parsed = new URL(urlArg);
  const pathWithQuery = `${parsed.pathname}${parsed.search}`;

  const headers = await createSignedHeaders({
    secret,
    method,
    pathWithQuery,
    rawBody,
    eventId: `cli-${Date.now()}`,
  });

  const res = await fetch(urlArg, {
    method,
    headers: {
      ...(rawBody ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    body: method === "GET" || method === "HEAD" ? undefined : rawBody,
  });

  const text = await res.text();
  console.log(`HTTP ${res.status}`);
  console.log(text);
  process.exit(res.ok ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
