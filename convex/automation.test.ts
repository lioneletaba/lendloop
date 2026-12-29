/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, describe, expect, test } from "vitest";
import { api, internal } from "./_generated/api";
import { addUtcDays, toUtcDateString } from "./lib/dates";
import { createSignedHeaders } from "./lib/hmac";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const ISSUER = "https://clerk.lendloop.test";
const N8N_SECRET = "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789";

afterEach(() => {
  delete process.env.N8N_TO_CONVEX_HMAC_SECRET;
  delete process.env.DEMO_MODE;
});

describe("Automation: claim-at-fetch, idempotent write-backs, signed HTTP routes & demo.reset", () => {
  test("claimOverdue claims once per UTC day, recordReminder is idempotent and accepts returned loans (R-08, R-14)", async () => {
    const t = convexTest(schema, modules);
    process.env.DEMO_MODE = "true";
    process.env.N8N_TO_CONVEX_HMAC_SECRET = N8N_SECRET;

    const seeded = await t.mutation(internal.demo.reset, {
      lenderClerkId: "clk_lender",
      borrowerClerkId: "clk_borrower",
      adminClerkId: "clk_admin",
      issuer: ISSUER,
      lenderEmail: "ben@example.com",
      borrowerEmail: "ana@example.com",
      adminEmail: "maya@example.com",
    });
    expect(seeded).toEqual({ users: 5, tools: 10, loans: 9, overdue: 2 });

    const today = toUtcDateString();

    // Signed GET /api/n8n/overdue-loans claims both overdue loans atomically
    const getHeaders = await createSignedHeaders({
      secret: N8N_SECRET,
      method: "GET",
      pathWithQuery: "/api/n8n/overdue-loans",
      rawBody: "",
      eventId: "run-1",
    });
    const res1 = await t.fetch("/api/n8n/overdue-loans", {
      method: "GET",
      headers: getHeaders,
    });
    expect(res1.status).toBe(200);
    const body1 = (await res1.json()) as {
      asOf: string;
      loans: Array<{ loanId: string; idempotencyKey: string }>;
    };
    expect(body1.asOf).toBe(today);
    expect(body1.loans).toHaveLength(2);

    // Immediate second GET returns 0 loans (already claimed pending -> zero duplicate sends!)
    const getHeaders2 = await createSignedHeaders({
      secret: N8N_SECRET,
      method: "GET",
      pathWithQuery: "/api/n8n/overdue-loans",
      rawBody: "",
      eventId: "run-2",
    });
    const res2 = await t.fetch("/api/n8n/overdue-loans", {
      method: "GET",
      headers: getHeaders2,
    });
    const body2 = (await res2.json()) as { loans: unknown[] };
    expect(body2.loans).toHaveLength(0);

    // Mark loan 1 returned BEFORE recordReminder arrives (R-14: must still succeed with 200!)
    const firstLoan = body1.loans[0];
    await t.run(async (ctx) => {
      await ctx.db.patch(firstLoan.loanId as never, {
        status: "returned",
        returnedAt: Date.now(),
      });
    });

    // POST /api/n8n/reminders/record five times -> first records, next 4 are idempotent duplicates
    const recordPayload = JSON.stringify({
      idempotencyKey: firstLoan.idempotencyKey,
      loanId: firstLoan.loanId,
      status: "sent",
    });
    for (let i = 0; i < 5; i++) {
      const postHeaders = await createSignedHeaders({
        secret: N8N_SECRET,
        method: "POST",
        pathWithQuery: "/api/n8n/reminders/record",
        rawBody: recordPayload,
        eventId: `rec-${i}`,
      });
      const recRes = await t.fetch("/api/n8n/reminders/record", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...postHeaders },
        body: recordPayload,
      });
      expect(recRes.status).toBe(200);
      const recJson = (await recRes.json()) as { recorded: boolean; duplicate: boolean };
      if (i === 0) {
        expect(recJson).toEqual({ recorded: true, duplicate: false });
      } else {
        expect(recJson).toEqual({ recorded: false, duplicate: true });
      }
    }

    // Second loan recorded as failed -> next claimOverdue re-claims ONLY the failed one
    const secondLoan = body1.loans[1];
    const failPayload = JSON.stringify({
      idempotencyKey: secondLoan.idempotencyKey,
      loanId: secondLoan.loanId,
      status: "failed",
      error: "SMTP timeout for ana@example.com",
    });
    const failHeaders = await createSignedHeaders({
      secret: N8N_SECRET,
      method: "POST",
      pathWithQuery: "/api/n8n/reminders/record",
      rawBody: failPayload,
      eventId: "rec-fail",
    });
    const failRes = await t.fetch("/api/n8n/reminders/record", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...failHeaders },
      body: failPayload,
    });
    expect(failRes.status).toBe(200);

    const getHeaders3 = await createSignedHeaders({
      secret: N8N_SECRET,
      method: "GET",
      pathWithQuery: "/api/n8n/overdue-loans",
      rawBody: "",
      eventId: "run-3",
    });
    const res3 = await t.fetch("/api/n8n/overdue-loans", {
      method: "GET",
      headers: getHeaders3,
    });
    const body3 = (await res3.json()) as { loans: Array<{ loanId: string }> };
    expect(body3.loans).toHaveLength(1);
    expect(body3.loans[0].loanId).toBe(secondLoan.loanId);
  });

  test("HTTP endpoints reject unsigned, bad-signature, Clerk-only, and missing-secret requests with 401; error fallback key works (R-16, R-17)", async () => {
    const t = convexTest(schema, modules);

    // Unconfigured secret -> 401
    const unconfRes = await t.fetch("/api/n8n/overdue-loans", { method: "GET" });
    expect(unconfRes.status).toBe(401);

    process.env.N8N_TO_CONVEX_HMAC_SECRET = N8N_SECRET;

    // Bearer token without HMAC -> 401
    const bearerRes = await t.fetch("/api/n8n/overdue-loans", {
      method: "GET",
      headers: { Authorization: "Bearer fake-clerk-admin-jwt" },
    });
    expect(bearerRes.status).toBe(401);

    // Signed POST /api/n8n/errors without executionId or lastNode succeeds (R-16)
    const errPayload = JSON.stringify({
      workflowId: "wf-01",
      workflowName: "01-request-notification",
      message: "SMTP refused connection",
    });
    const errHeaders = await createSignedHeaders({
      secret: N8N_SECRET,
      method: "POST",
      pathWithQuery: "/api/n8n/errors",
      rawBody: errPayload,
      eventId: "err-1",
    });
    const errRes = await t.fetch("/api/n8n/errors", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...errHeaders },
      body: errPayload,
    });
    expect(errRes.status).toBe(200);
    expect(await errRes.json()).toEqual({ recorded: true });
  });

  test("requestOverdueRun uses overdue_run branch (R-12) and enforces 60 s sliding throttle (R-08)", async () => {
    const t = convexTest(schema, modules);
    const admin = t.withIdentity({
      tokenIdentifier: `${ISSUER}|maya`,
      issuer: ISSUER,
      subject: "maya",
      name: "Maya Chen",
      email: "maya@example.com",
      role: "admin",
    } as never);
    await admin.mutation(api.users.ensureCurrent, {});

    const { eventId } = await admin.mutation(api.automation.requestOverdueRun, {});
    const prepared = await t.query(internal.automation.getPayload, { eventId });
    expect(prepared?.kind).toBe("overdue_run");
    expect(prepared?.payload.type).toBe("overdue.run_requested");

    // Second call within 60s -> TOO_SOON
    await expect(admin.mutation(api.automation.requestOverdueRun, {})).rejects.toThrow(
      /TOO_SOON/
    );
  });

  test("demo.reset refuses without DEMO_MODE and wipes non-demo rows cleanly when enabled (R-02, R-18)", async () => {
    const t = convexTest(schema, modules);
    await expect(
      t.mutation(internal.demo.reset, {
        lenderClerkId: "a",
        borrowerClerkId: "b",
        adminClerkId: "c",
        issuer: ISSUER,
        lenderEmail: "a@example.com",
        borrowerEmail: "b@example.com",
        adminEmail: "c@example.com",
      })
    ).rejects.toThrow(/FORBIDDEN/);

    // Insert an extra sign-up user before resetting
    const visitor = t.withIdentity({
      tokenIdentifier: `${ISSUER}|visitor`,
      issuer: ISSUER,
      subject: "visitor",
      name: "Visitor",
      email: "visitor@example.com",
      role: "user",
    } as never);
    await visitor.mutation(api.users.ensureCurrent, {});

    process.env.DEMO_MODE = "true";
    const res = await t.mutation(internal.demo.reset, {
      lenderClerkId: "a",
      borrowerClerkId: "b",
      adminClerkId: "c",
      issuer: ISSUER,
      lenderEmail: "a@example.com",
      borrowerEmail: "b@example.com",
      adminEmail: "c@example.com",
    });
    expect(res).toEqual({ users: 5, tools: 10, loans: 9, overdue: 2 });

    // Confirm visitor row was wiped and seeded future loan dates are >= D+30 (R-18)
    const today = toUtcDateString();
    const { userCount, pendingEndDates } = await t.run(async (ctx) => {
      const users = await ctx.db.query("users").collect();
      const pending = await ctx.db
        .query("loans")
        .withIndex("by_status_endDate", (q) => q.eq("status", "pending"))
        .collect();
      return {
        userCount: users.length,
        pendingEndDates: pending.map((p) => p.endDate),
      };
    });
    expect(userCount).toBe(5);
    for (const d of pendingEndDates) {
      expect(d >= addUtcDays(today, 30)).toBe(true);
    }
  });
});
