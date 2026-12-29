"use client";

import { X } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef } from "react";

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  /** Blocks Esc and backdrop dismissal while a request is in flight. */
  busy?: boolean;
  size?: "sm" | "md";
  children: ReactNode;
}

/**
 * A native `<dialog>` opened with `showModal()`: the browser provides the focus trap,
 * Esc handling, the inert page behind it and focus return to the opener.
 * Enter and exit motion is pure CSS (`@starting-style` + `allow-discrete`, see globals.css).
 * Keep it mounted and toggle `open` so the exit transition has content to animate.
 */
export function Modal({
  open,
  onClose,
  title,
  description,
  busy = false,
  size = "md",
  children,
}: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const pressedBackdrop = useRef(false);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={ref}
      className="modal"
      data-size={size}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      onClose={onClose}
      onCancel={(event) => {
        if (busy) event.preventDefault();
      }}
      onPointerDown={(event) => {
        pressedBackdrop.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        // A click on the dialog element itself is a click on the backdrop: the panel
        // fills the dialog box. The press must also start there, so selecting text
        // and releasing outside never closes the dialog.
        const onBackdrop = event.target === event.currentTarget && pressedBackdrop.current;
        pressedBackdrop.current = false;
        if (onBackdrop && !busy) ref.current?.close();
      }}
    >
      <div className="modal-panel">
        <header className="modal-head">
          <div className="min-w-0">
            <h2 id={titleId} className="modal-title">
              {title}
            </h2>
            {description ? (
              <p id={descriptionId} className="modal-description">
                {description}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="Close"
            disabled={busy}
            onClick={() => ref.current?.close()}
          >
            <X aria-hidden="true" size={18} />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
