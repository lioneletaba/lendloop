/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api } from "./_generated/api";
import { extractDisplayName, parseRoleFromIdentity } from "./lib/auth";
import { addUtcDays, toUtcDateString } from "./lib/dates";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

const ISSUER = "https://clerk.lendloop.test";

function makeIdentity(opts: {
  subject: string;
  name?: string | null;
  email?: string | null;
  role?: unknown;
}) {
  return {
    tokenIdentifier: `${ISSUER}|${opts.subject}`,
    issuer: ISSUER,
    subject: opts.subject,
    name: opts.name as string,
    email: opts.email as string,
    role: opts.role,
  };
}

function assertZeroEmailLeak(value: unknown, label: string) {
  const serialized = JSON.stringify(value);
  expect(serialized, `${label} leaked '@'`).not.toContain("@");
  expect(serialized, `${label} leaked 'email' key`).not.toMatch(/"email"\s*:/i);
}

describe("Role claim parser & RBAC permission matrix", () => {
  test("parseRoleFromIdentity handles admin, user/missing/empty, and rejects all 7 invalid values fail-closed (N-05)", () => {
    expect(
      parseRoleFromIdentity(makeIdentity({ subject: "u1", role: "admin" }) as never)
    ).toBe("admin");
    expect(
      parseRoleFromIdentity(makeIdentity({ subject: "u1", role: "user" }) as never)
    ).toBe("user");
    expect(
      parseRoleFromIdentity(makeIdentity({ subject: "u1", role: undefined }) as never)
    ).toBe("user");
    expect(
      parseRoleFromIdentity(makeIdentity({ subject: "u1", role: null }) as never)
    ).toBe("user");
    expect(
      parseRoleFromIdentity(makeIdentity({ subject: "u1", role: "" }) as never)
    ).toBe("user");

    const invalidRoles: unknown[] = [
      "Admin",
      "ADMIN",
      "superadmin",
      "owner",
      123,
      true,
      { role: "admin" },
    ];
    for (const bad of invalidRoles) {
      expect(() =>
        parseRoleFromIdentity(makeIdentity({ subject: "u1", role: bad }) as never)
      ).toThrow(/FORBIDDEN/);
    }
  });

  test("users.ensureCurrent handles missing/null name with non-email fallback (R-01) and rejects missing email", async () => {
    const t = convexTest(schema, modules);
    const noName = t.withIdentity(
      makeIdentity({
        subject: "user_noname",
        name: null,
        email: "hidden@example.com",
        role: "user",
      }) as never
    );

    const synced = await noName.mutation(api.users.ensureCurrent, {});
    expect(synced.name).toMatch(/^Neighbor [0-9a-f]{4}$/);
    expect(synced.name).not.toContain("@");
    expect(synced.role).toBe("user");
    assertZeroEmailLeak(synced, "users.ensureCurrent");

    // Control chars in display names are stripped before storing/sending
    const clean = extractDisplayName(
      makeIdentity({ subject: "u_ctrl", name: "Ana\r\nCosta", email: "ana@example.com" }) as never
    );
    expect(clean).toBe("Ana Costa");

    const noEmail = t.withIdentity(
      makeIdentity({
        subject: "user_noemail",
        name: "No Email",
        email: null,
        role: "user",
      }) as never
    );
    await expect(noEmail.mutation(api.users.ensureCurrent, {})).rejects.toThrow(
      /EMAIL_CLAIM_MISSING/
    );
  });

  test("full permission matrix: anonymous, user, admin (no master key), bad role claim, audit fields, and zero-email privacy", async () => {
    const t = convexTest(schema, modules);
    const today = toUtcDateString();
    const start = addUtcDays(today, 2);
    const end = addUtcDays(today, 4);

    const ben = t.withIdentity(
      makeIdentity({
        subject: "ben",
        name: "Ben Okafor",
        email: "ben@example.com",
        role: "user",
      }) as never
    );
    const ana = t.withIdentity(
      makeIdentity({
        subject: "ana",
        name: "Ana Costa",
        email: "ana@example.com",
        role: undefined, // missing role defaults to user
      }) as never
    );
    const maya = t.withIdentity(
      makeIdentity({
        subject: "maya",
        name: "Maya Chen",
        email: "maya@example.com",
        role: "admin",
      }) as never
    );
    const badRole = t.withIdentity(
      makeIdentity({
        subject: "evil",
        name: "Evil",
        email: "evil@example.com",
        role: "superadmin",
      }) as never
    );

    const benUser = await ben.mutation(api.users.ensureCurrent, {});
    await ana.mutation(api.users.ensureCurrent, {});
    const mayaUser = await maya.mutation(api.users.ensureCurrent, {});

    // Create two tools for Ben
    const drillId = await ben.mutation(api.tools.create, {
      name: "Hammer Drill",
      category: "power_tools",
      condition: "good",
      description: "18V cordless drill",
    });
    const sawId = await ben.mutation(api.tools.create, {
      name: "Hand Saw",
      category: "hand_tools",
      condition: "fair",
      description: "Fine-tooth wood saw",
    });

    // Ana requests drill
    const loanId = await ana.mutation(api.loans.request, {
      toolId: drillId,
      startDate: start,
      endDate: end,
    });

    // 1. Public list is strictly { name, category } (2 keys only) and allows anonymous & bad role
    const pubAnon = await t.query(api.tools.listPublic, { todayUtc: today });
    expect(pubAnon).toHaveLength(2);
    expect(Object.keys(pubAnon[0]).sort()).toEqual(["category", "name"]);
    const pubBad = await badRole.query(api.tools.listPublic, { todayUtc: today });
    expect(pubBad).toHaveLength(2);

    // 2. Anonymous denied on every authenticated endpoint
    await expect(t.query(api.tools.listCatalog, { todayUtc: today })).rejects.toThrow(
      /UNAUTHENTICATED/
    );
    await expect(t.query(api.tools.listMine, {})).rejects.toThrow(/UNAUTHENTICATED/);
    await expect(
      t.mutation(api.tools.create, {
        name: "Nope",
        category: "other",
        condition: "new",
        description: "",
      })
    ).rejects.toThrow(/UNAUTHENTICATED/);
    await expect(t.query(api.loans.listMyRequests, { todayUtc: today })).rejects.toThrow(
      /UNAUTHENTICATED/
    );
    await expect(t.query(api.loans.listAll, { todayUtc: today })).rejects.toThrow(
      /UNAUTHENTICATED/
    );
    await expect(t.query(api.users.listLenders, {})).rejects.toThrow(/UNAUTHENTICATED/);

    // 3. Bad role claim denied on every authenticated endpoint
    await expect(badRole.mutation(api.users.ensureCurrent, {})).rejects.toThrow(
      /FORBIDDEN/
    );
    await expect(badRole.query(api.tools.listCatalog, { todayUtc: today })).rejects.toThrow(
      /FORBIDDEN/
    );
    await expect(badRole.query(api.users.listLenders, {})).rejects.toThrow(/FORBIDDEN/);

    // 4. Regular user denied on admin-only & other-owner actions
    await expect(ana.mutation(api.tools.update, { toolId: drillId, name: "Stolen" })).rejects.toThrow(
      /FORBIDDEN/
    );
    await expect(ana.mutation(api.tools.remove, { toolId: drillId })).rejects.toThrow(
      /FORBIDDEN/
    );
    await expect(ana.query(api.loans.listAll, { todayUtc: today })).rejects.toThrow(
      /FORBIDDEN/
    );
    await expect(ana.query(api.users.listLenders, {})).rejects.toThrow(/FORBIDDEN/);
    await expect(
      ana.mutation(api.users.setTrustedLender, { userId: benUser._id, trusted: true })
    ).rejects.toThrow(/FORBIDDEN/);
    await expect(ana.query(api.automation.listHealth, { todayUtc: today })).rejects.toThrow(
      /FORBIDDEN/
    );
    await expect(ana.mutation(api.automation.requestOverdueRun, {})).rejects.toThrow(
      /FORBIDDEN/
    );
    await expect(ana.mutation(api.loans.approve, { loanId })).rejects.toThrow(/FORBIDDEN/);
    await expect(ben.mutation(api.loans.cancel, { loanId })).rejects.toThrow(/FORBIDDEN/);

    // 5. Admin is NOT a master key: cannot edit another user's tool or act on their loans
    await expect(maya.mutation(api.tools.update, { toolId: drillId, name: "Admin Edit" })).rejects.toThrow(
      /FORBIDDEN/
    );
    await expect(maya.mutation(api.loans.approve, { loanId })).rejects.toThrow(/FORBIDDEN/);
    await expect(maya.mutation(api.loans.decline, { loanId })).rejects.toThrow(/FORBIDDEN/);
    await expect(maya.mutation(api.loans.cancel, { loanId })).rejects.toThrow(/FORBIDDEN/);

    // Ben approves; admin STILL cannot mark returned
    await ben.mutation(api.loans.approve, { loanId });
    await expect(maya.mutation(api.loans.markReturned, { loanId })).rejects.toThrow(
      /FORBIDDEN/
    );
    await expect(ana.mutation(api.loans.markReturned, { loanId })).rejects.toThrow(
      /FORBIDDEN/
    );

    // 6. Admin powers + audit fields
    await maya.mutation(api.users.setTrustedLender, {
      userId: benUser._id,
      trusted: true,
    });
    const lenders = await maya.query(api.users.listLenders, {});
    const benRow = lenders.find((l) => l._id === benUser._id);
    expect(benRow?.isTrustedLender).toBe(true);
    expect(benRow?.trustedSetByName).toBe("Maya Chen");
    expect(benRow?.trustedSetAt).toBeTypeOf("number");

    // Ana creates pending request on sawId, then Maya (admin) removes sawId -> soft delete + statusReason
    const pendingLoanId = await ana.mutation(api.loans.request, {
      toolId: sawId,
      startDate: start,
      endDate: end,
    });
    await maya.mutation(api.tools.remove, { toolId: sawId });

    const { removedTool, declinedLoan } = await t.run(async (ctx) => ({
      removedTool: await ctx.db.get(sawId),
      declinedLoan: await ctx.db.get(pendingLoanId),
    }));
    expect(removedTool?.isActive).toBe(false);
    expect(removedTool?.removedBy).toBe(mayaUser._id);
    expect(removedTool?.removedAs).toBe("admin");
    expect(removedTool?.removedAt).toBeTypeOf("number");
    expect(declinedLoan?.status).toBe("declined");
    expect(declinedLoan?.statusReason).toBe("tool_removed");

    // Owner-side tools.remove records removedAs: "owner" and enqueues loan.declined outbox event
    const ownerToolId = await ben.mutation(api.tools.create, {
      name: "Tape Measure",
      category: "hand_tools",
      condition: "new",
      description: "25ft locking tape",
    });
    const ownerPendingLoanId = await ana.mutation(api.loans.request, {
      toolId: ownerToolId,
      startDate: addUtcDays(today, 6),
      endDate: addUtcDays(today, 7),
    });
    await ben.mutation(api.tools.remove, { toolId: ownerToolId });
    const { ownerRemoved, ownerDeclineEvent } = await t.run(async (ctx) => ({
      ownerRemoved: await ctx.db.get(ownerToolId),
      ownerDeclineEvent: await ctx.db
        .query("automationEvents")
        .withIndex("by_idempotency_key", (q) =>
          q.eq("idempotencyKey", `loan:${ownerPendingLoanId}:loan.declined`)
        )
        .unique(),
    }));
    expect(ownerRemoved?.removedAs).toBe("owner");
    expect(ownerRemoved?.removedBy).toBe(benUser._id);
    expect(ownerDeclineEvent?.type).toBe("loan.declined");

    // Own-rows isolation: Ana sees no tools in listMine and no incoming loans; Ben sees no requests in listMyRequests
    expect(await ana.query(api.tools.listMine, {})).toHaveLength(0);
    expect(await ana.query(api.loans.listIncoming, { todayUtc: today })).toHaveLength(0);
    expect(await ben.query(api.loans.listMyRequests, { todayUtc: today })).toHaveLength(0);
    expect((await ben.query(api.loans.listIncoming, { todayUtc: today })).length).toBeGreaterThan(0);

    // 7. Strict zero-email privacy scan across EVERY public query for EVERY caller
    assertZeroEmailLeak(await t.query(api.tools.listPublic, { todayUtc: today }), "listPublic");
    assertZeroEmailLeak(await ben.query(api.tools.listCatalog, { todayUtc: today }), "listCatalog:ben");
    assertZeroEmailLeak(await ben.query(api.tools.listMine, {}), "listMine:ben");
    assertZeroEmailLeak(await ana.query(api.loans.listMyRequests, { todayUtc: today }), "listMyRequests:ana");
    assertZeroEmailLeak(await ben.query(api.loans.listIncoming, { todayUtc: today }), "listIncoming:ben");
    assertZeroEmailLeak(await ben.query(api.users.me, {}), "users.me:ben");
    assertZeroEmailLeak(await maya.query(api.loans.listAll, { todayUtc: today }), "loans.listAll:admin");
    assertZeroEmailLeak(await maya.query(api.users.listLenders, {}), "users.listLenders:admin");
    assertZeroEmailLeak(await maya.query(api.automation.listHealth, { todayUtc: today }), "automation.listHealth:admin");
  });
});
