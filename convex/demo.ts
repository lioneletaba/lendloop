import { ConvexError, v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { addUtcDays, toUtcDateString } from "./lib/dates";

/**
 * Idempotent demo reset & seed mutation (CLI / internal only).
 * Refuses unless DEMO_MODE === "true" on the Convex deployment.
 * Wipes all four tables cleanly and inserts:
 *   5 users (3 interactive demo logins + 2 seed-only neighbors),
 *   10 tools across all 7 categories,
 *   9 loans across every status (including 2 overdue loans, 1 pinned to a seed-only lender),
 *   and seeded reminder/notification history (`seeded: true`, sends zero emails).
 */
export const reset = internalMutation({
  args: {
    lenderClerkId: v.string(),
    borrowerClerkId: v.string(),
    adminClerkId: v.string(),
    issuer: v.string(),
    lenderEmail: v.string(),
    borrowerEmail: v.string(),
    adminEmail: v.string(),
  },
  handler: async (ctx, args) => {
    if (process.env.DEMO_MODE !== "true") {
      throw new ConvexError("FORBIDDEN");
    }

    // 1. Wipe all four tables in dependency order (R-02: exact oracle 5/10/9/2).
    const tables = ["automationEvents", "loans", "tools", "users"] as const;
    for (const table of tables) {
      const rows = await ctx.db.query(table).collect();
      for (const row of rows) {
        await ctx.db.delete(row._id);
      }
    }

    const issuer = args.issuer.replace(/\/+$/, "");
    const now = Date.now();
    const today = toUtcDateString(now);

    // 2. Seed 5 neighbors (3 interactive demo accounts + 2 seed-only neighbors).
    const adminId = await ctx.db.insert("users", {
      tokenIdentifier: `${issuer}|${args.adminClerkId}`,
      clerkId: args.adminClerkId,
      name: "Maya Chen",
      email: args.adminEmail,
      isTrustedLender: true,
      isDemo: true,
    });

    const lenderId = await ctx.db.insert("users", {
      tokenIdentifier: `${issuer}|${args.lenderClerkId}`,
      clerkId: args.lenderClerkId,
      name: "Ben Okafor",
      email: args.lenderEmail,
      isTrustedLender: true,
      trustedSetBy: adminId,
      trustedSetAt: now - 4 * 86_400_000,
      isDemo: true,
    });

    const borrowerId = await ctx.db.insert("users", {
      tokenIdentifier: `${issuer}|${args.borrowerClerkId}`,
      clerkId: args.borrowerClerkId,
      name: "Ana Costa",
      email: args.borrowerEmail,
      isTrustedLender: false,
      isDemo: true,
    });

    const danaId = await ctx.db.insert("users", {
      tokenIdentifier: `${issuer}|seed_dana_reyes`,
      clerkId: "seed_dana_reyes",
      name: "Dana Reyes",
      email: "dana.reyes@lendloop.example",
      isTrustedLender: true,
      trustedSetBy: adminId,
      trustedSetAt: now - 10 * 86_400_000,
      isDemo: true,
    });

    const carlaId = await ctx.db.insert("users", {
      tokenIdentifier: `${issuer}|seed_carla_jensen`,
      clerkId: "seed_carla_jensen",
      name: "Carla Jensen",
      email: "carla.jensen@lendloop.example",
      isTrustedLender: false,
      isDemo: true,
    });

    // 3. Seed 10 tools across all 7 categories.
    const drillId = await ctx.db.insert("tools", {
      ownerId: lenderId,
      name: "Cordless Hammer Drill",
      category: "power_tools",
      condition: "good",
      description: "18V brushless drill with two batteries, charger, and masonry bit set.",
      isActive: true,
    });

    const washerId = await ctx.db.insert("tools", {
      ownerId: lenderId,
      name: "Electric Pressure Washer",
      category: "cleaning",
      condition: "good",
      description: "2000 PSI patio and driveway washer with 25-foot hose and three nozzles.",
      isActive: true,
    });

    const sanderId = await ctx.db.insert("tools", {
      ownerId: lenderId,
      name: "Random Orbital Sander",
      category: "power_tools",
      condition: "fair",
      description: "5-inch hook-and-loop sander with dust bag and 80/120/220 grit discs.",
      isActive: true,
    });

    const trimmerId = await ctx.db.insert("tools", {
      ownerId: danaId,
      name: "Telescopic Hedge Trimmer",
      category: "garden",
      condition: "new",
      description: "Lightweight cordless hedge trimmer extending to 8 ft for tall shrubs.",
      isActive: true,
    });

    const tentId = await ctx.db.insert("tools", {
      ownerId: danaId,
      name: "Two-Person Backpacking Tent",
      category: "camping",
      condition: "good",
      description: "Three-season aluminum-pole tent with footprint and waterproof rainfly.",
      isActive: true,
    });

    const pastaMakerId = await ctx.db.insert("tools", {
      ownerId: danaId,
      name: "Stainless Pasta Roller",
      category: "kitchen",
      condition: "new",
      description: "Hand-crank Atlas-style pasta roller with fettuccine and tagliolini cutters.",
      isActive: true,
    });

    const torqueWrenchId = await ctx.db.insert("tools", {
      ownerId: carlaId,
      name: "Bike Torque Wrench Kit",
      category: "hand_tools",
      condition: "good",
      description: "2–24 Nm click-type torque wrench with hex and Torx bits in hard case.",
      isActive: true,
    });

    const dehydratorId = await ctx.db.insert("tools", {
      ownerId: carlaId,
      name: "Six-Tray Food Dehydrator",
      category: "kitchen",
      condition: "good",
      description: "Digital temperature control for herbs, apples, jerky, and trail snacks.",
      isActive: true,
    });

    const ladderId = await ctx.db.insert("tools", {
      ownerId: borrowerId,
      name: "Folding Fiberglass Step Ladder",
      category: "other",
      condition: "fair",
      description: "6-foot Type IA non-conductive step ladder with top paint-tray shelf.",
      isActive: true,
    });

    const aeratorId = await ctx.db.insert("tools", {
      ownerId: adminId,
      name: "Manual Core Lawn Aerator",
      category: "garden",
      condition: "worn",
      description: "Steel four-tine foot aerator for relieving compacted spring turf.",
      isActive: true,
    });

    // 4. Seed 9 loans covering every status + 2 overdue loans (R-18: future dates at D+30/D+35).
    // Loan 1 (Overdue #1 — Ben's drill lent to Ana, due 3 days ago):
    const overdue1Id = await ctx.db.insert("loans", {
      toolId: drillId,
      lenderId,
      borrowerId,
      startDate: addUtcDays(today, -6),
      endDate: addUtcDays(today, -3),
      status: "approved",
      decidedAt: now - 7 * 86_400_000,
    });

    // Loan 2 (Overdue #2 — Pinned on Dana Reyes so no shared demo login can close it!):
    const overdue2Id = await ctx.db.insert("loans", {
      toolId: tentId,
      lenderId: danaId,
      borrowerId,
      startDate: addUtcDays(today, -8),
      endDate: addUtcDays(today, -4),
      status: "approved",
      decidedAt: now - 9 * 86_400_000,
    });

    // Loan 3 (Pending — Ana requesting Ben's pressure washer at D+30):
    const pending1Id = await ctx.db.insert("loans", {
      toolId: washerId,
      lenderId,
      borrowerId,
      startDate: addUtcDays(today, 30),
      endDate: addUtcDays(today, 32),
      status: "pending",
    });

    // Loan 4 (Active on-loan — Dana's hedge trimmer lent to Carla, D to D+30):
    await ctx.db.insert("loans", {
      toolId: trimmerId,
      lenderId: danaId,
      borrowerId: carlaId,
      startDate: today,
      endDate: addUtcDays(today, 30),
      status: "approved",
      decidedAt: now - 86_400_000,
    });

    // Loan 5 (Future approved — Ben's sander reserved for Carla at D+35..D+37):
    await ctx.db.insert("loans", {
      toolId: sanderId,
      lenderId,
      borrowerId: carlaId,
      startDate: addUtcDays(today, 35),
      endDate: addUtcDays(today, 37),
      status: "approved",
      decidedAt: now - 2 * 86_400_000,
    });

    // Loan 6 (Returned — Carla's torque wrench borrowed and returned by Ben):
    const returned1Id = await ctx.db.insert("loans", {
      toolId: torqueWrenchId,
      lenderId: carlaId,
      borrowerId: lenderId,
      startDate: addUtcDays(today, -12),
      endDate: addUtcDays(today, -10),
      status: "returned",
      decidedAt: now - 13 * 86_400_000,
      returnedAt: now - 10 * 86_400_000,
    });

    // Loan 7 (Declined — Ana's earlier request on Maya's aerator):
    await ctx.db.insert("loans", {
      toolId: aeratorId,
      lenderId: adminId,
      borrowerId,
      startDate: addUtcDays(today, -5),
      endDate: addUtcDays(today, -4),
      status: "declined",
      decidedAt: now - 6 * 86_400_000,
    });

    // Loan 8 (Pending — Maya requesting Ana's ladder at D+30):
    await ctx.db.insert("loans", {
      toolId: ladderId,
      lenderId: borrowerId,
      borrowerId: adminId,
      startDate: addUtcDays(today, 30),
      endDate: addUtcDays(today, 31),
      status: "pending",
    });

    // Loan 9 (Cancelled — Ben cancelled his own request on Carla's dehydrator):
    await ctx.db.insert("loans", {
      toolId: dehydratorId,
      lenderId: carlaId,
      borrowerId: lenderId,
      startDate: addUtcDays(today, 15),
      endDate: addUtcDays(today, 17),
      status: "cancelled",
      decidedAt: now - 86_400_000,
    });

    // Unused variable keep-reference check: pastaMakerId stays available on the public shelf.
    void pastaMakerId;

    // 5. Seed past automation activity (zero real emails sent during seed).
    const twoDaysAgo = addUtcDays(today, -2);
    const yesterday = addUtcDays(today, -1);

    await ctx.db.insert("automationEvents", {
      idempotencyKey: `overdue:${overdue1Id}:${twoDaysAgo}`,
      loanId: overdue1Id,
      type: "reminder.overdue",
      direction: "inbound",
      status: "delivered",
      attempts: 1,
      deliveredAt: now - 2 * 86_400_000,
      seeded: true,
    });

    await ctx.db.insert("automationEvents", {
      idempotencyKey: `overdue:${overdue2Id}:${yesterday}`,
      loanId: overdue2Id,
      type: "reminder.overdue",
      direction: "inbound",
      status: "delivered",
      attempts: 1,
      deliveredAt: now - 86_400_000,
      seeded: true,
    });

    await ctx.db.insert("automationEvents", {
      idempotencyKey: `loan:${pending1Id}:loan.requested`,
      loanId: pending1Id,
      type: "loan.requested",
      direction: "outbound",
      status: "delivered",
      attempts: 1,
      deliveredAt: now - 3 * 3_600_000,
      seeded: true,
    });

    await ctx.db.insert("automationEvents", {
      idempotencyKey: `loan:${returned1Id}:loan.returned`,
      loanId: returned1Id,
      type: "loan.returned",
      direction: "outbound",
      status: "delivered",
      attempts: 1,
      deliveredAt: now - 10 * 86_400_000,
      seeded: true,
    });

    return { users: 5, tools: 10, loans: 9, overdue: 2 };
  },
});
