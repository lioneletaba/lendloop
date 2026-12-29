"use client";

import {
  Ban,
  Check,
  Clock,
  Hourglass,
  TriangleExclamationPoint,
  Undo2,
  X,
} from "lucide-react";
import { type ComponentType, useEffect, useRef } from "react";
import { type DisplayStatus, STATUS_LABELS } from "@/lib/format";
import { prefersReducedMotion } from "@/lib/motion";

const ICONS: Record<DisplayStatus, ComponentType<{ size?: number; "aria-hidden"?: boolean }>> = {
  pending: Clock,
  approved: Check,
  overdue: TriangleExclamationPoint,
  expired: Hourglass,
  declined: X,
  cancelled: Ban,
  returned: Undo2,
};

/**
 * Status is always an icon plus a word, never color alone.
 * When the status of a mounted pill changes (pending -> approved -> returned), the color
 * cross-fades through a CSS transition and the pill gives one small press-and-settle
 * through the Web Animations API. Nothing plays on first mount.
 */
export function StatusPill({ status, label }: { status: DisplayStatus; label?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const previous = useRef(status);
  const Icon = ICONS[status];

  useEffect(() => {
    if (previous.current === status) return;
    previous.current = status;
    const node = ref.current;
    if (!node || prefersReducedMotion() || typeof node.animate !== "function") return;
    node.animate(
      [
        { transform: "scale(1)" },
        { transform: "scale(1.09)", offset: 0.35 },
        { transform: "scale(1)" },
      ],
      { duration: 380, easing: "cubic-bezier(0.16, 1, 0.3, 1)" }
    );
  }, [status]);

  return (
    <span ref={ref} className="pill" data-status={status}>
      <Icon aria-hidden size={13} />
      {label ?? STATUS_LABELS[status]}
    </span>
  );
}
