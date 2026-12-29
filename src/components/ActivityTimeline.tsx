"use client";

import { createContext, type ReactNode, useContext, useState } from "react";
import {
  type ActivityEvent,
  activityTimestamp,
  describeActivity,
  EVENT_TYPE_LABELS,
  formatRelativeTime,
  formatTimestamp,
} from "@/lib/format";
import { useNow } from "@/lib/hooks";

/** One shared 30 s clock for every relative time on the board. */
const NowContext = createContext<number>(Date.now());

export function NowProvider({ children }: { children: ReactNode }) {
  const now = useNow(30_000);
  return <NowContext.Provider value={now}>{children}</NowContext.Provider>;
}

export function useBoardNow(): number {
  return useContext(NowContext);
}

export function RelativeTime({ at }: { at: number }) {
  const now = useBoardNow();
  return (
    <time dateTime={new Date(at).toISOString()} title={formatTimestamp(at)} className="tnum">
      {formatRelativeTime(at, now)}
    </time>
  );
}

/**
 * The last automation events of one loan, newest first, e.g.
 * "Approval · Notification queued (n8n) · just now".
 *
 * Lines present at first render stay still. A line that arrives later, while the card
 * is on screen, fades and slides in over 200 ms (`.activity-line[data-fresh]`).
 */
export function ActivityTimeline({
  events,
  label = "Recent automation activity",
}: {
  events: readonly ActivityEvent[];
  label?: string;
}) {
  const [initialIds] = useState(() => new Set(events.map((event) => event._id)));

  if (events.length === 0) return null;

  return (
    <ul className="activity" aria-label={label}>
      {events.map((event) => {
        const { text, tone } = describeActivity(event);
        return (
          <li
            key={event._id}
            className="activity-line"
            data-tone={tone}
            data-fresh={initialIds.has(event._id) ? undefined : ""}
          >
            <span className="activity-dot" aria-hidden="true" />
            <span className="activity-text">
              <span className="activity-kind">{EVENT_TYPE_LABELS[event.type]}</span>
              <span>{text}</span>
              <span className="activity-sep" aria-hidden="true">
                ·
              </span>
              <RelativeTime at={activityTimestamp(event)} />
              {event.seeded ? <span className="tag-quiet">demo history</span> : null}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
