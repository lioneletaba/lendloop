"use client";

import { useMutation } from "convex/react";
import { type FormEvent, useId, useRef, useState } from "react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import {
  addDaysUtc,
  formatDayRange,
  formatLoanLength,
  isIsoDate,
  MAX_LOAN_DAYS,
} from "@/lib/dates";
import { describeError, firstName, getErrorCode } from "@/lib/format";
import { ErrorNote, Spinner } from "./ui/Feedback";
import { Modal } from "./ui/Modal";
import { useToast } from "./ui/Toast";

export interface BorrowTarget {
  _id: Id<"tools">;
  name: string;
  ownerName: string;
}

interface Props {
  open: boolean;
  /** Changes on every open so the form starts fresh. */
  formKey: number;
  tool: BorrowTarget | null;
  todayUtc: string;
  onClose: () => void;
}

export function RequestBorrowDialog({ open, formKey, tool, todayUtc, onClose }: Props) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={busy}
      title={tool ? `Request ${tool.name}` : "Request to borrow"}
      description={
        tool
          ? `${firstName(tool.ownerName)} gets an email and decides. Nothing is booked until they approve.`
          : undefined
      }
    >
      {tool ? (
        <RequestForm
          key={formKey}
          tool={tool}
          todayUtc={todayUtc}
          onBusyChange={setBusy}
          onDone={onClose}
        />
      ) : null}
    </Modal>
  );
}

function RequestForm({
  tool,
  todayUtc,
  onBusyChange,
  onDone,
}: {
  tool: BorrowTarget;
  todayUtc: string;
  onBusyChange: (busy: boolean) => void;
  onDone: () => void;
}) {
  const requestLoan = useMutation(api.loans.request);
  const { notify } = useToast();
  const [startDate, setStartDate] = useState(todayUtc);
  const [endDate, setEndDate] = useState(() => addDaysUtc(todayUtc, 2));
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const startRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLInputElement>(null);
  const startId = useId();
  const endId = useId();
  const startErrorId = useId();
  const endErrorId = useId();
  const hintId = useId();

  const startValid = isIsoDate(startDate);
  const endValid = isIsoDate(endDate);
  const latestEnd = startValid ? addDaysUtc(startDate, MAX_LOAN_DAYS) : undefined;

  let startError: string | null = null;
  if (!startValid) startError = "Choose the day you'd pick it up.";
  else if (startDate < todayUtc) startError = "Pick-up can't be in the past.";

  let endError: string | null = null;
  if (!endValid) endError = "Choose the day you'd bring it back.";
  else if (startValid && endDate < startDate) endError = "Return can't be before pick-up.";
  else if (latestEnd && endDate > latestEnd) {
    endError = `A loan can run ${MAX_LOAN_DAYS} days at most. Return by ${formatDayRange(latestEnd, latestEnd)}.`;
  }

  const showErrors = touched;
  const summary =
    !startError && !endError
      ? `${formatLoanLength(startDate, endDate)}, ${formatDayRange(startDate, endDate)}`
      : null;

  function changeStart(value: string) {
    setStartDate(value);
    setServerError(null);
    // Keep the range valid as the start moves: never leave the return before pick-up.
    if (isIsoDate(value) && isIsoDate(endDate)) {
      if (endDate < value) setEndDate(value);
      else if (endDate > addDaysUtc(value, MAX_LOAN_DAYS)) {
        setEndDate(addDaysUtc(value, MAX_LOAN_DAYS));
      }
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTouched(true);
    if (startError) {
      startRef.current?.focus();
      return;
    }
    if (endError) {
      endRef.current?.focus();
      return;
    }
    setBusy(true);
    onBusyChange(true);
    setServerError(null);
    try {
      await requestLoan({ toolId: tool._id, startDate, endDate });
      notify(`Request sent. ${firstName(tool.ownerName)} will get an email.`);
      onBusyChange(false);
      onDone();
    } catch (error) {
      setServerError(describeError(error));
      setBusy(false);
      onBusyChange(false);
      const code = getErrorCode(error);
      if (code === "DATES_TAKEN" || code === "INVALID_DATES") startRef.current?.focus();
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      <div className="modal-body">
        <div className="field-row">
          <div className="field">
            <label htmlFor={startId} className="field-label">
              Pick-up
            </label>
            <input
              ref={startRef}
              id={startId}
              name="startDate"
              type="date"
              className="input tnum"
              required
              min={todayUtc}
              value={startDate}
              autoComplete="off"
              aria-invalid={showErrors && startError ? true : undefined}
              aria-describedby={`${showErrors && startError ? startErrorId : ""} ${hintId}`.trim()}
              onChange={(event) => changeStart(event.target.value)}
              onBlur={() => setTouched(true)}
            />
            {showErrors && startError ? <ErrorNote id={startErrorId}>{startError}</ErrorNote> : null}
          </div>
          <div className="field">
            <label htmlFor={endId} className="field-label">
              Return
            </label>
            <input
              ref={endRef}
              id={endId}
              name="endDate"
              type="date"
              className="input tnum"
              required
              min={startValid ? startDate : todayUtc}
              max={latestEnd}
              value={endDate}
              autoComplete="off"
              aria-invalid={showErrors && endError ? true : undefined}
              aria-describedby={`${showErrors && endError ? endErrorId : ""} ${hintId}`.trim()}
              onChange={(event) => {
                setEndDate(event.target.value);
                setServerError(null);
              }}
              onBlur={() => setTouched(true)}
            />
            {showErrors && endError ? <ErrorNote id={endErrorId}>{endError}</ErrorNote> : null}
          </div>
        </div>

        <p id={hintId} className="field-hint">
          Both days are included, and days are counted in UTC. Loans run up to {MAX_LOAN_DAYS} days.
        </p>

        <p className="range-summary tnum" aria-live="polite">
          {summary ?? "\u00a0"}
        </p>

        {serverError ? <ErrorNote>{serverError}</ErrorNote> : null}
      </div>

      <footer className="modal-foot">
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={onDone}>
          Not now
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? <Spinner /> : null}
          {busy ? "Sending…" : "Send request"}
        </button>
      </footer>
    </form>
  );
}
