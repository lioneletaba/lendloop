"use client";

import { useMutation } from "convex/react";
import { useState } from "react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { describeError, plural } from "@/lib/format";
import { ErrorNote, Spinner } from "./ui/Feedback";
import { Modal } from "./ui/Modal";
import { useToast } from "./ui/Toast";

export interface RemovableTool {
  _id: Id<"tools">;
  name: string;
  /** Known for the owner's own listings; unknown in the admin list. */
  pendingCount?: number;
  /** Shown to an admin, who removes another person's listing. */
  ownerName?: string;
}

interface Props {
  open: boolean;
  formKey: number;
  tool: RemovableTool | null;
  /** `admin` words the dialog for moderation; the server records the capacity itself. */
  capacity: "owner" | "admin";
  onClose: () => void;
}

export function ConfirmRemoveDialog({ open, formKey, tool, capacity, onClose }: Props) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={busy}
      size="sm"
      title={tool ? `Remove ${tool.name}?` : "Remove listing?"}
    >
      {tool ? (
        <ConfirmBody
          key={formKey}
          tool={tool}
          capacity={capacity}
          onBusyChange={setBusy}
          onDone={onClose}
        />
      ) : null}
    </Modal>
  );
}

function ConfirmBody({
  tool,
  capacity,
  onBusyChange,
  onDone,
}: {
  tool: RemovableTool;
  capacity: "owner" | "admin";
  onBusyChange: (busy: boolean) => void;
  onDone: () => void;
}) {
  const removeTool = useMutation(api.tools.remove);
  const { notify } = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pending = tool.pendingCount;
  let pendingLine: string;
  if (pending === undefined) {
    pendingLine =
      "Any pending requests for it are declined, and those borrowers are told by email.";
  } else if (pending === 0) {
    pendingLine = "It has no pending requests, so nobody is waiting on an answer.";
  } else {
    pendingLine = `${plural(pending, "pending request")} will be declined, and ${
      pending === 1 ? "that borrower is" : "those borrowers are"
    } told by email.`;
  }

  async function confirm() {
    setBusy(true);
    onBusyChange(true);
    setError(null);
    try {
      await removeTool({ toolId: tool._id });
      notify(`${tool.name} was removed from the shelf.`);
      onBusyChange(false);
      onDone();
    } catch (err) {
      setError(describeError(err));
      setBusy(false);
      onBusyChange(false);
    }
  }

  return (
    <>
      <div className="modal-body">
        <p className="prose-tight">
          {capacity === "admin" && tool.ownerName
            ? `This takes ${tool.ownerName}'s listing off the board for everyone. `
            : "This takes the listing off the board for everyone. "}
          {pendingLine}
        </p>
        <p className="prose-tight text-muted">
          A loan that is already approved carries on until the tool is marked returned. A removed
          listing can&rsquo;t be restored from the app.
        </p>
        {error ? <ErrorNote>{error}</ErrorNote> : null}
      </div>
      <footer className="modal-foot">
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={onDone}>
          Keep listing
        </button>
        <button type="button" className="btn btn-danger-solid" disabled={busy} onClick={confirm}>
          {busy ? <Spinner /> : null}
          {busy ? "Removing…" : "Remove listing"}
        </button>
      </footer>
    </>
  );
}
