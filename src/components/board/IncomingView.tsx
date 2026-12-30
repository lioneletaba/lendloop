"use client";

import { useMutation, useQuery } from "convex/react";
import { Inbox } from "lucide-react";
import Link from "next/link";
import { useDeferredValue, useState } from "react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { daysBetweenUtc, formatDay } from "@/lib/dates";
import { describeError, firstName, plural, toDisplayStatus } from "@/lib/format";
import { useTodayUtc } from "@/lib/hooks";
import { ActionButton, Flag, LoanCard } from "../LoanCard";
import { EmptyState, ErrorNote, PageHeader, RowSkeleton } from "../ui/Feedback";
import { useToast } from "../ui/Toast";

type Action = "approve" | "decline" | "return";

export function IncomingView() {
  const todayUtc = useTodayUtc();
  const live = useQuery(api.loans.listIncoming, { todayUtc });
  // Deferred so approve, decline and return re-sort the sections inside a transition
  // and each row morphs to its new place (see LoanCard).
  const loans = useDeferredValue(live);
  const approveLoan = useMutation(api.loans.approve);
  const declineLoan = useMutation(api.loans.decline);
  const markReturned = useMutation(api.loans.markReturned);
  const { notify } = useToast();
  const [busy, setBusy] = useState<{ id: string; action: Action } | null>(null);
  const [failure, setFailure] = useState<{ id: string; message: string } | null>(null);

  async function act(action: Action, loanId: Id<"loans">, toolName: string, borrowerName: string) {
    setBusy({ id: loanId, action });
    setFailure(null);
    const borrower = firstName(borrowerName);
    try {
      if (action === "approve") {
        await approveLoan({ loanId });
        notify(`Approved. ${borrower} will be notified about ${toolName}.`);
      } else if (action === "decline") {
        await declineLoan({ loanId });
        notify(`Declined. ${borrower} will be notified.`);
      } else {
        await markReturned({ loanId });
        notify(`${toolName} is back on the shelf.`);
      }
    } catch (error) {
      setFailure({ id: loanId, message: describeError(error) });
    } finally {
      setBusy(null);
    }
  }

  const header = (
    <PageHeader
      title="Incoming"
      lede="Requests for your tools. You approve, decline and mark returns."
    />
  );

  if (loans === undefined) {
    return (
      <>
        {header}
        <RowSkeleton rows={4} label="Loading incoming requests" />
      </>
    );
  }

  if (loans.length === 0) {
    return (
      <>
        {header}
        <EmptyState
          mark={<Inbox aria-hidden="true" size={22} />}
          title="No requests yet"
          action={
            <Link href="/board/listings" className="btn btn-secondary">
              Go to My Listings
            </Link>
          }
        >
          When a neighbor asks for one of your tools, the request lands here and you get a
          notification. Listing a tool is what makes that possible.
        </EmptyState>
      </>
    );
  }

  const groups = [
    {
      key: "pending",
      title: "Needs Your Answer",
      hint: "Nothing is booked until you approve.",
      // Requests that can still be approved come before expired ones.
      loans: loans
        .filter((loan) => loan.status === "pending")
        .sort((a, b) => Number(a.isExpired) - Number(b.isExpired)),
    },
    {
      key: "out",
      title: "Out on Loan",
      hint: "Approved loans, upcoming or with the borrower.",
      loans: loans
        .filter((loan) => loan.status === "approved")
        .sort((a, b) => Number(b.isOverdue) - Number(a.isOverdue)),
    },
    {
      key: "past",
      title: "Past",
      hint: "Returned, declined and cancelled.",
      loans: loans.filter(
        (loan) =>
          loan.status === "returned" || loan.status === "declined" || loan.status === "cancelled"
      ),
    },
  ];

  return (
    <>
      {header}
      {groups.map((group) =>
        group.loans.length === 0 ? null : (
          <section key={group.key} className="section" aria-labelledby={`incoming-${group.key}`}>
            <h2 id={`incoming-${group.key}`} className="section-title">
              {group.title} <span className="section-count tnum">{group.loans.length}</span>
              <span className="section-hint">{group.hint}</span>
            </h2>
            <ul className="row-list">
              {group.loans.map((loan) => {
                const status = toDisplayStatus(loan);
                const borrower = firstName(loan.borrowerName);
                const isBusy = (action: Action) =>
                  busy?.id === loan._id && busy.action === action;
                const anyBusy = busy !== null;

                let note: string | null = null;
                if (status === "expired") {
                  note =
                    "The requested dates have passed, so this can no longer be approved. Decline it to clear it.";
                } else if (loan.hasConflict) {
                  note =
                    "These dates overlap a loan you already approved for this tool. Approving will be refused until that loan is returned or the dates change.";
                } else if (status === "overdue") {
                  const late = daysBetweenUtc(loan.endDate, todayUtc);
                  note = `Was due ${formatDay(loan.endDate)}, ${plural(late, "day")} ago. ${borrower} gets a daily overdue reminder until you mark it returned.`;
                } else if (loan.status === "declined" && loan.statusReason === "tool_removed") {
                  note = "Declined automatically when the listing was removed.";
                }

                let actions = null;
                if (loan.status === "pending") {
                  actions = (
                    <>
                      {loan.isExpired ? null : (
                        <ActionButton
                          label="Approve"
                          busyLabel="Approving…"
                          variant={loan.hasConflict ? "secondary" : "primary"}
                          busy={isBusy("approve")}
                          disabled={anyBusy}
                          onAct={() => act("approve", loan._id, loan.toolName, loan.borrowerName)}
                        />
                      )}
                      <ActionButton
                        label="Decline"
                        busyLabel="Declining…"
                        variant="secondary"
                        busy={isBusy("decline")}
                        disabled={anyBusy}
                        onAct={() => act("decline", loan._id, loan.toolName, loan.borrowerName)}
                        confirm={{
                          question: `Decline ${borrower}'s request?`,
                          yes: "Yes, Decline",
                          no: "Keep",
                        }}
                      />
                    </>
                  );
                } else if (loan.status === "approved") {
                  actions = (
                    <ActionButton
                      label="Mark Returned"
                      busyLabel="Saving…"
                      variant={loan.isOverdue ? "primary" : "secondary"}
                      busy={isBusy("return")}
                      disabled={anyBusy}
                      onAct={() => act("return", loan._id, loan.toolName, loan.borrowerName)}
                    />
                  );
                }

                return (
                  <LoanCard
                    key={loan._id}
                    loanId={loan._id}
                    toolName={loan.toolName}
                    toolCategory={loan.toolCategory}
                    counterpart={<span>Requested by {loan.borrowerName}</span>}
                    startDate={loan.startDate}
                    endDate={loan.endDate}
                    status={status}
                    badges={
                      <>
                        {loan.hasConflict ? <Flag tone="warn">Dates conflict</Flag> : null}
                        {loan.statusReason === "tool_removed" ? (
                          <Flag tone="quiet">Listing removed</Flag>
                        ) : null}
                      </>
                    }
                    note={note}
                    actions={actions}
                    error={
                      failure?.id === loan._id ? <ErrorNote>{failure.message}</ErrorNote> : null
                    }
                    activity={loan.activity}
                  />
                );
              })}
            </ul>
          </section>
        )
      )}
    </>
  );
}
