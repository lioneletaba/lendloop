import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import {
  extractDisplayName,
  extractEmail,
  requireAdmin,
  requireIdentity,
} from "./lib/auth";
import { MAX_LIST_ROWS } from "./lib/loanRules";

export const ensureCurrent = mutation({
  args: {},
  handler: async (ctx) => {
    const { identity, role } = await requireIdentity(ctx);
    const name = extractDisplayName(identity);
    const email = extractEmail(identity);

    const existing = await ctx.db
      .query("users")
      .withIndex("by_token", (q) => q.eq("tokenIdentifier", identity.tokenIdentifier))
      .unique();

    if (existing) {
      // Demo accounts keep their seeded name and email; normal users sync changes from Clerk.
      if (!existing.isDemo && (existing.name !== name || existing.email !== email)) {
        await ctx.db.patch(existing._id, { name, email });
      }
      return {
        _id: existing._id,
        name: existing.isDemo ? existing.name : name,
        role,
        isTrustedLender: existing.isTrustedLender,
      };
    }

    const userId = await ctx.db.insert("users", {
      tokenIdentifier: identity.tokenIdentifier,
      clerkId: identity.subject,
      name,
      email,
      isTrustedLender: false,
    });

    return {
      _id: userId,
      name,
      role,
      isTrustedLender: false,
    };
  },
});

export const me = query({
  args: {},
  handler: async (ctx) => {
    const { identity, role } = await requireIdentity(ctx);
    const user = await ctx.db
      .query("users")
      .withIndex("by_token", (q) => q.eq("tokenIdentifier", identity.tokenIdentifier))
      .unique();
    if (!user) return null;
    return {
      _id: user._id,
      name: user.name,
      role,
      isTrustedLender: user.isTrustedLender,
    };
  },
});

export const listLenders = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const users = await ctx.db.query("users").take(MAX_LIST_ROWS);
    const userNameById = new Map(users.map((u) => [u._id, u.name]));

    const results = await Promise.all(
      users.map(async (u) => {
        const ownedTools = await ctx.db
          .query("tools")
          .withIndex("by_owner", (q) => q.eq("ownerId", u._id))
          .take(MAX_LIST_ROWS);
        const activeToolCount = ownedTools.filter((t) => t.isActive).length;
        return {
          _id: u._id,
          name: u.name,
          toolCount: activeToolCount,
          isTrustedLender: u.isTrustedLender,
          trustedSetByName: u.trustedSetBy
            ? userNameById.get(u.trustedSetBy)
            : undefined,
          trustedSetAt: u.trustedSetAt,
        };
      })
    );

    return results.sort((a, b) => b.toolCount - a.toolCount || a.name.localeCompare(b.name));
  },
});

export const setTrustedLender = mutation({
  args: {
    userId: v.id("users"),
    trusted: v.boolean(),
  },
  handler: async (ctx, args) => {
    const admin = await requireAdmin(ctx);
    const target = await ctx.db.get(args.userId);
    if (!target) {
      throw new ConvexError("NOT_FOUND");
    }
    await ctx.db.patch(target._id, {
      isTrustedLender: args.trusted,
      trustedSetBy: admin._id,
      trustedSetAt: Date.now(),
    });
    return null;
  },
});
