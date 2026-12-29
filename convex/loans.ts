import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mutation, type MutationCtx, query, type QueryCtx } from "./_generated/server";
import { requireAdmin, requireLoanParty, requireUser } from "./lib/auth";
import { assertClientToday, toUtcDateString } from "./lib/dates";
import {
  isLoanOverdue,
  isRequestExpired,
  loanBlocksDateRange,
  MAX_LIST_ROWS,
  validateBorrowDates,
} from "./lib/loanRules";
import { loanStatusValidator } from "./schema";

type LoanEventType =
  | "loan.requested"
  | "loan.approved"
  | "loan.declined"
  | "loan.cancelled"
  | "loan.returned";

export async function enqueueLoanEvent(
  ctx: MutationCtx,
  loanId: Id<"loans">,
  type: LoanEventType
) {
  const idempotencyKey = `loan:${loanId}:${type}`;
  const existing = await ctx.db
    .query("automationEvents")
    .withIndex("by_idempotency_key", (q) => q.eq("idempotencyKey", idempotencyKey))
    .unique();
  if (existing) return existing._id;

  const eventId = await ctx.db.insert("automationEvents", {
    idempotencyKey,
    loanId,
    type,
    direction: "outbound",
    status: "pending",
    attempts: 0,
  });
  await ctx.scheduler.runAfter(0, internal.automation.deliver, { eventId });
  return eventId;
}

async function loadLoanActivity(ctx: QueryCtx, loanId: Id<"loans">) {
  const events = await ctx.db
    .query("automationEvents")
    .withIndex("by_loan", (q) => q.eq("loanId", loanId))
    .order("desc")
    .take(3);

  return events.map((ev) => ({
    _id: ev._id,
    type: ev.type,
    status: ev.status,
    attempts: ev.attempts,
    createdAt: ev._creationTime,
    deliveredAt: ev.deliveredAt,
    seeded: ev.seeded ?? false,
  }));
}

export const request = mutation({
  args: {
    toolId: v.id("tools"),
    startDate: v.string(),
    endDate: v.string(),
  },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const tool = await ctx.db.get(args.toolId);
    if (!tool || !tool.isActive) {
      throw new ConvexError("NOT_FOUND");
    }
    if (tool.ownerId === user._id) {
      throw new ConvexError("OWN_TOOL");
    }

    const todayUtc = toUtcDateString();
    validateBorrowDates(args.startDate, args.endDate, todayUtc);

    const existingPending = await ctx.db
      .query("loans")
      .withIndex("by_tool_status", (q) => q.eq("toolId", tool._id).eq("status", "pending"))
      .take(MAX_LIST_ROWS);
    if (existingPending.some((l) => l.borrowerId === user._id)) {
      throw new ConvexError("ALREADY_REQUESTED");
    }

    const approvedLoans = await ctx.db
      .query("loans")
      .withIndex("by_tool_status", (q) => q.eq("toolId", tool._id).eq("status", "approved"))
      .take(MAX_LIST_ROWS);

    if (approvedLoans.some((existing) => isLoanOverdue(existing, todayUtc))) {
      throw new ConvexError("TOOL_OVERDUE");
    }

    const conflict = approvedLoans.some((existing) =>
      loanBlocksDateRange(existing, args.startDate, args.endDate, todayUtc)
    );
    if (conflict) {
      throw new ConvexError("DATES_TAKEN");
    }

    const loanId = await ctx.db.insert("loans", {
      toolId: tool._id,
      lenderId: tool.ownerId,
      borrowerId: user._id,
      startDate: args.startDate,
      endDate: args.endDate,
      status: "pending",
    });

    await enqueueLoanEvent(ctx, loanId, "loan.requested");
    return loanId;
  },
});

export const approve = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, args) => {
    const { loan } = await requireLoanParty(ctx, args.loanId, "lender");
    if (loan.status !== "pending") {
      throw new ConvexError("INVALID_STATE");
    }

    const todayUtc = toUtcDateString();
    if (isRequestExpired(loan, todayUtc)) {
      throw new ConvexError("REQUEST_EXPIRED");
    }

    const approvedLoans = await ctx.db
      .query("loans")
      .withIndex("by_tool_status", (q) => q.eq("toolId", loan.toolId).eq("status", "approved"))
      .take(MAX_LIST_ROWS);

    if (approvedLoans.some((existing) => isLoanOverdue(existing, todayUtc))) {
      throw new ConvexError("TOOL_OVERDUE");
    }

    const conflict = approvedLoans.some((existing) =>
      loanBlocksDateRange(existing, loan.startDate, loan.endDate, todayUtc)
    );
    if (conflict) {
      throw new ConvexError("DATES_TAKEN");
    }

    await ctx.db.patch(loan._id, {
      status: "approved",
      decidedAt: Date.now(),
    });
    await enqueueLoanEvent(ctx, loan._id, "loan.approved");
    return null;
  },
});

export const decline = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, args) => {
    const { loan } = await requireLoanParty(ctx, args.loanId, "lender");
    if (loan.status !== "pending") {
      throw new ConvexError("INVALID_STATE");
    }
    await ctx.db.patch(loan._id, {
      status: "declined",
      decidedAt: Date.now(),
    });
    await enqueueLoanEvent(ctx, loan._id, "loan.declined");
    return null;
  },
});

export const cancel = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, args) => {
    const { loan } = await requireLoanParty(ctx, args.loanId, "borrower");
    if (loan.status !== "pending") {
      throw new ConvexError("INVALID_STATE");
    }
    await ctx.db.patch(loan._id, {
      status: "cancelled",
      decidedAt: Date.now(),
    });
    await enqueueLoanEvent(ctx, loan._id, "loan.cancelled");
    return null;
  },
});

export const markReturned = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, args) => {
    // Lender only — no admin bypass.
    const { loan } = await requireLoanParty(ctx, args.loanId, "lender");
    if (loan.status !== "approved") {
      throw new ConvexError("INVALID_STATE");
    }
    await ctx.db.patch(loan._id, {
      status: "returned",
      returnedAt: Date.now(),
    });
    await enqueueLoanEvent(ctx, loan._id, "loan.returned");
    return null;
  },
});

export const listMyRequests = query({
  args: { todayUtc: v.string() },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const today = assertClientToday(args.todayUtc);

    const loans = await ctx.db
      .query("loans")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", user._id))
      .order("desc")
      .take(MAX_LIST_ROWS);

    return await Promise.all(
      loans.map(async (loan) => {
        const [tool, lender, activity] = await Promise.all([
          ctx.db.get(loan.toolId),
          ctx.db.get(loan.lenderId),
          loadLoanActivity(ctx, loan._id),
        ]);
        return {
          _id: loan._id,
          toolId: loan.toolId,
          toolName: tool?.name ?? "Removed tool",
          toolCategory: tool?.category ?? "other",
          lenderName: lender?.name ?? "Neighbor",
          lenderIsTrusted: lender?.isTrustedLender ?? false,
          startDate: loan.startDate,
          endDate: loan.endDate,
          status: loan.status,
          statusReason: loan.statusReason,
          isOverdue: isLoanOverdue(loan, today),
          isExpired: isRequestExpired(loan, today),
          createdAt: loan._creationTime,
          decidedAt: loan.decidedAt,
          returnedAt: loan.returnedAt,
          activity,
        };
      })
    );
  },
});

export const listIncoming = query({
  args: { todayUtc: v.string() },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const today = assertClientToday(args.todayUtc);

    const [pendingLoans, approvedLoans, returnedLoans, declinedLoans, cancelledLoans] =
      await Promise.all([
        ctx.db
          .query("loans")
          .withIndex("by_lender_status", (q) =>
            q.eq("lenderId", user._id).eq("status", "pending")
          )
          .order("desc")
          .take(MAX_LIST_ROWS),
        ctx.db
          .query("loans")
          .withIndex("by_lender_status", (q) =>
            q.eq("lenderId", user._id).eq("status", "approved")
          )
          .order("desc")
          .take(MAX_LIST_ROWS),
        ctx.db
          .query("loans")
          .withIndex("by_lender_status", (q) =>
            q.eq("lenderId", user._id).eq("status", "returned")
          )
          .order("desc")
          .take(60),
        ctx.db
          .query("loans")
          .withIndex("by_lender_status", (q) =>
            q.eq("lenderId", user._id).eq("status", "declined")
          )
          .order("desc")
          .take(40),
        ctx.db
          .query("loans")
          .withIndex("by_lender_status", (q) =>
            q.eq("lenderId", user._id).eq("status", "cancelled")
          )
          .order("desc")
          .take(40),
      ]);

    const activeLoans = [...pendingLoans, ...approvedLoans];
    const historyBudget = Math.max(0, MAX_LIST_ROWS - activeLoans.length);
    const historyLoans = [...returnedLoans, ...declinedLoans, ...cancelledLoans]
      .sort((a, b) => b._creationTime - a._creationTime)
      .slice(0, historyBudget);
    const loans = [...activeLoans, ...historyLoans];

    const approvedByTool = new Map<string, typeof loans>();
    for (const loan of loans) {
      if (loan.status === "approved") {
        const list = approvedByTool.get(loan.toolId) ?? [];
        list.push(loan);
        approvedByTool.set(loan.toolId, list);
      }
    }

    return await Promise.all(
      loans.map(async (loan) => {
        const [tool, borrower, activity] = await Promise.all([
          ctx.db.get(loan.toolId),
          ctx.db.get(loan.borrowerId),
          loadLoanActivity(ctx, loan._id),
        ]);
        const approvedForTool = approvedByTool.get(loan.toolId) ?? [];
        const hasConflict =
          loan.status === "pending" &&
          approvedForTool.some((existing) =>
            loanBlocksDateRange(existing, loan.startDate, loan.endDate, today)
          );

        return {
          _id: loan._id,
          toolId: loan.toolId,
          toolName: tool?.name ?? "Removed tool",
          toolCategory: tool?.category ?? "other",
          borrowerName: borrower?.name ?? "Neighbor",
          startDate: loan.startDate,
          endDate: loan.endDate,
          status: loan.status,
          statusReason: loan.statusReason,
          isOverdue: isLoanOverdue(loan, today),
          isExpired: isRequestExpired(loan, today),
          hasConflict,
          createdAt: loan._creationTime,
          decidedAt: loan.decidedAt,
          returnedAt: loan.returnedAt,
          activity,
        };
      })
    );
  },
});

export const listAll = query({
  args: {
    todayUtc: v.string(),
    status: v.optional(loanStatusValidator),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const today = assertClientToday(args.todayUtc);

    const loans = args.status
      ? await ctx.db
          .query("loans")
          .withIndex("by_status_endDate", (q) => q.eq("status", args.status!))
          .order("desc")
          .take(MAX_LIST_ROWS)
      : await ctx.db.query("loans").order("desc").take(MAX_LIST_ROWS);

    return await Promise.all(
      loans.map(async (loan) => {
        const [tool, lender, borrower, activity] = await Promise.all([
          ctx.db.get(loan.toolId),
          ctx.db.get(loan.lenderId),
          ctx.db.get(loan.borrowerId),
          loadLoanActivity(ctx, loan._id),
        ]);
        return {
          _id: loan._id,
          toolId: loan.toolId,
          toolName: tool?.name ?? "Removed tool",
          toolCategory: tool?.category ?? "other",
          toolIsActive: tool?.isActive ?? false,
          lenderName: lender?.name ?? "Neighbor",
          borrowerName: borrower?.name ?? "Neighbor",
          startDate: loan.startDate,
          endDate: loan.endDate,
          status: loan.status,
          statusReason: loan.statusReason,
          isOverdue: isLoanOverdue(loan, today),
          isExpired: isRequestExpired(loan, today),
          createdAt: loan._creationTime,
          decidedAt: loan.decidedAt,
          returnedAt: loan.returnedAt,
          activity,
        };
      })
    );
  },
});
