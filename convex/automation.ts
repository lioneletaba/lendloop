import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import {
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { requireAdmin } from "./lib/auth";
import { assertClientToday, daysBetween, isValidIsoDate } from "./lib/dates";
import { createSignedHeaders, sanitizeErrorMessage } from "./lib/hmac";
import { MAX_LIST_ROWS } from "./lib/loanRules";

const RETRY_DELAYS_MS = [10_000, 60_000, 300_000] as const;
const MAX_ATTEMPTS = RETRY_DELAYS_MS.length + 1;
const STUCK_THRESHOLD_MS = 15 * 60_000;
const RUN_NOW_THROTTLE_MS = 60_000;
const FETCH_TIMEOUT_MS = 10_000;

const REMINDER_KEY_RE = /^overdue:([^:]+):(\d{4}-\d{2}-\d{2})$/;

export const listHealth = query({
  args: { todayUtc: v.string() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const today = assertClientToday(args.todayUtc);
    const now = Date.now();

    const [failedRows, pendingRows, errorRows, approvedLoans, recentRows] =
      await Promise.all([
        ctx.db
          .query("automationEvents")
          .withIndex("by_status", (q) => q.eq("status", "failed"))
          .order("desc")
          .take(50),
        ctx.db
          .query("automationEvents")
          .withIndex("by_status", (q) => q.eq("status", "pending"))
          .order("asc")
          .take(50),
        ctx.db
          .query("automationEvents")
          .withIndex("by_type", (q) => q.eq("type", "workflow.error"))
          .order("desc")
          .take(30),
        ctx.db
          .query("loans")
          .withIndex("by_status_endDate", (q) =>
            q.eq("status", "approved").lt("endDate", today)
          )
          .take(MAX_LIST_ROWS + 1),
        ctx.db.query("automationEvents").order("desc").take(40),
      ]);

    const overdueTruncated = approvedLoans.length > MAX_LIST_ROWS;
    const boundedOverdue = overdueTruncated
      ? approvedLoans.slice(0, MAX_LIST_ROWS)
      : approvedLoans;

    const stuckRows = pendingRows.filter(
      (ev) => now - (ev.claimedAt ?? ev._creationTime) > STUCK_THRESHOLD_MS
    );

    let remindedToday = 0;
    for (const loan of boundedOverdue) {
      const key = `overdue:${loan._id}:${today}`;
      const ev = await ctx.db
        .query("automationEvents")
        .withIndex("by_idempotency_key", (q) => q.eq("idempotencyKey", key))
        .unique();
      if (ev && ev.status === "delivered") {
        remindedToday += 1;
      }
    }

    const projectEvent = (ev: (typeof recentRows)[number]) => ({
      _id: ev._id,
      idempotencyKey: ev.idempotencyKey,
      loanId: ev.loanId,
      type: ev.type,
      direction: ev.direction,
      status: ev.status,
      attempts: ev.attempts,
      lastError: ev.lastError,
      createdAt: ev._creationTime,
      deliveredAt: ev.deliveredAt,
      seeded: ev.seeded ?? false,
    });

    return {
      overdueNow: boundedOverdue.length,
      overdueTruncated,
      remindedToday,
      failedEvents: failedRows.map(projectEvent),
      stuckEvents: stuckRows.map(projectEvent),
      workflowErrors: errorRows.map(projectEvent),
      recentEvents: recentRows.map(projectEvent),
    };
  },
});

export const requestOverdueRun = mutation({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const now = Date.now();

    const latestRun = await ctx.db
      .query("automationEvents")
      .withIndex("by_type", (q) => q.eq("type", "overdue.run_requested"))
      .order("desc")
      .first();

    // True 60-second sliding throttle (R-08).
    if (latestRun && now - latestRun._creationTime < RUN_NOW_THROTTLE_MS) {
      throw new ConvexError("TOO_SOON");
    }

    const idempotencyKey = `overdue-run:${new Date(now).toISOString()}`;
    const eventId = await ctx.db.insert("automationEvents", {
      idempotencyKey,
      type: "overdue.run_requested",
      direction: "outbound",
      status: "pending",
      attempts: 0,
    });
    await ctx.scheduler.runAfter(0, internal.automation.deliver, { eventId });
    return { eventId };
  },
});

export const getPayload = internalQuery({
  args: { eventId: v.id("automationEvents") },
  handler: async (ctx, args) => {
    const event = await ctx.db.get(args.eventId);
    if (!event) return null;

    // Explicit branch for admin on-demand overdue runs (R-12): reads no loan.
    if (event.type === "overdue.run_requested") {
      return {
        kind: "overdue_run" as const,
        payload: {
          eventId: event.idempotencyKey,
          type: event.type,
        },
      };
    }

    if (!event.loanId) return null;
    const loan = await ctx.db.get(event.loanId);
    if (!loan) return null;

    const [tool, lender, borrower] = await Promise.all([
      ctx.db.get(loan.toolId),
      ctx.db.get(loan.lenderId),
      ctx.db.get(loan.borrowerId),
    ]);
    if (!tool || !lender || !borrower) return null;

    const notifyLender =
      event.type === "loan.requested" || event.type === "loan.cancelled";
    const recipient = notifyLender ? lender : borrower;
    const actor = notifyLender ? borrower : lender;
    const actorFirstName = actor.name.split(/\s+/)[0] || "Neighbor";

    return {
      kind: "loan_event" as const,
      payload: {
        eventId: event.idempotencyKey,
        type: event.type,
        loanId: loan._id,
        toolName: tool.name,
        startDate: loan.startDate,
        endDate: loan.endDate,
        recipient: {
          name: recipient.name,
          email: recipient.email,
        },
        actorFirstName,
      },
    };
  },
});

export const recordAttempt = internalMutation({
  args: {
    eventId: v.id("automationEvents"),
    ok: v.boolean(),
    error: v.optional(v.string()),
    terminal: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const event = await ctx.db.get(args.eventId);
    if (!event) {
      return { status: "failed" as const };
    }
    const attempts = event.attempts + 1;

    if (args.ok) {
      await ctx.db.patch(event._id, {
        status: "delivered",
        attempts,
        deliveredAt: Date.now(),
        lastError: undefined,
      });
      return { status: "delivered" as const };
    }

    const sanitized = sanitizeErrorMessage(args.error ?? "Delivery failed");
    if (!args.terminal && attempts < MAX_ATTEMPTS) {
      await ctx.db.patch(event._id, {
        status: "pending",
        attempts,
        lastError: sanitized,
      });
      return {
        status: "pending" as const,
        nextDelayMs: RETRY_DELAYS_MS[attempts - 1],
      };
    }

    await ctx.db.patch(event._id, {
      status: "failed",
      attempts,
      lastError: sanitized,
    });
    return { status: "failed" as const };
  },
});

export const deliver = internalAction({
  args: { eventId: v.id("automationEvents") },
  handler: async (ctx, args) => {
    const prepared = await ctx.runQuery(internal.automation.getPayload, {
      eventId: args.eventId,
    });
    if (!prepared) {
      await ctx.runMutation(internal.automation.recordAttempt, {
        eventId: args.eventId,
        ok: false,
        terminal: true,
        error: "Payload source not found",
      });
      return null;
    }

    const targetUrl =
      prepared.kind === "overdue_run"
        ? process.env.N8N_OVERDUE_RUN_URL
        : process.env.N8N_LOAN_EVENTS_URL;
    const secret = process.env.CONVEX_TO_N8N_HMAC_SECRET;

    if (!targetUrl || !secret) {
      await ctx.runMutation(internal.automation.recordAttempt, {
        eventId: args.eventId,
        ok: false,
        terminal: true,
        error: "Missing N8N target URL or CONVEX_TO_N8N_HMAC_SECRET",
      });
      return null;
    }

    const rawBody = JSON.stringify(prepared.payload);
    let ok = false;
    let errorMessage: string | undefined;

    try {
      const parsedUrl = new URL(targetUrl);
      const pathWithQuery = `${parsedUrl.pathname}${parsedUrl.search}`;
      const signedHeaders = await createSignedHeaders({
        secret,
        method: "POST",
        pathWithQuery,
        rawBody,
        eventId: prepared.payload.eventId,
      });

      const response = await fetch(targetUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...signedHeaders,
        },
        body: rawBody,
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });

      if (response.ok) {
        ok = true;
      } else {
        const snippet = (await response.text().catch(() => "")).slice(0, 140);
        errorMessage = `HTTP ${response.status}${snippet ? `: ${snippet}` : ""}`;
      }
    } catch (err) {
      errorMessage = sanitizeErrorMessage(err);
    }

    const result = await ctx.runMutation(internal.automation.recordAttempt, {
      eventId: args.eventId,
      ok,
      error: errorMessage,
    });

    if (!ok && result.status === "pending" && "nextDelayMs" in result && result.nextDelayMs) {
      await ctx.scheduler.runAfter(result.nextDelayMs, internal.automation.deliver, {
        eventId: args.eventId,
      });
    }

    return null;
  },
});

/**
 * Claim at fetch (R-08): atomically inserts a `pending` reminder ledger row for each
 * overdue loan that does not already have a `pending` or `delivered` row for `today`,
 * re-claiming `failed` rows, and returns ONLY the loans claimed by this call.
 */
export const claimOverdue = internalMutation({
  args: { today: v.string() },
  handler: async (ctx, args) => {
    const claimed: Array<{
      loanId: string;
      toolName: string;
      endDate: string;
      daysOverdue: number;
      borrowerName: string;
      borrowerEmail: string;
      idempotencyKey: string;
    }> = [];

    let cursor: string | null = null;
    let isDone = false;

    while (!isDone && claimed.length < MAX_LIST_ROWS) {
      const page = await ctx.db
        .query("loans")
        .withIndex("by_status_endDate", (q) =>
          q.eq("status", "approved").lt("endDate", args.today)
        )
        .paginate({ numItems: 100, cursor });

      for (const loan of page.page) {
        if (claimed.length >= MAX_LIST_ROWS) break;

        const idempotencyKey = `overdue:${loan._id}:${args.today}`;
        const existing = await ctx.db
          .query("automationEvents")
          .withIndex("by_idempotency_key", (q) => q.eq("idempotencyKey", idempotencyKey))
          .unique();

        if (existing && (existing.status === "pending" || existing.status === "delivered")) {
          continue;
        }

        const [tool, borrower] = await Promise.all([
          ctx.db.get(loan.toolId),
          ctx.db.get(loan.borrowerId),
        ]);
        if (!tool || !borrower) continue;

        const now = Date.now();
        if (existing && existing.status === "failed") {
          await ctx.db.patch(existing._id, {
            status: "pending",
            claimedAt: now,
            lastError: undefined,
          });
        } else {
          await ctx.db.insert("automationEvents", {
            idempotencyKey,
            loanId: loan._id,
            type: "reminder.overdue",
            direction: "inbound",
            status: "pending",
            attempts: 0,
            claimedAt: now,
          });
        }

        claimed.push({
          loanId: loan._id,
          toolName: tool.name,
          endDate: loan.endDate,
          daysOverdue: daysBetween(loan.endDate, args.today),
          borrowerName: borrower.name,
          borrowerEmail: borrower.email,
          idempotencyKey,
        });
      }

      isDone = page.isDone;
      cursor = page.continueCursor;
    }

    return claimed;
  },
});

export const recordReminder = internalMutation({
  args: {
    idempotencyKey: v.string(),
    loanId: v.id("loans"),
    status: v.union(v.literal("sent"), v.literal("failed")),
    error: v.optional(v.string()),
    today: v.string(),
  },
  handler: async (ctx, args) => {
    const match = REMINDER_KEY_RE.exec(args.idempotencyKey);
    if (!match || match[1] !== args.loanId) {
      throw new ConvexError("INVALID_BODY");
    }
    const day = match[2];
    if (!isValidIsoDate(day)) {
      throw new ConvexError("INVALID_BODY");
    }

    const loan = await ctx.db.get(args.loanId);
    if (!loan) {
      throw new ConvexError("INVALID_BODY");
    }
    // Validate strictly endDate < day <= todayUtc regardless of current returned status (R-14).
    if (!(loan.endDate < day && day <= args.today)) {
      throw new ConvexError("INVALID_BODY");
    }

    const existing = await ctx.db
      .query("automationEvents")
      .withIndex("by_idempotency_key", (q) => q.eq("idempotencyKey", args.idempotencyKey))
      .unique();

    const mappedStatus = args.status === "sent" ? "delivered" : "failed";
    const sanitizedError = args.error ? sanitizeErrorMessage(args.error) : undefined;

    if (existing) {
      if (existing.status === "delivered") {
        return { recorded: false, duplicate: true };
      }
      if (existing.status === "failed" && mappedStatus === "failed") {
        return { recorded: false, duplicate: true };
      }
      await ctx.db.patch(existing._id, {
        status: mappedStatus,
        attempts: existing.attempts + 1,
        deliveredAt: mappedStatus === "delivered" ? Date.now() : existing.deliveredAt,
        lastError: mappedStatus === "delivered" ? undefined : sanitizedError,
      });
      return { recorded: true, duplicate: false };
    }

    await ctx.db.insert("automationEvents", {
      idempotencyKey: args.idempotencyKey,
      loanId: args.loanId,
      type: "reminder.overdue",
      direction: "inbound",
      status: mappedStatus,
      attempts: 1,
      deliveredAt: mappedStatus === "delivered" ? Date.now() : undefined,
      lastError: mappedStatus === "delivered" ? undefined : sanitizedError,
    });
    return { recorded: true, duplicate: false };
  },
});

export const recordWorkflowError = internalMutation({
  args: {
    executionId: v.optional(v.string()),
    workflowId: v.string(),
    workflowName: v.string(),
    lastNode: v.optional(v.string()),
    message: v.string(),
  },
  handler: async (ctx, args) => {
    const cleanExec = args.executionId?.trim();
    const idempotencyKey = cleanExec
      ? `n8n-error:${cleanExec}`
      : `n8n-error:${args.workflowId}:${Date.now()}`;

    const existing = await ctx.db
      .query("automationEvents")
      .withIndex("by_idempotency_key", (q) => q.eq("idempotencyKey", idempotencyKey))
      .unique();

    if (existing) {
      return { recorded: false };
    }

    const prefix = args.lastNode
      ? `${args.workflowName} / ${args.lastNode}`
      : args.workflowName;

    await ctx.db.insert("automationEvents", {
      idempotencyKey,
      type: "workflow.error",
      direction: "inbound",
      status: "failed",
      attempts: 1,
      lastError: sanitizeErrorMessage(`${prefix}: ${args.message}`),
    });
    return { recorded: true };
  },
});
