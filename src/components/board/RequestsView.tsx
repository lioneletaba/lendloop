"use client";

import { useMutation, useQuery } from "convex/react";
import { Send } from "lucide-react";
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
import { TrustedBadge } from "../ui/TrustedBadge";

export function RequestsView() {
  const todayUtc = useTodayUtc();
  const live = useQuery(api.loans.listMyRequests, { todayUtc });
  // Deferring the reactive list makes every server update a React transition, which
  // is what lets <ViewTransition> morph a row from one section to another.
  const loans = useDeferredValue(live);
  const cancelLoan = useMutation(api.loans.cancel);
  const { notify } = useToast();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ id: string; message: string } | null>(null);

  async function cancel(loanId: Id<"loans">, toolName: string) {
    setBusyId(loanId);
    setFailure(null);
    try {
      await cancelLoan({ loanId });
      notify(`Your request for ${toolName} was cancelled.`);
    } catch (error) {
      setFailure({ id: loanId, message: describeError(error) });
    } finally {
      setBusyId(null);
    }
  }

  const header = (
    <PageHeader
      title="My Requests"
      lede="What you've asked to borrow, and where each request stands."
    />
  );

  if (loans === undefined) {
    return (
      <>
        {header}
        <RowSkeleton rows={4} label="Loading your requests" />
      </>
    );
  }

  if (loans.length === 0) {
    return (
      <>
        {header}
        <EmptyState
          mark={<Send aria-hidden="true" size={22} />}
          title="You haven't asked for anything yet"
          action={
            <Link href="/board" className="btn btn-primary">
              Browse All Tools
            </Link>
          }
        >
          Find a tool on the board, pick your dates and send a request. The owner answers, and the
          answer shows up here.
        </EmptyState>
      </>
    );
  }

  const groups = [
    {
      key: "active",
      title: "Active",
      hint: "Approved loans, upcoming or in your hands.",
      loans: loans.filter((loan) => loan.status === "approved"),
    },
    {
      key: "pending",
      title: "Pending",
      hint: "Waiting for the owner's answer.",
      loans: loans.filter((loan) => loan.status === "pending"),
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
          <section key={group.key} className="section" aria-labelledby={`requests-${group.key}`}>
            <h2 id={`requests-${group.key}`} className="section-title">
              {group.title} <span className="section-count tnum">{group.loans.length}</span>
              <span className="section-hint">{group.hint}</span>
            </h2>
            <ul className="row-list">
              {group.loans.map((loan) => {
                const status = toDisplayStatus(loan);
                const lender = firstName(loan.lenderName);
                let note: string | null = null;
                if (status === "overdue") {
                  const late = daysBetweenUtc(loan.endDate, todayUtc);
                  note = `Due back ${formatDay(loan.endDate)}, ${plural(late, "day")} ago. Return it, then ask ${lender} to mark it returned.`;
                } else if (status === "expired") {
                  note = `These dates passed before ${lender} answered. Cancel this one and send a new request with fresh dates.`;
                } else if (loan.status === "declined" && loan.statusReason === "tool_removed") {
                  note = "Declined automatically because this listing was taken off the board.";
                } else if (status === "approved" && loan.startDate > todayUtc) {
                  note = `Approved. Pick-up is ${formatDay(loan.startDate)}.`;
                }

                return (
                  <LoanCard
                    key={loan._id}
                    loanId={loan._id}
                    toolName={loan.toolName}
                    toolCategory={loan.toolCategory}
                    counterpart={
                      <>
                        <span>Lent by {loan.lenderName}</span>
                        {loan.lenderIsTrusted ? <TrustedBadge compact /> : null}
                      </>
                    }
                    startDate={loan.startDate}
                    endDate={loan.endDate}
                    status={status}
                    badges={
                      loan.statusReason === "tool_removed" ? (
                        <Flag tone="quiet">Listing removed</Flag>
                      ) : null
                    }
                    note={note}
                    actions={
                      loan.status === "pending" ? (
                        <ActionButton
                          label="Cancel Request"
                          busyLabel="Cancelling…"
                          variant="secondary"
                          busy={busyId === loan._id}
                          disabled={busyId !== null}
                          onAct={() => cancel(loan._id, loan.toolName)}
                          confirm={{ question: "Cancel this request?", yes: "Yes, Cancel", no: "Keep" }}
                        />
                      ) : null
                    }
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
