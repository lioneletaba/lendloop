import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const toolCategoryValidator = v.union(
  v.literal("power_tools"),
  v.literal("hand_tools"),
  v.literal("garden"),
  v.literal("kitchen"),
  v.literal("camping"),
  v.literal("cleaning"),
  v.literal("other")
);

export const toolConditionValidator = v.union(
  v.literal("new"),
  v.literal("good"),
  v.literal("fair"),
  v.literal("worn")
);

export const loanStatusValidator = v.union(
  v.literal("pending"),
  v.literal("approved"),
  v.literal("declined"),
  v.literal("cancelled"),
  v.literal("returned")
);

export const automationEventTypeValidator = v.union(
  v.literal("loan.requested"),
  v.literal("loan.approved"),
  v.literal("loan.declined"),
  v.literal("loan.cancelled"),
  v.literal("loan.returned"),
  v.literal("reminder.overdue"),
  v.literal("workflow.error"),
  v.literal("overdue.run_requested")
);

export const automationDirectionValidator = v.union(
  v.literal("outbound"),
  v.literal("inbound")
);

export const automationStatusValidator = v.union(
  v.literal("pending"),
  v.literal("delivered"),
  v.literal("failed")
);

export default defineSchema({
  // Role is NOT stored here — Clerk publicMetadata.role arrives via the verified JWT claim.
  users: defineTable({
    tokenIdentifier: v.string(),
    clerkId: v.string(),
    name: v.string(),
    // Server-only field: NO client query may return email (masked or unmasked).
    email: v.string(),
    isTrustedLender: v.boolean(),
    trustedSetBy: v.optional(v.id("users")),
    trustedSetAt: v.optional(v.number()),
    isDemo: v.optional(v.boolean()),
  })
    .index("by_token", ["tokenIdentifier"])
    .index("by_clerk_id", ["clerkId"]),

  tools: defineTable({
    ownerId: v.id("users"),
    name: v.string(),
    category: toolCategoryValidator,
    condition: toolConditionValidator,
    description: v.string(),
    isActive: v.boolean(),
    removedBy: v.optional(v.id("users")),
    removedAt: v.optional(v.number()),
    removedAs: v.optional(v.union(v.literal("owner"), v.literal("admin"))),
  })
    .index("by_owner", ["ownerId"])
    .index("by_active_category", ["isActive", "category"]),

  loans: defineTable({
    toolId: v.id("tools"),
    lenderId: v.id("users"),
    borrowerId: v.id("users"),
    startDate: v.string(), // YYYY-MM-DD UTC inclusive
    endDate: v.string(), // YYYY-MM-DD UTC inclusive
    status: loanStatusValidator,
    statusReason: v.optional(v.literal("tool_removed")),
    decidedAt: v.optional(v.number()),
    returnedAt: v.optional(v.number()),
  })
    .index("by_tool_status", ["toolId", "status"])
    .index("by_borrower", ["borrowerId"])
    .index("by_lender_status", ["lenderId", "status"])
    .index("by_status_endDate", ["status", "endDate"]),

  // Single ledger: transactional outbox + idempotency store + loan activity feed.
  automationEvents: defineTable({
    idempotencyKey: v.string(),
    loanId: v.optional(v.id("loans")),
    type: automationEventTypeValidator,
    direction: automationDirectionValidator,
    status: automationStatusValidator,
    attempts: v.number(),
    claimedAt: v.optional(v.number()),
    lastError: v.optional(v.string()),
    deliveredAt: v.optional(v.number()),
    seeded: v.optional(v.boolean()),
  })
    .index("by_idempotency_key", ["idempotencyKey"])
    .index("by_loan", ["loanId"])
    .index("by_status", ["status"])
    .index("by_type", ["type"]),
});
