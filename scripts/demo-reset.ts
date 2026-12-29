#!/usr/bin/env tsx
/**
 * Full idempotent demo reset:
 *   1. Syncs the 3 Clerk demo accounts (+ optional `--purge-signups` on Clerk only).
 *   2. Calls Convex `internal.demo.reset` (wipes all 4 tables, reseeds 5 users, 10 tools, 9 loans, 2 overdue).
 *   3. Clears Mailpit inbox messages.
 *
 * Usage:
 *   npm run demo:reset -- --target local|hosted [--purge-signups]
 */
import { execFileSync } from "node:child_process";
import { syncDemoUsers } from "./demo-users";

async function clearMailpit(target: "local" | "hosted", demoEnv: Record<string, string>) {
  const baseUrl =
    target === "hosted"
      ? (demoEnv.HOSTED_MAILPIT_URL || "").replace(/\/+$/, "")
      : "http://127.0.0.1:8025";

  if (!baseUrl) {
    console.warn("Skipping Mailpit clear: HOSTED_MAILPIT_URL not configured.");
    return;
  }

  const headers: Record<string, string> = {};
  if (target === "hosted" && demoEnv.HOSTED_MAILPIT_BASIC_AUTH) {
    const encoded = Buffer.from(demoEnv.HOSTED_MAILPIT_BASIC_AUTH).toString("base64");
    headers.Authorization = `Basic ${encoded}`;
  }

  const res = await fetch(`${baseUrl}/api/v1/messages`, {
    method: "DELETE",
    headers,
  });
  if (!res.ok) {
    throw new Error(`Mailpit clear failed (${res.status}): ${await res.text()}`);
  }
}

async function main() {
  const args = process.argv.slice(2);
  const targetIdx = args.indexOf("--target");
  const target = (targetIdx >= 0 ? args[targetIdx + 1] : "local") as "local" | "hosted";
  const purgeSignups = args.includes("--purge-signups");

  const { ids, issuer, purged, demoEnv } = await syncDemoUsers({ target, purgeSignups });

  const convexArgs = [
    "convex",
    "run",
    ...(target === "hosted" ? ["--prod"] : []),
    "demo:reset",
    JSON.stringify({
      lenderClerkId: ids.lender.id,
      borrowerClerkId: ids.borrower.id,
      adminClerkId: ids.admin.id,
      issuer,
      lenderEmail: ids.lender.email,
      borrowerEmail: ids.borrower.email,
      adminEmail: ids.admin.email,
    }),
  ];

  const output = execFileSync("npx", convexArgs, { encoding: "utf8" }).trim();
  await clearMailpit(target, demoEnv);

  console.log(`Demo reset complete (${target}):`);
  console.log(`  Clerk purged non-demo users: ${purged}`);
  console.log(`  Convex demo:reset output: ${output}`);
  console.log(`  Mailpit inbox: cleared`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
