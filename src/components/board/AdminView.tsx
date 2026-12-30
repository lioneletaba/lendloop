"use client";

import { useMutation, useQuery } from "convex/react";
import { Check, Clock, Play, ShieldCheck, Trash, TriangleExclamationPoint } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useId, useState } from "react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { formatDay, formatDayRange } from "@/lib/dates";
import {
  activityTimestamp,
  type AutomationEventType,
  type AutomationStatus,
  CATEGORY_LABELS,
  describeActivity,
  describeError,
  EVENT_TYPE_LABELS,
  getErrorCode,
  LOAN_STATUSES,
  type LoanStatus,
  plural,
  STATUS_LABELS,
  toDisplayStatus,
} from "@/lib/format";
import { useDialogState, useHashChoice, useLastDefined, useNow, useTodayUtc } from "@/lib/hooks";
import { runViewTransition } from "@/lib/motion";
import { RelativeTime } from "../ActivityTimeline";
import { ConfirmRemoveDialog, type RemovableTool } from "../ConfirmRemoveDialog";
import { Flag } from "../LoanCard";
import { EmptyState, ErrorNote, PageHeader, RowSkeleton, Spinner } from "../ui/Feedback";
import { StatusPill } from "../ui/StatusPill";
import { useToast } from "../ui/Toast";
import { TrustedBadge } from "../ui/TrustedBadge";
import { useMe } from "./BoardShell";

const SECTIONS = ["loans", "listings", "lenders", "automation"] as const;
type Section = (typeof SECTIONS)[number];

const SECTION_LABELS: Record<Section, string> = {
  loans: "All Loans",
  listings: "Listings",
  lenders: "Lenders",
  automation: "Automation Health",
};

export function AdminView() {
  const me = useMe();
  const [section, setSection] = useHashChoice<Section>(SECTIONS, "loans");

  // UX guard only. Every admin query and mutation runs `requireAdmin` on the server,
  // so nothing below is mounted, and nothing is fetched, for a non-admin.
  if (me.role !== "admin") {
    return (
      <div className="notice-panel">
        <p className="notice-code tnum">403</p>
        <h1 className="page-title">Admins only</h1>
        <p className="page-lede">
          This page is for neighborhood admins. Your account can browse, lend and borrow as usual.
        </p>
        <div className="notice-actions">
          <Link href="/board" className="btn btn-primary">
            Back to All Tools
          </Link>
        </div>
      </div>
    );
  }

  return (
    <>
      <PageHeader
        title="Admin"
        lede="Every loan, every listing, the Trusted Lender badge and the health of the n8n automation."
      />

      <div className="chip-bar" role="group" aria-label="Admin sections">
        {SECTIONS.map((key) => {
          const active = key === section;
          return (
            <button
              key={key}
              type="button"
              className="chip"
              aria-pressed={active}
              onClick={() => {
                if (!active) runViewTransition(() => setSection(key));
              }}
            >
              {active ? <span className="chip-indicator" aria-hidden="true" /> : null}
              <span>{SECTION_LABELS[key]}</span>
            </button>
          );
        })}
      </div>

      <div className="admin-section">
        {section === "loans" ? <AdminLoans /> : null}
        {section === "listings" ? <AdminListings /> : null}
        {section === "lenders" ? <AdminLenders /> : null}
        {section === "automation" ? <AdminAutomation /> : null}
      </div>
    </>
  );
}

/* ───────────────────────────── All loans ───────────────────────────── */

function AdminLoans() {
  const todayUtc = useTodayUtc();
  const [status, setStatus] = useState<LoanStatus | "all">("all");
  const filterId = useId();
  const live = useQuery(
    api.loans.listAll,
    status === "all" ? { todayUtc } : { todayUtc, status }
  );
  const { data: loans, isStale } = useLastDefined(live);

  return (
    <section aria-labelledby="admin-loans-title">
      <div className="section-bar">
        <h2 id="admin-loans-title" className="section-title">
          All Loans
          {loans ? <span className="section-count tnum">{loans.length}</span> : null}
        </h2>
        <div className="inline-field">
          <label htmlFor={filterId} className="field-label">
            Status
          </label>
          <select
            id={filterId}
            name="status"
            className="input select input-sm"
            value={status}
            onChange={(event) => setStatus(event.target.value as LoanStatus | "all")}
          >
            <option value="all">All statuses</option>
            {LOAN_STATUSES.map((value) => (
              <option key={value} value={value}>
                {STATUS_LABELS[value]}
              </option>
            ))}
          </select>
        </div>
      </div>

      {loans === undefined ? (
        <RowSkeleton rows={6} label="Loading loans" />
      ) : loans.length === 0 ? (
        <EmptyState title={status === "all" ? "No loans yet" : `No ${STATUS_LABELS[status].toLowerCase()} loans`}>
          {status === "all"
            ? "Loans appear here as soon as a neighbor sends a first request."
            : "Nothing matches this status right now. Try another one."}
        </EmptyState>
      ) : (
        <div
          className="table-wrap"
          role="region"
          aria-label="All loans"
          tabIndex={0}
          aria-busy={isStale}
          data-stale={isStale || undefined}
        >
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Tool</th>
                <th scope="col">Lender</th>
                <th scope="col">Borrower</th>
                <th scope="col">Dates</th>
                <th scope="col">Status</th>
                <th scope="col">Latest activity</th>
              </tr>
            </thead>
            <tbody>
              {loans.map((loan) => {
                const latest = loan.activity[0];
                return (
                  <tr key={loan._id}>
                    <th scope="row">
                      <span className="cell-strong">{loan.toolName}</span>
                      <span className="cell-sub">{CATEGORY_LABELS[loan.toolCategory]}</span>
                    </th>
                    <td>{loan.lenderName}</td>
                    <td>{loan.borrowerName}</td>
                    <td className="tnum nowrap">{formatDayRange(loan.startDate, loan.endDate)}</td>
                    <td>
                      <span className="cell-pills">
                        <StatusPill status={toDisplayStatus(loan)} />
                        {loan.statusReason === "tool_removed" ? (
                          <Flag tone="quiet">Listing removed</Flag>
                        ) : !loan.toolIsActive ? (
                          <Flag tone="quiet">Listing since removed</Flag>
                        ) : null}
                      </span>
                    </td>
                    <td>
                      {latest ? (
                        <span className="cell-activity" data-tone={describeActivity(latest).tone}>
                          <span>{describeActivity(latest).text}</span>
                          <span className="cell-sub">
                            <RelativeTime at={activityTimestamp(latest)} />
                            {latest.seeded ? <span className="tag-quiet">demo history</span> : null}
                          </span>
                        </span>
                      ) : (
                        <span className="cell-sub">No automation events</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/* ───────────────────────────── Listings moderation ───────────────────────────── */

function AdminListings() {
  const todayUtc = useTodayUtc();
  const tools = useQuery(api.tools.listCatalog, { todayUtc });
  const removal = useDialogState<RemovableTool>();

  return (
    <section aria-labelledby="admin-listings-title">
      <div className="section-bar">
        <h2 id="admin-listings-title" className="section-title">
          Active Listings
          {tools ? <span className="section-count tnum">{tools.length}</span> : null}
        </h2>
        <p className="section-hint">
          Removing a listing declines its pending requests and is recorded as an admin action.
        </p>
      </div>

      {tools === undefined ? (
        <RowSkeleton rows={6} label="Loading listings" />
      ) : tools.length === 0 ? (
        <EmptyState title="No active listings">
          Nobody has a tool on the board right now, so there is nothing to moderate.
        </EmptyState>
      ) : (
        <div className="table-wrap" role="region" aria-label="Active listings" tabIndex={0}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Tool</th>
                <th scope="col">Lender</th>
                <th scope="col">Availability</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {tools.map((tool) => (
                <tr key={tool._id}>
                  <th scope="row">
                    <span className="cell-strong">{tool.name}</span>
                    <span className="cell-sub">{CATEGORY_LABELS[tool.category]}</span>
                  </th>
                  <td>
                    <span className="cell-pills">
                      {tool.ownerName}
                      {tool.isMine ? <Flag tone="quiet">You</Flag> : null}
                      {tool.ownerIsTrustedLender ? <TrustedBadge compact /> : null}
                    </span>
                  </td>
                  <td>
                    {tool.availability === "available" ? (
                      <span className="pill" data-status="available">
                        <Check aria-hidden="true" size={13} />
                        Available
                      </span>
                    ) : (
                      <span className="pill tnum" data-status="on-loan">
                        <Clock aria-hidden="true" size={13} />
                        On loan until{" "}
                        {tool.onLoanUntil ? formatDay(tool.onLoanUntil) : "it is returned"}
                      </span>
                    )}
                  </td>
                  <td className="cell-actions">
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      onClick={() =>
                        removal.show({ _id: tool._id, name: tool.name, ownerName: tool.ownerName })
                      }
                    >
                      <Trash aria-hidden="true" size={14} />
                      Remove Listing<span className="sr-only">: {tool.name}</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <ConfirmRemoveDialog
        open={removal.open}
        formKey={removal.seq}
        tool={removal.payload}
        capacity="admin"
        onClose={removal.hide}
      />
    </section>
  );
}

/* ───────────────────────────── Lenders and trusted badges ───────────────────────────── */

function AdminLenders() {
  const lenders = useQuery(api.users.listLenders, {});
  const setTrusted = useMutation(api.users.setTrustedLender);
  const { notify } = useToast();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ id: string; message: string } | null>(null);

  async function toggle(userId: Id<"users">, name: string, trusted: boolean) {
    setBusyId(userId);
    setFailure(null);
    try {
      await setTrusted({ userId, trusted });
      notify(trusted ? `${name} is now a Trusted Lender.` : `${name}'s Trusted Lender badge was removed.`);
    } catch (error) {
      setFailure({ id: userId, message: describeError(error) });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section aria-labelledby="admin-lenders-title">
      <div className="section-bar">
        <h2 id="admin-lenders-title" className="section-title">
          Lenders and Trusted Badges
          {lenders ? <span className="section-count tnum">{lenders.length}</span> : null}
        </h2>
        <p className="section-hint">
          The badge shows next to a lender&rsquo;s name on the board. Each change records who made
          it and when.
        </p>
      </div>

      {lenders === undefined ? (
        <RowSkeleton rows={5} label="Loading lenders" />
      ) : lenders.length === 0 ? (
        <EmptyState title="No members yet">People appear here after their first sign-in.</EmptyState>
      ) : (
        <div className="table-wrap" role="region" aria-label="Lenders" tabIndex={0}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col" className="num">
                  Active tools
                </th>
                <th scope="col">Badge</th>
                <th scope="col">Last change</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {lenders.map((lender) => (
                <tr key={lender._id}>
                  <th scope="row">
                    <span className="cell-strong">{lender.name}</span>
                  </th>
                  <td className="num tnum">{lender.toolCount}</td>
                  <td>
                    {lender.isTrustedLender ? (
                      <TrustedBadge />
                    ) : (
                      <span className="cell-sub">Not trusted</span>
                    )}
                  </td>
                  <td>
                    {lender.trustedSetAt ? (
                      <span className="cell-sub">
                        {lender.isTrustedLender ? "Set" : "Removed"} by{" "}
                        {lender.trustedSetByName ?? "an admin"}
                        <span className="meta-sep" aria-hidden="true" />
                        <RelativeTime at={lender.trustedSetAt} />
                      </span>
                    ) : (
                      <span className="cell-sub">Never changed</span>
                    )}
                    {failure?.id === lender._id ? <ErrorNote>{failure.message}</ErrorNote> : null}
                  </td>
                  <td className="cell-actions">
                    <button
                      type="button"
                      className={`btn btn-sm ${lender.isTrustedLender ? "btn-secondary" : "btn-primary"}`}
                      disabled={busyId !== null}
                      onClick={() => toggle(lender._id, lender.name, !lender.isTrustedLender)}
                    >
                      {busyId === lender._id ? (
                        <Spinner size={14} />
                      ) : lender.isTrustedLender ? null : (
                        <ShieldCheck aria-hidden="true" size={14} />
                      )}
                      {lender.isTrustedLender ? "Remove Badge" : "Mark as Trusted"}
                      <span className="sr-only">: {lender.name}</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/* ───────────────────────────── Automation health ───────────────────────────── */

const RUN_THROTTLE_MS = 60_000;

interface HealthEvent {
  _id: string;
  idempotencyKey: string;
  type: AutomationEventType;
  status: AutomationStatus;
  attempts: number;
  lastError?: string;
  createdAt: number;
  deliveredAt?: number;
  seeded: boolean;
}

function AdminAutomation() {
  const todayUtc = useTodayUtc();
  const health = useQuery(api.automation.listHealth, { todayUtc });
  const requestRun = useMutation(api.automation.requestOverdueRun);
  const { notify } = useToast();
  const now = useNow(1_000);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  const [localCooldownUntil, setLocalCooldownUntil] = useState(0);

  // The server allows one run in any 60 s. The last run is in the ledger, so the
  // button can count down instead of letting an admin click into TOO_SOON.
  const lastRunAt =
    health?.recentEvents.find((event) => event.type === "overdue.run_requested")?.createdAt ?? 0;
  const cooldownUntil = Math.max(lastRunAt + RUN_THROTTLE_MS, localCooldownUntil);
  const secondsLeft = Math.max(0, Math.ceil((cooldownUntil - now) / 1000));
  const coolingDown = secondsLeft > 0;

  async function run() {
    setBusy(true);
    setMessage(null);
    try {
      await requestRun({});
      notify("Overdue check requested. n8n sends any reminder that is due.");
      setMessage({
        tone: "info",
        text: "Check requested. New reminders appear in the ledger below as n8n reports back.",
      });
    } catch (error) {
      if (getErrorCode(error) === "TOO_SOON") {
        // Clock skew or another admin got there first: hold the button briefly.
        setLocalCooldownUntil(Date.now() + 20_000);
        setMessage({
          tone: "info",
          text: "A check ran less than a minute ago, so this one was skipped. Nothing was missed: one run covers every overdue loan.",
        });
      } else {
        setMessage({ tone: "error", text: describeError(error) });
      }
    } finally {
      setBusy(false);
    }
  }

  if (health === undefined) {
    return (
      <section aria-labelledby="admin-automation-title">
        <h2 id="admin-automation-title" className="section-title">
          Automation Health
        </h2>
        <RowSkeleton rows={5} label="Loading automation health" />
      </section>
    );
  }

  const allReminded =
    !health.overdueTruncated && health.overdueNow > 0 && health.remindedToday >= health.overdueNow;
  // Workflow errors are stored as failed rows too; they get their own list below.
  const failedDeliveries = health.failedEvents.filter((event) => event.type !== "workflow.error");

  return (
    <section aria-labelledby="admin-automation-title">
      <div className="section-bar">
        <h2 id="admin-automation-title" className="section-title">
          Automation Health
        </h2>
        <p className="section-hint">
          {process.env.NEXT_PUBLIC_DEMO_MODE === "true"
            ? "n8n checks for overdue loans daily at 09:00 UTC and logs one mock reminder per overdue borrower per day (local Docker sends Mailpit emails)."
            : "n8n checks for overdue loans every day at 09:00 UTC and notifies each borrower once per day."}
        </p>
      </div>

      <div className="health">
        <dl className="health-stats">
          <div className="health-stat" data-tone={health.overdueNow > 0 ? "warn" : "ok"}>
            <dt>Overdue now</dt>
            <dd className="tnum">
              {health.overdueNow}
              {health.overdueTruncated ? "+" : ""}
            </dd>
          </div>
          <div className="health-stat" data-tone={allReminded || health.overdueNow === 0 ? "ok" : "wait"}>
            <dt>Reminded today</dt>
            <dd className="tnum">
              {health.remindedToday}
              <span className="health-of">
                {" "}
                of {health.overdueNow}
                {health.overdueTruncated ? "+" : ""}
              </span>
            </dd>
          </div>
          <div className="health-stat" data-tone={failedDeliveries.length > 0 ? "fail" : "ok"}>
            <dt>Failed deliveries</dt>
            <dd className="tnum">{failedDeliveries.length}</dd>
          </div>
          <div className="health-stat" data-tone={health.stuckEvents.length > 0 ? "warn" : "ok"}>
            <dt>Stuck over 15 min</dt>
            <dd className="tnum">{health.stuckEvents.length}</dd>
          </div>
        </dl>

        <div className="health-run">
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || coolingDown}
            onClick={run}
          >
            {busy ? <Spinner /> : <Play aria-hidden="true" size={15} />}
            {busy ? "Requesting…" : "Run Overdue Check Now"}
          </button>
          <p className="health-run-note tnum" aria-live="polite">
            {coolingDown
              ? `Available again in ${secondsLeft} s. One run is allowed per minute.`
              : "Sends a signed request to n8n. Loans already reminded today are skipped."}
          </p>
          {message ? (
            message.tone === "error" ? (
              <ErrorNote>{message.text}</ErrorNote>
            ) : (
              <p className="info-note" role="status">
                {message.text}
              </p>
            )
          ) : null}
        </div>
      </div>

      <EventList
        title="Failed Deliveries"
        events={failedDeliveries}
        empty="No failed deliveries. Every notification Convex sent was accepted by n8n."
      />
      <EventList
        title="Stuck Events"
        events={health.stuckEvents}
        empty="Nothing has been pending for more than 15 minutes."
      />
      <EventList
        title="Workflow Errors"
        events={health.workflowErrors}
        empty="n8n has reported no workflow errors."
      />
      <EventList
        title="Recent Events"
        events={health.recentEvents}
        empty="No automation events yet. They appear as soon as a loan is requested."
      />
    </section>
  );
}

const EVENT_STATUS_LABELS: Record<AutomationStatus, string> = {
  delivered: "Delivered",
  pending: "Pending",
  failed: "Failed",
};

function EventStatus({ status }: { status: AutomationStatus }): ReactNode {
  const Icon = status === "delivered" ? Check : status === "failed" ? TriangleExclamationPoint : Clock;
  return (
    <span className="event-status" data-status={status}>
      <Icon aria-hidden="true" size={13} />
      {EVENT_STATUS_LABELS[status]}
    </span>
  );
}

function EventList({
  title,
  events,
  empty,
}: {
  title: string;
  events: readonly HealthEvent[];
  empty: string;
}) {
  const headingId = useId();
  return (
    <section className="event-block" aria-labelledby={headingId}>
      <h3 id={headingId} className="subsection-title">
        {title} <span className="section-count tnum">{events.length}</span>
      </h3>
      {events.length === 0 ? (
        <p className="quiet-line">{empty}</p>
      ) : (
        <ul className="event-list">
          {events.map((event) => (
            <li key={event._id} className="event-row">
              <div className="event-head">
                <span className="cell-strong">{EVENT_TYPE_LABELS[event.type]}</span>
                <EventStatus status={event.status} />
                <span className="cell-sub tnum">{plural(event.attempts, "attempt")}</span>
                <span className="cell-sub">
                  <RelativeTime at={activityTimestamp(event)} />
                </span>
                {event.seeded ? <span className="tag-quiet">demo history</span> : null}
              </div>
              <code className="event-key">{event.idempotencyKey}</code>
              {event.lastError ? <p className="event-error">{event.lastError}</p> : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
