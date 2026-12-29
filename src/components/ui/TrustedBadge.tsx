"use client";

import { ShieldCheck } from "lucide-react";
import { useId, useRef } from "react";

/**
 * The Trusted Lender mark: a shield plus words, never the shield's color alone.
 * Hover or keyboard focus opens a hint that says who grants it. The hint is a native
 * popover, so it sits in the top layer and no scrolling table can clip it.
 * `compact` shows the shield alone with the same accessible name.
 */
export function TrustedBadge({ compact = false }: { compact?: boolean }) {
  const tipId = useId();
  const markRef = useRef<HTMLSpanElement>(null);
  const tipRef = useRef<HTMLSpanElement>(null);

  function show() {
    const mark = markRef.current;
    const tip = tipRef.current;
    if (!mark || !tip || typeof tip.showPopover !== "function") return;
    const box = mark.getBoundingClientRect();
    tip.style.setProperty("--tip-x", `${Math.round(box.left + box.width / 2)}px`);
    tip.style.setProperty("--tip-y", `${Math.round(box.top - 8)}px`);
    if (!tip.matches(":popover-open")) tip.showPopover();
  }

  function hide() {
    const tip = tipRef.current;
    if (tip?.matches(":popover-open")) tip.hidePopover();
  }

  return (
    <span className="trusted" data-compact={compact || undefined}>
      <span
        ref={markRef}
        className="trusted-mark"
        tabIndex={0}
        aria-describedby={tipId}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
        onKeyDown={(event) => {
          if (event.key === "Escape") hide();
        }}
      >
        <ShieldCheck aria-hidden="true" size={compact ? 15 : 14} />
        <span className={compact ? "sr-only" : undefined}>Trusted lender</span>
      </span>
      <span ref={tipRef} id={tipId} role="tooltip" popover="manual" className="trusted-tip">
        A neighborhood admin vouches for this lender.
      </span>
    </span>
  );
}
