import { ConvexError } from "convex/values";
import { daysBetween, isValidIsoDate } from "./dates";

export const MAX_LOAN_DAYS = 30;
export const MAX_LIST_ROWS = 200;

export const TOOL_CATEGORIES = [
  "power_tools",
  "hand_tools",
  "garden",
  "kitchen",
  "camping",
  "cleaning",
  "other",
] as const;

export type ToolCategory = (typeof TOOL_CATEGORIES)[number];

export const TOOL_CONDITIONS = ["new", "good", "fair", "worn"] as const;
export type ToolCondition = (typeof TOOL_CONDITIONS)[number];

export type LoanStatus = "pending" | "approved" | "declined" | "cancelled" | "returned";

export interface LoanDateLike {
  status: LoanStatus;
  startDate: string;
  endDate: string;
}

export function isLoanOverdue(
  loan: Pick<LoanDateLike, "status" | "endDate">,
  todayUtc: string
): boolean {
  return loan.status === "approved" && todayUtc > loan.endDate;
}

export function isRequestExpired(
  loan: Pick<LoanDateLike, "status" | "endDate">,
  todayUtc: string
): boolean {
  return loan.status === "pending" && todayUtc > loan.endDate;
}

export function rangesOverlap(
  aStart: string,
  aEnd: string,
  bStart: string,
  bEnd: string
): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

/**
 * Approved non-overdue loans block [startDate, endDate].
 * Approved overdue loans block [startDate, +infinity) until the lender marks returned (R-13).
 */
export function loanBlocksDateRange(
  approvedLoan: LoanDateLike,
  reqStart: string,
  reqEnd: string,
  todayUtc: string
): boolean {
  if (approvedLoan.status !== "approved") return false;
  if (isLoanOverdue(approvedLoan, todayUtc)) {
    return reqEnd >= approvedLoan.startDate;
  }
  return rangesOverlap(approvedLoan.startDate, approvedLoan.endDate, reqStart, reqEnd);
}

export function validateBorrowDates(
  startDate: string,
  endDate: string,
  todayUtc: string
): void {
  if (!isValidIsoDate(startDate) || !isValidIsoDate(endDate)) {
    throw new ConvexError("INVALID_DATES");
  }
  if (startDate < todayUtc || endDate < startDate) {
    throw new ConvexError("INVALID_DATES");
  }
  if (daysBetween(startDate, endDate) > MAX_LOAN_DAYS) {
    throw new ConvexError("INVALID_DATES");
  }
}

export function deriveToolAvailability(
  approvedLoans: LoanDateLike[],
  todayUtc: string
): { availability: "available" | "on_loan"; onLoanUntil?: string } {
  const active = approvedLoans
    .filter((l) => l.status === "approved" && l.startDate <= todayUtc)
    .sort((a, b) => a.endDate.localeCompare(b.endDate));

  if (active.length > 0) {
    const hasOverdue = active.some((l) => l.endDate < todayUtc);
    return {
      availability: "on_loan",
      onLoanUntil: hasOverdue ? undefined : active[0].endDate,
    };
  }
  return { availability: "available" };
}

const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;

export function validateToolName(raw: string): string {
  const name = raw.trim();
  if (name.length < 2 || name.length > 60 || CONTROL_CHAR_RE.test(name)) {
    throw new ConvexError("INVALID_TOOL_NAME");
  }
  return name;
}

export function validateToolDescription(raw: string): string {
  const description = raw.trim();
  if (description.length > 280) {
    throw new ConvexError("INVALID_TOOL_DESCRIPTION");
  }
  return description;
}
