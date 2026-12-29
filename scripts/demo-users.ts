#!/usr/bin/env tsx
/**
 * Ensures the 3 LendLoop demo users exist in Clerk with their exact names,
 * passwords, and `publicMetadata.role` ("user" for Ben & Ana, "admin" for Maya).
 *
 * Reads all credentials from `.env.demo.local` (git-ignored) — never from git.
 * Usage:
 *   npx tsx scripts/demo-users.ts --target local|hosted [--purge-signups]
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export type DemoTarget = "local" | "hosted";

export function parseTargetArg(argv: string[]): DemoTarget {
  let raw: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--target") {
      if (i + 1 >= argv.length || argv[i + 1].startsWith("--")) {
        throw new Error("Missing value for --target (expected 'local' or 'hosted').");
      }
      raw = argv[i + 1];
      i += 1;
    } else if (arg.startsWith("--target=")) {
      raw = arg.slice("--target=".length);
    }
  }
  if (raw === undefined) return "local";
  if (raw === "local" || raw === "hosted") return raw;
  throw new Error(`Invalid --target '${raw}'. Expected strictly 'local' or 'hosted'.`);
}

function loadEnvFile(filePath: string): Record<string, string> {
  if (!fs.existsSync(filePath)) return {};
  const out: Record<string, string> = {};
  for (const rawLine of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    const val = line.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
    out[key] = val;
  }
  return out;
}

function readLocalConvexIssuer(): string | undefined {
  try {
    const out = execFileSync("npx", ["convex", "env", "get", "CLERK_JWT_ISSUER_DOMAIN"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return out.startsWith("https://") ? out : undefined;
  } catch {
    return undefined;
  }
}

interface DemoUserSpec {
  key: "lender" | "borrower" | "admin";
  firstName: string;
  lastName: string;
  email: string;
  password: string;
  role: "user" | "admin";
}

async function clerkRequest<T>(
  secretKey: string,
  method: string,
  endpoint: string,
  body?: unknown
): Promise<T> {
  const res = await fetch(`https://api.clerk.com/v1${endpoint}`, {
    method,
    headers: {
      Authorization: `Bearer ${secretKey}`,
      "Content-Type": "application/json",
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Clerk API ${method} ${endpoint} failed (${res.status}): ${text.slice(0, 240)}`);
  }
  return (text ? JSON.parse(text) : null) as T;
}

async function listAllClerkUsers(
  secretKey: string
): Promise<Array<{ id: string; email_addresses: Array<{ email_address: string }> }>> {
  const pageSize = 100;
  const users: Array<{ id: string; email_addresses: Array<{ email_address: string }> }> = [];
  for (let offset = 0; ; offset += pageSize) {
    const page = await clerkRequest<
      Array<{ id: string; email_addresses: Array<{ email_address: string }> }>
    >(secretKey, "GET", `/users?limit=${pageSize}&offset=${offset}`);
    users.push(...page);
    if (page.length < pageSize) break;
  }
  return users;
}

export async function syncDemoUsers(options: {
  target: DemoTarget;
  purgeSignups: boolean;
}) {
  const root = process.cwd();
  const localEnv = loadEnvFile(path.join(root, ".env.local"));
  const demoEnv = loadEnvFile(path.join(root, ".env.demo.local"));

  const clerkSecret =
    options.target === "hosted"
      ? demoEnv.CLERK_DEMO_SECRET_KEY || process.env.CLERK_DEMO_SECRET_KEY
      : localEnv.CLERK_SECRET_KEY || process.env.CLERK_SECRET_KEY;

  const issuer =
    options.target === "hosted"
      ? demoEnv.CLERK_DEMO_JWT_ISSUER_DOMAIN || process.env.CLERK_DEMO_JWT_ISSUER_DOMAIN
      : localEnv.CLERK_JWT_ISSUER_DOMAIN ||
        process.env.CLERK_JWT_ISSUER_DOMAIN ||
        readLocalConvexIssuer();

  if (!clerkSecret || !issuer) {
    throw new Error(
      `Missing Clerk secret or JWT issuer for target=${options.target}. Fill .env.local / .env.demo.local first.`
    );
  }

  const requireEmail = (envVal: string | undefined, localFallback: string, label: string) => {
    if (envVal && envVal.includes("@")) return envVal;
    if (options.target === "hosted") {
      throw new Error(
        `Missing explicit ${label} in .env.demo.local for hosted target (refusing predictable public fallback).`
      );
    }
    return localFallback;
  };

  const specs: DemoUserSpec[] = [
    {
      key: "lender",
      firstName: "Ben",
      lastName: "Okafor",
      email: requireEmail(demoEnv.DEMO_LENDER_EMAIL, "ben.okafor@example.com", "DEMO_LENDER_EMAIL"),
      password: demoEnv.DEMO_LENDER_PASSWORD || "",
      role: "user",
    },
    {
      key: "borrower",
      firstName: "Ana",
      lastName: "Costa",
      email: requireEmail(demoEnv.DEMO_BORROWER_EMAIL, "ana.costa@example.com", "DEMO_BORROWER_EMAIL"),
      password: demoEnv.DEMO_BORROWER_PASSWORD || "",
      role: "user",
    },
    {
      key: "admin",
      firstName: "Maya",
      lastName: "Chen",
      email: requireEmail(demoEnv.DEMO_ADMIN_EMAIL, "maya.chen@example.com", "DEMO_ADMIN_EMAIL"),
      password: demoEnv.DEMO_ADMIN_PASSWORD || "",
      role: "admin",
    },
  ];

  for (const s of specs) {
    if (!s.password || s.password.length < 10) {
      throw new Error(`Missing or weak password (<10 chars) for demo ${s.key} in .env.demo.local`);
    }
  }

  const allUsers = await listAllClerkUsers(clerkSecret);

  const ids: Record<DemoUserSpec["key"], { id: string; email: string }> = {} as never;
  const keepIds = new Set<string>();

  for (const spec of specs) {
    const existing = allUsers.find((u) =>
      u.email_addresses.some(
        (ea) => ea.email_address.toLowerCase() === spec.email.toLowerCase()
      )
    );

    let userId: string;
    if (existing) {
      userId = existing.id;
      await clerkRequest(clerkSecret, "PATCH", `/users/${userId}`, {
        first_name: spec.firstName,
        last_name: spec.lastName,
        password: spec.password,
        skip_password_checks: true,
      });
      await clerkRequest(clerkSecret, "PATCH", `/users/${userId}/metadata`, {
        public_metadata: { role: spec.role },
      });
      // Revoke active sessions so reset returns accounts cleanly.
      const sessions = await clerkRequest<Array<{ id: string; status: string }>>(
        clerkSecret,
        "GET",
        `/sessions?user_id=${encodeURIComponent(userId)}&status=active`
      );
      for (const sess of sessions) {
        await clerkRequest(clerkSecret, "POST", `/sessions/${sess.id}/revoke`);
      }
    } else {
      const created = await clerkRequest<{ id: string }>(clerkSecret, "POST", "/users", {
        first_name: spec.firstName,
        last_name: spec.lastName,
        email_address: [spec.email],
        password: spec.password,
        skip_password_checks: true,
        public_metadata: { role: spec.role },
      });
      userId = created.id;
    }

    keepIds.add(userId);
    ids[spec.key] = { id: userId, email: spec.email };
  }

  let purged = 0;
  if (options.purgeSignups) {
    for (const u of allUsers) {
      if (!keepIds.has(u.id)) {
        await clerkRequest(clerkSecret, "DELETE", `/users/${u.id}`);
        purged += 1;
      }
    }
  }

  return { ids, issuer, purged, demoEnv };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const target = parseTargetArg(args);
  const purgeSignups = args.includes("--purge-signups");

  syncDemoUsers({ target, purgeSignups })
    .then((res) => {
      console.log(
        `Clerk demo users synced (${target}): lender=${res.ids.lender.id}, borrower=${res.ids.borrower.id}, admin=${res.ids.admin.id}, purged=${res.purged}`
      );
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
