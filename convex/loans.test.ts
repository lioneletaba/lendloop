/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api } from "./_generated/api";
import { addUtcDays, toUtcDateString } from "./lib/dates";
import { deriveToolAvailability } from "./lib/loanRules";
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

    // Control chars in tool name are rejected (header-injection guard)
    await expect(
      ben.mutation(api.tools.create, {
        name: "Drill\r\nBcc: evil@example.com",
        category: "power_tools",
        condition: "good",
        description: "Bad name",
      })
    ).rejects.toThrow(/INVALID_TOOL_NAME/);

    // Inclusive 30-day boundary succeeds; 31 days fails
    const exact30 = await ana.mutation(api.loans.request, {
      toolId,
      startDate: addUtcDays(today, 10),
      endDate: addUtcDays(today, 40),
    });
    // Duplicate pending request by same borrower on same tool is rejected
    await expect(
      ana.mutation(api.loans.request, {
        toolId,
        startDate: addUtcDays(today, 12),
        endDate: addUtcDays(today, 14),
      })
    ).rejects.toThrow(/ALREADY_REQUESTED/);
    await ana.mutation(api.loans.cancel, { loanId: exact30 });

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
    // INVALID_STATE guards on non-pending / non-approved transitions
    await expect(ben.mutation(api.loans.approve, { loanId: req1 })).rejects.toThrow(
      /INVALID_STATE/
    );
    await expect(ana.mutation(api.loans.cancel, { loanId: req1 })).rejects.toThrow(
      /INVALID_STATE/
    );
    await expect(ben.mutation(api.loans.markReturned, { loanId: req2 })).rejects.toThrow(
      /INVALID_STATE/
    );
    await ben.mutation(api.loans.decline, { loanId: req2 });
    await expect(ben.mutation(api.loans.decline, { loanId: req2 })).rejects.toThrow(
      /INVALID_STATE/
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

    // Overdue loan returns onLoanUntil: undefined so UI shows "until it is returned" (not a past date)
    expect(
      deriveToolAvailability(
        [{ startDate: addUtcDays(today, -5), endDate: addUtcDays(today, -2), status: "approved" }],
        today
      )
    ).toEqual({ availability: "on_loan", onLoanUntil: undefined });

    // Public list hides currently on-loan / overdue tool
    const publicTools = await t.query(api.tools.listPublic, { todayUtc: today });
    expect(publicTools.map((x) => x.name)).not.toContain("Pressure Washer");

    // Booking future dates D+10..D+12 is blocked with TOOL_OVERDUE while overdue loan is unreturned!
    await expect(
      carla.mutation(api.loans.request, {
        toolId: overdueToolId,
        startDate: addUtcDays(today, 10),
        endDate: addUtcDays(today, 12),
      })
    ).rejects.toThrow(/TOOL_OVERDUE/);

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
