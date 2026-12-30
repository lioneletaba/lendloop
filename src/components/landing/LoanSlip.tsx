"use client";

import { useEffect, useState } from "react";
import { addDaysUtc, formatDayRange, formatLoanLength } from "@/lib/dates";
import { type DisplayStatus } from "@/lib/format";
import { prefersReducedMotion } from "@/lib/motion";
import { CategoryIcon } from "../ui/CategoryIcon";
import { StatusPill } from "../ui/StatusPill";

const STAGES: Array<{ status: DisplayStatus; lines: Array<{ kind: string; text: string }> }> = [
  {
    status: "pending",
    lines: [{ kind: "Request", text: "Owner notified" }],
  },
  {
    status: "approved",
    lines: [
      { kind: "Approval", text: "Borrower notified" },
      { kind: "Request", text: "Owner notified" },
    ],
  },
  {
    status: "returned",
    lines: [
      { kind: "Return", text: "Borrower notified" },
      { kind: "Approval", text: "Borrower notified" },
      { kind: "Request", text: "Owner notified" },
    ],
  },
];

const STEP_MS = 2_600;

/**
 * An illustrative loan, labelled as an example, drawn with the same status pill and
 * activity lines as the real board. It steps pending -> approved -> returned so the
 * page shows the life of a loan instead of describing it. With reduced motion it
 * rests on "approved" and never moves.
 */
export function LoanSlip({ todayUtc }: { todayUtc: string }) {
  const [stage, setStage] = useState(1);
  const start = addDaysUtc(todayUtc, 3);
  const end = addDaysUtc(todayUtc, 6);

  useEffect(() => {
    if (prefersReducedMotion()) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        setStage((current) => (current + 1) % STAGES.length);
      }
    }, STEP_MS);
    return () => window.clearInterval(timer);
  }, []);

  const { status, lines } = STAGES[stage];

  return (
    <figure className="slip" aria-label="Example of a loan moving from pending to approved to returned">
      <figcaption className="slip-head">
        <span>Loan slip</span>
        <span className="tag-quiet">Example</span>
      </figcaption>
      <div className="slip-body" aria-hidden="true">
        <div className="slip-tool">
          <span className="tile">
            <CategoryIcon category="camping" size={18} />
          </span>
          <div>
            <p className="row-title">Two-person tent</p>
            <p className="row-meta">Camping, lent by a neighbor</p>
          </div>
        </div>
        <div className="slip-line">
          <p className="tnum">
            <span className="slip-dates">{formatDayRange(start, end)}</span>
            <span className="row-meta"> {formatLoanLength(start, end)}</span>
          </p>
          <StatusPill status={status} />
        </div>
        <ul className="activity slip-activity">
          {lines.map((line) => (
            <li
              key={`${stage}-${line.kind}`}
              className="activity-line"
              data-tone="ok"
              data-fresh={line === lines[0] ? "" : undefined}
            >
              <span className="activity-dot" />
              <span className="activity-text">
                <span className="activity-kind">{line.kind}</span>
                <span>{line.text}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </figure>
  );
}
