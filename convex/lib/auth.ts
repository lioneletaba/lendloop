import type { UserIdentity } from "convex/server";
import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

export type Role = "user" | "admin";
export type AuthUser = Doc<"users"> & { role: Role };

type AuthCtx = QueryCtx | MutationCtx;

/**
 * Parses the custom Clerk JWT `role` claim with fail-closed semantics:
 * - "admin" -> "admin"
 * - "user" | undefined | null | "" -> "user" (safe least-privilege default for new sign-ups)
 * - any other value (e.g., "superadmin", "Admin", number, object) -> FORBIDDEN
 */
export function parseRoleFromIdentity(identity: UserIdentity): Role {
  const raw = (identity as Record<string, unknown>).role;
  if (raw === "admin") return "admin";
  if (raw === "user" || raw === undefined || raw === null || raw === "") {
    return "user";
  }
  throw new ConvexError("FORBIDDEN");
}

/**
 * Deterministic 4-hex fallback display name derived from identity.subject (never from email).
 */
export function fallbackDisplayName(subject: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < subject.length; i++) {
    hash ^= subject.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const hex = (hash >>> 0).toString(16).padStart(8, "0").slice(0, 4);
  return `Neighbor ${hex}`;
}

export function extractDisplayName(identity: UserIdentity): string {
  const rawName = (identity as Record<string, unknown>).name;
  if (typeof rawName === "string") {
    const cleaned = rawName.replace(/[\x00-\x1f\x7f]+/g, " ").trim();
    if (cleaned.length > 0 && !cleaned.includes("@")) {
      return cleaned.slice(0, 80);
    }
  }
  return fallbackDisplayName(identity.subject);
}

export function extractEmail(identity: UserIdentity): string {
  const rawEmail = (identity as Record<string, unknown>).email;
  if (typeof rawEmail === "string") {
    const trimmed = rawEmail.trim().toLowerCase();
    if (trimmed.includes("@")) return trimmed;
  }
  throw new ConvexError("EMAIL_CLAIM_MISSING");
}

export async function requireIdentity(
  ctx: AuthCtx
): Promise<{ identity: UserIdentity; role: Role }> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) {
    throw new ConvexError("UNAUTHENTICATED");
  }
  const role = parseRoleFromIdentity(identity);
  return { identity, role };
}

export async function requireUser(ctx: AuthCtx): Promise<AuthUser> {
  const { identity, role } = await requireIdentity(ctx);
  const user = await ctx.db
    .query("users")
    .withIndex("by_token", (q) => q.eq("tokenIdentifier", identity.tokenIdentifier))
    .unique();
  if (!user) {
    throw new ConvexError("USER_NOT_SYNCED");
  }
  return { ...user, role };
}

export async function requireAdmin(
  ctx: AuthCtx
): Promise<Doc<"users"> & { role: "admin" }> {
  const user = await requireUser(ctx);
  if (user.role !== "admin") {
    throw new ConvexError("FORBIDDEN");
  }
  return { ...user, role: "admin" };
}

export async function requireToolOwner(
  ctx: AuthCtx,
  toolId: Id<"tools">
): Promise<{ user: AuthUser; tool: Doc<"tools"> }> {
  const user = await requireUser(ctx);
  const tool = await ctx.db.get(toolId);
  if (!tool) {
    throw new ConvexError("NOT_FOUND");
  }
  if (tool.ownerId !== user._id) {
    throw new ConvexError("FORBIDDEN");
  }
  return { user, tool };
}

export async function requireLoanParty(
  ctx: AuthCtx,
  loanId: Id<"loans">,
  side: "lender" | "borrower"
): Promise<{ user: AuthUser; loan: Doc<"loans"> }> {
  const user = await requireUser(ctx);
  const loan = await ctx.db.get(loanId);
  if (!loan) {
    throw new ConvexError("NOT_FOUND");
  }
  const expectedUserId = side === "lender" ? loan.lenderId : loan.borrowerId;
  if (expectedUserId !== user._id) {
    throw new ConvexError("FORBIDDEN");
  }
  return { user, loan };
}
