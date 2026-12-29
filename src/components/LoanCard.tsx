"use client";

import { type ReactNode, useEffect, useRef, useState, ViewTransition } from "react";
import { formatDayRange, formatLoanLength } from "@/lib/dates";
import {
  type ActivityEvent,
  CATEGORY_LABELS,
  type DisplayStatus,
  type ToolCategory,
} from "@/lib/format";
import { toTransitionName } from "@/lib/motion";
import { ActivityTimeline } from "./ActivityTimeline";
import { CategoryIcon } from "./ui/CategoryIcon";
import { Spinner } from "./ui/Feedback";
import { StatusPill } from "./ui/StatusPill";

interface LoanCardProps {
  loanId: string;
  toolName: string;
  toolCategory: ToolCategory;
  /** Who is on the other side, e.g. "From Ben Okafor" or "Ana Costa asks". */
  counterpart: ReactNode;
  startDate: string;
  endDate: string;
  status: DisplayStatus;
  /** Extra badges next to the status pill (conflict hint, removed-listing reason). */
  badges?: ReactNode;
  /** One or two sentences that explain the state and the next step. */
  note?: ReactNode;
  actions?: ReactNode;
  error?: ReactNode;
  activity: readonly ActivityEvent[];
}

/**
 * One loan as a list row. Each row carries a stable `view-transition-name`
 * (`loan-<id>`), so when a reactive update moves it between sections (approve,
 * decline, return) React's `<ViewTransition>` morphs it to its new place instead of
 * letting it jump. The list itself is passed through `useDeferredValue` by the page.
 */
export function LoanCard({
  loanId,
  toolName,
  toolCategory,
  counterpart,
  startDate,
  endDate,
  status,
  badges,
  note,
  actions,
  error,
  activity,
}: LoanCardProps) {
  return (
    <ViewTransition
      name={toTransitionName("loan", loanId)}
      share="loan-row"
      update="loan-row"
      default="none"
    >
      <li className="loan-card" data-status={status}>
        <div className="loan-main">
          <span className="tile" aria-hidden="true">
            <CategoryIcon category={toolCategory} size={18} />
          </span>
          <div className="loan-what">
            <h3 className="row-title">{toolName}</h3>
            <p className="row-meta">
              <span className="sr-only">Category: </span>
              {CATEGORY_LABELS[toolCategory]}
              <span className="meta-sep" aria-hidden="true" />
              {counterpart}
            </p>
          </div>
          <div className="loan-when">
            <p className="loan-dates tnum">{formatDayRange(startDate, endDate)}</p>
            <p className="row-meta tnum">{formatLoanLength(startDate, endDate)}</p>
          </div>
          <div className="loan-state">
            <StatusPill status={status} />
            {badges}
          </div>
          {actions ? <div className="loan-actions">{actions}</div> : null}
        </div>
        {note ? <p className="loan-note">{note}</p> : null}
        {error}
        <ActivityTimeline events={activity} />
      </li>
    </ViewTransition>
  );
}

interface ActionButtonProps {
  label: string;
  busyLabel: string;
  variant?: "primary" | "secondary" | "ghost";
  busy: boolean;
  disabled?: boolean;
  onAct: () => void;
  /** When set, the first click asks this question and a second click confirms. */
  confirm?: { question: string; yes: string; no: string };
}

/**
 * A loan action. Terminal actions (cancel, decline) take a second, explicit click in
 * place: no extra dialog, and Esc or moving focus away backs out.
 */
export function ActionButton({
  label,
  busyLabel,
  variant = "secondary",
  busy,
  disabled,
  onAct,
  confirm,
}: ActionButtonProps) {
  const [asking, setAsking] = useState(false);
  const groupRef = useRef<HTMLSpanElement>(null);
  const yesRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (asking) yesRef.current?.focus();
  }, [asking]);

  if (confirm && asking && !busy) {
    return (
      <span
        ref={groupRef}
        className="confirm-inline"
        role="group"
        aria-label={confirm.question}
        onKeyDown={(event) => {
          if (event.key === "Escape") setAsking(false);
        }}
        onBlur={(event) => {
          if (!groupRef.current?.contains(event.relatedTarget as Node | null)) setAsking(false);
        }}
      >
        <span className="confirm-question">{confirm.question}</span>
        <button
          ref={yesRef}
          type="button"
          className="btn btn-sm btn-danger"
          onClick={() => {
            setAsking(false);
            onAct();
          }}
        >
          {confirm.yes}
        </button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAsking(false)}>
          {confirm.no}
        </button>
      </span>
    );
  }

  return (
    <button
      type="button"
      className={`btn btn-sm btn-${variant}`}
      disabled={busy || disabled}
      onClick={() => (confirm ? setAsking(true) : onAct())}
    >
      {busy ? <Spinner size={14} /> : null}
      {busy ? busyLabel : label}
    </button>
  );
}

/** A small labelled marker next to a status pill, e.g. "Dates conflict". */
export function Flag({ tone, children }: { tone: "warn" | "quiet"; children: ReactNode }) {
  return (
    <span className="flag" data-tone={tone}>
      {children}
    </span>
  );
}
