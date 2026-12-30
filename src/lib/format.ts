import { ConvexError } from "convex/values";

/* ───────────────────────── Categories and conditions ───────────────────────── */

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

export const CATEGORY_LABELS: Record<ToolCategory, string> = {
  power_tools: "Power tools",
  hand_tools: "Hand tools",
  garden: "Garden",
  kitchen: "Kitchen",
  camping: "Camping",
  cleaning: "Cleaning",
  other: "Other",
};

export function isToolCategory(value: string): value is ToolCategory {
  return (TOOL_CATEGORIES as readonly string[]).includes(value);
}

export const TOOL_CONDITIONS = ["new", "good", "fair", "worn"] as const;
export type ToolCondition = (typeof TOOL_CONDITIONS)[number];

export const CONDITION_LABELS: Record<ToolCondition, string> = {
  new: "Like new",
  good: "Good",
  fair: "Fair",
  worn: "Well used",
};

export const CONDITION_HINTS: Record<ToolCondition, string> = {
  new: "Barely used, nothing missing",
  good: "Works well, normal wear",
  fair: "Works, with a quirk or two",
  worn: "Does the job, looks its age",
};

/* ───────────────────────────── Loan status ───────────────────────────── */

export type LoanStatus = "pending" | "approved" | "declined" | "cancelled" | "returned";

/** What the pill shows: the stored status, or one of the two derived states. */
export type DisplayStatus = LoanStatus | "overdue" | "expired";

export const LOAN_STATUSES: readonly LoanStatus[] = [
  "pending",
  "approved",
  "declined",
  "cancelled",
  "returned",
];

export const STATUS_LABELS: Record<DisplayStatus, string> = {
  pending: "Pending",
  approved: "Approved",
  overdue: "Overdue",
  expired: "Expired",
  declined: "Declined",
  cancelled: "Cancelled",
  returned: "Returned",
};

export function toDisplayStatus(loan: {
  status: LoanStatus;
  isOverdue: boolean;
  isExpired: boolean;
}): DisplayStatus {
  if (loan.isOverdue) return "overdue";
  if (loan.isExpired) return "expired";
  return loan.status;
}

/* ───────────────────────────── Relative time ───────────────────────────── */

const relative = new Intl.RelativeTimeFormat("en", { numeric: "always", style: "long" });

const STEPS: Array<{ unit: Intl.RelativeTimeFormatUnit; ms: number }> = [
  { unit: "year", ms: 365 * 86_400_000 },
  { unit: "month", ms: 30 * 86_400_000 },
  { unit: "week", ms: 7 * 86_400_000 },
  { unit: "day", ms: 86_400_000 },
  { unit: "hour", ms: 3_600_000 },
  { unit: "minute", ms: 60_000 },
];

/** `formatRelativeTime(ts)` -> "just now", "3 minutes ago", "2 days ago", "in 4 hours". */
export function formatRelativeTime(timestampMs: number, nowMs: number = Date.now()): string {
  const delta = timestampMs - nowMs;
  const distance = Math.abs(delta);
  if (distance < 45_000) return "just now";
  for (const step of STEPS) {
    if (distance >= step.ms) {
      return relative.format(Math.round(delta / step.ms), step.unit);
    }
  }
  return relative.format(Math.round(delta / 60_000), "minute");
}

const absoluteTime = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
  timeZoneName: "short",
});

export function formatTimestamp(timestampMs: number): string {
  return absoluteTime.format(timestampMs);
}

/* ───────────────────────────── Automation activity ───────────────────────────── */

export type AutomationEventType =
  | "loan.requested"
  | "loan.approved"
  | "loan.declined"
  | "loan.cancelled"
  | "loan.returned"
  | "reminder.overdue"
  | "workflow.error"
  | "overdue.run_requested";

export type AutomationStatus = "pending" | "delivered" | "failed";

export interface ActivityEvent {
  _id: string;
  type: AutomationEventType;
  status: AutomationStatus;
  attempts: number;
  createdAt: number;
  deliveredAt?: number;
  seeded: boolean;
}

export const EVENT_TYPE_LABELS: Record<AutomationEventType, string> = {
  "loan.requested": "Request",
  "loan.approved": "Approval",
  "loan.declined": "Decline",
  "loan.cancelled": "Cancellation",
  "loan.returned": "Return",
  "reminder.overdue": "Overdue reminder",
  "workflow.error": "Workflow error",
  "overdue.run_requested": "Overdue check",
};

const IS_DEMO_MODE = process.env.NEXT_PUBLIC_DEMO_MODE === "true";

/**
 * One activity line. In local mode n8n delivers via Mailpit SMTP; in hosted demo mode
 * n8n Cloud records a logged mock notification, so labels reflect actual delivery.
 */
export function describeActivity(
  event: Pick<ActivityEvent, "type" | "status" | "attempts">
): { text: string; tone: "ok" | "wait" | "fail" } {
  if (event.type === "reminder.overdue") {
    if (event.status === "delivered") {
      return {
        text: IS_DEMO_MODE ? "Overdue reminder logged (n8n)" : "Overdue reminder sent",
        tone: "ok",
      };
    }
    if (event.status === "failed") return { text: "Overdue reminder failed", tone: "fail" };
    return {
      text: IS_DEMO_MODE ? "Overdue reminder logging" : "Overdue reminder being sent",
      tone: "wait",
    };
  }
  if (event.type === "overdue.run_requested") {
    if (event.status === "delivered") return { text: "Overdue check started (n8n)", tone: "ok" };
    if (event.status === "failed") return { text: "Overdue check could not start", tone: "fail" };
    return { text: "Overdue check requested", tone: "wait" };
  }
  if (event.type === "workflow.error") {
    return { text: "Workflow error reported by n8n", tone: "fail" };
  }
  if (event.status === "delivered") {
    return {
      text: IS_DEMO_MODE ? "Notification logged (n8n)" : "Notification queued (n8n)",
      tone: "ok",
    };
  }
  if (event.status === "failed") {
    const tries = event.attempts === 1 ? "1 try" : `${event.attempts} tries`;
    return { text: `Notification failed after ${tries}`, tone: "fail" };
  }
  return {
    text: event.attempts > 0 ? "Notification retrying" : "Notification sending",
    tone: "wait",
  };
}

/** The moment an activity line refers to: delivery when there is one, else creation. */
export function activityTimestamp(event: Pick<ActivityEvent, "createdAt" | "deliveredAt">): number {
  return event.deliveredAt ?? event.createdAt;
}

/* ───────────────────────────── Errors ───────────────────────────── */

const ERROR_MESSAGES: Record<string, string> = {
  OWN_TOOL: "This is your own tool, so there is nothing to request.",
  INVALID_DATES:
    "Those dates won't work. Start today or later, and return within 30 days of the start.",
  DATES_TAKEN: "Those dates overlap a loan that is already approved. Try different dates.",
  TOOL_OVERDUE:
    "This tool is currently overdue on another loan and cannot be booked until it is returned.",
  ALREADY_REQUESTED:
    "You already have a pending request for this tool. Wait for the owner to respond or cancel it first.",
  REQUEST_EXPIRED:
    "The dates on this request have passed, so it can no longer be approved. You can still decline it.",
  TOO_SOON: "An overdue check ran less than a minute ago. Give it a moment, then try again.",
  FORBIDDEN: "You don't have permission to do that.",
  NOT_FOUND: "That item is no longer here. It may have been removed.",
  INVALID_STATE: "This request was already handled, so nothing changed.",
  UNAUTHENTICATED: "Your session has ended. Sign in again to continue.",
  USER_NOT_SYNCED: "Your account is still being set up. Try again in a moment.",
  INVALID_TODAY: "Your device's date looks off. Check the clock, then reload the page.",
  INVALID_TOOL_NAME: "Give the tool a name between 2 and 60 characters.",
  INVALID_TOOL_DESCRIPTION: "Keep the description to 280 characters or fewer.",
  EMAIL_CLAIM_MISSING:
    "Your sign-in didn't include an email address, so your account can't be set up yet.",
};

const FALLBACK_ERROR = "That didn't go through. Check your connection and try again.";

/** The stable `ConvexError` code thrown by a Convex function, when there is one. */
export function getErrorCode(error: unknown): string | null {
  if (error instanceof ConvexError && typeof error.data === "string") {
    return error.data;
  }
  return null;
}

/** A sentence a neighbor can act on, for any error a Convex call may throw. */
export function describeError(error: unknown): string {
  const code = getErrorCode(error);
  return (code && ERROR_MESSAGES[code]) || FALLBACK_ERROR;
}

export function describeErrorCode(code: string | null | undefined): string {
  return (code && ERROR_MESSAGES[code]) || FALLBACK_ERROR;
}

/* ───────────────────────────── Small helpers ───────────────────────────── */

export function plural(count: number, one: string, many: string = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

export function firstName(fullName: string): string {
  return fullName.trim().split(/\s+/)[0] || fullName;
}

export function initials(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0][0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1][0] ?? "") : "";
  return (first + last).toUpperCase();
}
