"use client";

import { useMutation } from "convex/react";
import { type FormEvent, useId, useRef, useState } from "react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import {
  CATEGORY_LABELS,
  CONDITION_HINTS,
  CONDITION_LABELS,
  describeError,
  TOOL_CATEGORIES,
  TOOL_CONDITIONS,
  type ToolCategory,
  type ToolCondition,
} from "@/lib/format";
import { ErrorNote, Spinner } from "./ui/Feedback";
import { Modal } from "./ui/Modal";
import { useToast } from "./ui/Toast";

export interface EditableTool {
  _id: Id<"tools">;
  name: string;
  category: ToolCategory;
  condition: ToolCondition;
  description: string;
}

interface Props {
  open: boolean;
  formKey: number;
  /** `null` adds a new tool; a tool edits it. */
  tool: EditableTool | null;
  onClose: () => void;
}

const NAME_MIN = 2;
const NAME_MAX = 60;
const DESCRIPTION_MAX = 280;

export function ToolFormDialog({ open, formKey, tool, onClose }: Props) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={busy}
      title={tool ? `Edit ${tool.name}` : "Add a tool"}
      description={
        tool
          ? "Changes show on the board straight away."
          : "Neighbors see the name, condition and description, never your email."
      }
    >
      <ToolForm key={formKey} tool={tool} onBusyChange={setBusy} onDone={onClose} />
    </Modal>
  );
}

function ToolForm({
  tool,
  onBusyChange,
  onDone,
}: {
  tool: EditableTool | null;
  onBusyChange: (busy: boolean) => void;
  onDone: () => void;
}) {
  const createTool = useMutation(api.tools.create);
  const updateTool = useMutation(api.tools.update);
  const { notify } = useToast();

  const [name, setName] = useState(tool?.name ?? "");
  const [category, setCategory] = useState<ToolCategory>(tool?.category ?? "hand_tools");
  const [condition, setCondition] = useState<ToolCondition>(tool?.condition ?? "good");
  const [description, setDescription] = useState(tool?.description ?? "");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const nameRef = useRef<HTMLInputElement>(null);
  const descriptionRef = useRef<HTMLTextAreaElement>(null);
  const nameId = useId();
  const nameErrorId = useId();
  const categoryId = useId();
  const conditionId = useId();
  const conditionHintId = useId();
  const descriptionId = useId();
  const descriptionErrorId = useId();
  const descriptionCountId = useId();

  const trimmedName = name.trim();
  const trimmedDescription = description.trim();

  let nameError: string | null = null;
  if (trimmedName.length < NAME_MIN) nameError = "Give the tool a name of at least 2 characters.";
  else if (trimmedName.length > NAME_MAX) nameError = `Keep the name to ${NAME_MAX} characters.`;

  const descriptionError =
    trimmedDescription.length > DESCRIPTION_MAX
      ? `That's ${trimmedDescription.length - DESCRIPTION_MAX} over the ${DESCRIPTION_MAX}-character limit.`
      : null;

  const remaining = DESCRIPTION_MAX - trimmedDescription.length;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTouched(true);
    if (nameError) {
      nameRef.current?.focus();
      return;
    }
    if (descriptionError) {
      descriptionRef.current?.focus();
      return;
    }
    setBusy(true);
    onBusyChange(true);
    setServerError(null);
    try {
      if (tool) {
        await updateTool({
          toolId: tool._id,
          name: trimmedName,
          category,
          condition,
          description: trimmedDescription,
        });
        notify(`${trimmedName} was updated.`);
      } else {
        await createTool({
          name: trimmedName,
          category,
          condition,
          description: trimmedDescription,
        });
        notify(`${trimmedName} is on the shelf.`);
      }
      onBusyChange(false);
      onDone();
    } catch (error) {
      setServerError(describeError(error));
      setBusy(false);
      onBusyChange(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      <div className="modal-body">
        <div className="field">
          <label htmlFor={nameId} className="field-label">
            Name
          </label>
          <input
            ref={nameRef}
            id={nameId}
            name="toolName"
            type="text"
            className="input"
            required
            maxLength={NAME_MAX + 20}
            value={name}
            autoComplete="off"
            placeholder="Cordless drill, 18 V…"
            aria-invalid={touched && nameError ? true : undefined}
            aria-describedby={touched && nameError ? nameErrorId : undefined}
            onChange={(event) => {
              setName(event.target.value);
              setServerError(null);
            }}
            onBlur={() => {
              if (name.length > 0) setTouched(true);
            }}
          />
          {touched && nameError ? <ErrorNote id={nameErrorId}>{nameError}</ErrorNote> : null}
        </div>

        <div className="field-row">
          <div className="field">
            <label htmlFor={categoryId} className="field-label">
              Category
            </label>
            <select
              id={categoryId}
              name="category"
              className="input select"
              value={category}
              onChange={(event) => setCategory(event.target.value as ToolCategory)}
            >
              {TOOL_CATEGORIES.map((value) => (
                <option key={value} value={value}>
                  {CATEGORY_LABELS[value]}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor={conditionId} className="field-label">
              Condition
            </label>
            <select
              id={conditionId}
              name="condition"
              className="input select"
              value={condition}
              aria-describedby={conditionHintId}
              onChange={(event) => setCondition(event.target.value as ToolCondition)}
            >
              {TOOL_CONDITIONS.map((value) => (
                <option key={value} value={value}>
                  {CONDITION_LABELS[value]}
                </option>
              ))}
            </select>
            <p id={conditionHintId} className="field-hint">
              {CONDITION_HINTS[condition]}
            </p>
          </div>
        </div>

        <div className="field">
          <div className="field-label-row">
            <label htmlFor={descriptionId} className="field-label">
              Description <span className="field-optional">optional</span>
            </label>
            <span
              id={descriptionCountId}
              className="field-count tnum"
              data-over={remaining < 0 || undefined}
            >
              {remaining < 0 ? `${-remaining} over` : `${remaining} left`}
            </span>
          </div>
          <textarea
            ref={descriptionRef}
            id={descriptionId}
            name="description"
            className="input textarea"
            rows={3}
            value={description}
            autoComplete="off"
            placeholder="What's included, any quirks, where to collect it…"
            aria-invalid={descriptionError ? true : undefined}
            aria-describedby={`${descriptionError ? descriptionErrorId : ""} ${descriptionCountId}`.trim()}
            onChange={(event) => {
              setDescription(event.target.value);
              setServerError(null);
            }}
          />
          {descriptionError ? (
            <ErrorNote id={descriptionErrorId}>{descriptionError}</ErrorNote>
          ) : null}
        </div>

        {serverError ? <ErrorNote>{serverError}</ErrorNote> : null}
      </div>

      <footer className="modal-foot">
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={onDone}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? <Spinner /> : null}
          {busy ? "Saving…" : tool ? "Save changes" : "Add to the shelf"}
        </button>
      </footer>
    </form>
  );
}
