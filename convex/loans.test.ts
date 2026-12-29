/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api } from "./_generated/api";
import { addUtcDays, toUtcDateString } from "./lib/dates";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const ISSUER = "https://clerk.lendloop.test";

function id(subject: string, name: string, email: string, role = "user") {
  return {
    tokenIdentifier: `${ISSUER}|${subject}`,
    issuer: ISSUER,
    subject,
    name,
    email,
    role,
  };
}

describe("Loan lifecycle, overlap, expiry, overdue blocking & todayUtc validation", () => {
  test("enforces own-tool, date bounds, simultaneous approval overlap, expiry (R-07), open-ended overdue block (R-13), and return", async () => {
    const t = convexTest(schema, modules);
    const today = toUtcDateString();

    const ben = t.withIdentity(id("ben", "Ben Okafor", "ben@example.com") as never);
    const ana = t.withIdentity(id("ana", "Ana Costa", "ana@example.com") as never);
    const carla = t.withIdentity(id("carla", "Carla Jensen", "carla@example.com") as never);

    const benUser = await ben.mutation(api.users.ensureCurrent, {});
    const anaUser = await ana.mutation(api.users.ensureCurrent, {});
    await carla.mutation(api.users.ensureCurrent, {});

    const toolId = await ben.mutation(api.tools.create, {
      name: "Orbital Sander",
      category: "power_tools",
      condition: "good",
      description: "5-inch sander",
    });

    // Cannot borrow own tool
    await expect(
      ben.mutation(api.loans.request, {
        toolId,
        startDate: today,
        endDate: addUtcDays(today, 2),
      })
    ).rejects.toThrow(/OWN_TOOL/);

    // Invalid dates (past, reversed, >30 days, impossible date)
    await expect(
      ana.mutation(api.loans.request, {
        toolId,
        startDate: addUtcDays(today, -1),
        endDate: today,
      })
    ).rejects.toThrow(/INVALID_DATES/);
    await expect(
      ana.mutation(api.loans.request, {
        toolId,
        startDate: addUtcDays(today, 5),
        endDate: addUtcDays(today, 3),
      })
    ).rejects.toThrow(/INVALID_DATES/);
    await expect(
      ana.mutation(api.loans.request, {
        toolId,
        startDate: today,
        endDate: addUtcDays(today, 31),
      })
    ).rejects.toThrow(/INVALID_DATES/);
    await expect(
      ana.mutation(api.loans.request, {
        toolId,
        startDate: "2027-02-30",
        endDate: "2027-03-02",
      })
    ).rejects.toThrow(/INVALID_DATES/);

    // Two overlapping pending requests -> first approves, second fails with DATES_TAKEN
    const req1 = await ana.mutation(api.loans.request, {
      toolId,
      startDate: addUtcDays(today, 2),
      endDate: addUtcDays(today, 5),
    });
    const req2 = await carla.mutation(api.loans.request, {
      toolId,
      startDate: addUtcDays(today, 4),
      endDate: addUtcDays(today, 6),
    });
    await ben.mutation(api.loans.approve, { loanId: req1 });
    await expect(ben.mutation(api.loans.approve, { loanId: req2 })).rejects.toThrow(
      /DATES_TAKEN/
    );

    // Expired pending request cannot be approved (R-07)
    const expiredLoanId = await t.run(async (ctx) => {
      return await ctx.db.insert("loans", {
        toolId,
        lenderId: benUser._id,
        borrowerId: anaUser._id,
        startDate: addUtcDays(today, -4),
        endDate: addUtcDays(today, -1),
        status: "pending",
      });
    });
    await expect(ben.mutation(api.loans.approve, { loanId: expiredLoanId })).rejects.toThrow(
      /REQUEST_EXPIRED/
    );
    // Decline still works on expired pending request
    await ben.mutation(api.loans.decline, { loanId: expiredLoanId });

    // Overdue approved loan blocks future dates open-endedly [startDate, infinity) (R-13)
    const overdueToolId = await ben.mutation(api.tools.create, {
      name: "Pressure Washer",
      category: "cleaning",
      condition: "good",
      description: "2000 PSI",
    });
    const overdueLoanId = await t.run(async (ctx) => {
      return await ctx.db.insert("loans", {
        toolId: overdueToolId,
        lenderId: benUser._id,
        borrowerId: anaUser._id,
        startDate: addUtcDays(today, -5),
        endDate: addUtcDays(today, -2),
        status: "approved",
      });
    });

    // Public list hides currently on-loan / overdue tool
    const publicTools = await t.query(api.tools.listPublic, { todayUtc: today });
    expect(publicTools.map((x) => x.name)).not.toContain("Pressure Washer");

    // Booking future dates D+10..D+12 is blocked while overdue loan is still unreturned!
    await expect(
      carla.mutation(api.loans.request, {
        toolId: overdueToolId,
        startDate: addUtcDays(today, 10),
        endDate: addUtcDays(today, 12),
      })
    ).rejects.toThrow(/DATES_TAKEN/);

    // Lender marks overdue loan returned -> immediately unblocked & available again!
    await ben.mutation(api.loans.markReturned, { loanId: overdueLoanId });
    const publicAfterReturn = await t.query(api.tools.listPublic, { todayUtc: today });
    expect(publicAfterReturn.map((x) => x.name)).toContain("Pressure Washer");

    // Invalid todayUtc (>1 day away from server UTC) is rejected (R-09)
    await expect(
      t.query(api.tools.listPublic, { todayUtc: addUtcDays(today, 5) })
    ).rejects.toThrow(/INVALID_TODAY/);
  });
});
