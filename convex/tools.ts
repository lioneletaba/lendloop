import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import { mutation, query } from "./_generated/server";
import { requireToolOwner, requireUser } from "./lib/auth";
import { assertClientToday } from "./lib/dates";
import {
  deriveToolAvailability,
  MAX_LIST_ROWS,
  validateToolDescription,
  validateToolName,
} from "./lib/loanRules";
import { toolCategoryValidator, toolConditionValidator } from "./schema";

/**
 * Public, unauthenticated query for the `/` landing page.
 * Strictly data-minimized: returns ONLY `{ name, category }` for currently available tools.
 */
export const listPublic = query({
  args: {
    todayUtc: v.string(),
  },
  handler: async (ctx, args) => {
    const today = assertClientToday(args.todayUtc);
    const activeTools = await ctx.db
      .query("tools")
      .withIndex("by_active_category", (q) => q.eq("isActive", true))
      .take(MAX_LIST_ROWS);

    const available: Array<{ name: string; category: (typeof activeTools)[number]["category"] }> = [];
    for (const tool of activeTools) {
      const approvedLoans = await ctx.db
        .query("loans")
        .withIndex("by_tool_status", (q) => q.eq("toolId", tool._id).eq("status", "approved"))
        .take(50);
      const { availability } = deriveToolAvailability(approvedLoans, today);
      if (availability === "available") {
        available.push({ name: tool.name, category: tool.category });
      }
    }
    return available;
  },
});

export const listCatalog = query({
  args: {
    todayUtc: v.string(),
    category: v.optional(toolCategoryValidator),
  },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const today = assertClientToday(args.todayUtc);

    const tools = args.category
      ? await ctx.db
          .query("tools")
          .withIndex("by_active_category", (q) =>
            q.eq("isActive", true).eq("category", args.category!)
          )
          .take(MAX_LIST_ROWS)
      : await ctx.db
          .query("tools")
          .withIndex("by_active_category", (q) => q.eq("isActive", true))
          .take(MAX_LIST_ROWS);

    const ownerCache = new Map<string, { name: string; isTrustedLender: boolean }>();

    return await Promise.all(
      tools.map(async (tool) => {
        let ownerInfo = ownerCache.get(tool.ownerId);
        if (!ownerInfo) {
          const owner = await ctx.db.get(tool.ownerId);
          ownerInfo = {
            name: owner?.name ?? "Neighbor",
            isTrustedLender: owner?.isTrustedLender ?? false,
          };
          ownerCache.set(tool.ownerId, ownerInfo);
        }

        const approvedLoans = await ctx.db
          .query("loans")
          .withIndex("by_tool_status", (q) => q.eq("toolId", tool._id).eq("status", "approved"))
          .take(50);
        const { availability, onLoanUntil } = deriveToolAvailability(approvedLoans, today);

        return {
          _id: tool._id,
          name: tool.name,
          category: tool.category,
          condition: tool.condition,
          description: tool.description,
          availability,
          onLoanUntil,
          ownerName: ownerInfo.name,
          ownerIsTrustedLender: ownerInfo.isTrustedLender,
          isMine: tool.ownerId === user._id,
        };
      })
    );
  },
});

export const listMine = query({
  args: {},
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_owner", (q) => q.eq("ownerId", user._id))
      .take(MAX_LIST_ROWS);

    return await Promise.all(
      tools.map(async (tool) => {
        const pendingLoans = await ctx.db
          .query("loans")
          .withIndex("by_tool_status", (q) => q.eq("toolId", tool._id).eq("status", "pending"))
          .take(50);
        return {
          _id: tool._id,
          name: tool.name,
          category: tool.category,
          condition: tool.condition,
          description: tool.description,
          isActive: tool.isActive,
          pendingCount: pendingLoans.length,
          removedAs: tool.removedAs,
          removedAt: tool.removedAt,
        };
      })
    );
  },
});

export const create = mutation({
  args: {
    name: v.string(),
    category: toolCategoryValidator,
    condition: toolConditionValidator,
    description: v.string(),
  },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const name = validateToolName(args.name);
    const description = validateToolDescription(args.description);

    return await ctx.db.insert("tools", {
      ownerId: user._id,
      name,
      category: args.category,
      condition: args.condition,
      description,
      isActive: true,
    });
  },
});

export const update = mutation({
  args: {
    toolId: v.id("tools"),
    name: v.optional(v.string()),
    category: v.optional(toolCategoryValidator),
    condition: v.optional(toolConditionValidator),
    description: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // Strict owner-only rule (no admin bypass).
    const { tool } = await requireToolOwner(ctx, args.toolId);
    if (!tool.isActive) {
      throw new ConvexError("NOT_FOUND");
    }

    const patch: Partial<{
      name: string;
      category: typeof tool.category;
      condition: typeof tool.condition;
      description: string;
    }> = {};

    if (args.name !== undefined) patch.name = validateToolName(args.name);
    if (args.category !== undefined) patch.category = args.category;
    if (args.condition !== undefined) patch.condition = args.condition;
    if (args.description !== undefined) {
      patch.description = validateToolDescription(args.description);
    }

    await ctx.db.patch(tool._id, patch);
    return null;
  },
});

export const remove = mutation({
  args: {
    toolId: v.id("tools"),
  },
  handler: async (ctx, args) => {
    // Inline owner-or-admin rule (reads parsed JWT role claim).
    const user = await requireUser(ctx);
    const tool = await ctx.db.get(args.toolId);
    if (!tool) {
      throw new ConvexError("NOT_FOUND");
    }
    const isOwner = tool.ownerId === user._id;
    const isAdmin = user.role === "admin";
    if (!isOwner && !isAdmin) {
      throw new ConvexError("FORBIDDEN");
    }

    if (!tool.isActive) {
      return null;
    }

    const now = Date.now();
    await ctx.db.patch(tool._id, {
      isActive: false,
      removedBy: user._id,
      removedAt: now,
      removedAs: isOwner ? "owner" : "admin",
    });

    // Atomically decline all pending requests on the removed tool and notify borrowers.
    const pendingLoans = await ctx.db
      .query("loans")
      .withIndex("by_tool_status", (q) => q.eq("toolId", tool._id).eq("status", "pending"))
      .take(MAX_LIST_ROWS);

    for (const loan of pendingLoans) {
      await ctx.db.patch(loan._id, {
        status: "declined",
        statusReason: "tool_removed",
        decidedAt: now,
      });

      const idempotencyKey = `loan:${loan._id}:loan.declined`;
      const existingEvent = await ctx.db
        .query("automationEvents")
        .withIndex("by_idempotency_key", (q) => q.eq("idempotencyKey", idempotencyKey))
        .unique();
      if (!existingEvent) {
        const eventId = await ctx.db.insert("automationEvents", {
          idempotencyKey,
          loanId: loan._id,
          type: "loan.declined",
          direction: "outbound",
          status: "pending",
          attempts: 0,
        });
        await ctx.scheduler.runAfter(0, internal.automation.deliver, { eventId });
      }
    }

    return null;
  },
});
