"use client";

import { useQuery } from "convex/react";
import { Component, type ReactNode, useEffect, useState } from "react";
import { api } from "@convex/_generated/api";
import { formatDay } from "@/lib/dates";
import { CATEGORY_LABELS, plural, TOOL_CATEGORIES, type ToolCategory } from "@/lib/format";
import { useLastDefined, useTodayUtc } from "@/lib/hooks";
import { CategoryIcon } from "../ui/CategoryIcon";

/** Exactly what `tools.listPublic` returns: no owner, no id, no description. */
export interface ShelfTool {
  name: string;
  category: ToolCategory;
}

interface Props {
  initialTools: ShelfTool[] | null;
  initialTodayUtc: string;
}

/**
 * The read-only shelf on the public page: tool names grouped by category, nothing else.
 * It paints from the server result, then stays live through a Convex subscription.
 * If the live query fails, the boundary keeps the server-rendered shelf on screen.
 */
export function PublicShelf({ initialTools, initialTodayUtc }: Props) {
  const fallback = <ShelfLedger tools={initialTools ?? []} todayUtc={initialTodayUtc} unreachable={initialTools === null} />;
  return (
    <ShelfBoundary fallback={fallback}>
      <LiveShelf initialTools={initialTools} initialTodayUtc={initialTodayUtc} />
    </ShelfBoundary>
  );
}

function LiveShelf({ initialTools, initialTodayUtc }: Props) {
  const todayUtc = useTodayUtc(initialTodayUtc);
  const live = useQuery(api.tools.listPublic, { todayUtc });
  const { data } = useLastDefined(live);
  const tools = data ?? initialTools;

  // With no server result and no answer from Convex after a while, say so plainly
  // instead of leaving placeholder rows up forever.
  const [gaveUp, setGaveUp] = useState(false);
  const waiting = tools === null;
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(() => setGaveUp(true), 8_000);
    return () => window.clearTimeout(timer);
  }, [waiting]);

  if (tools === null) {
    return gaveUp ? (
      <ShelfLedger tools={[]} todayUtc={todayUtc} unreachable />
    ) : (
      <ShelfLedger tools={null} todayUtc={todayUtc} />
    );
  }
  return <ShelfLedger tools={tools} todayUtc={todayUtc} />;
}

function ShelfLedger({
  tools,
  todayUtc,
  unreachable = false,
}: {
  tools: ShelfTool[] | null;
  todayUtc: string;
  unreachable?: boolean;
}) {
  const groups = TOOL_CATEGORIES.map((category) => ({
    category,
    names: (tools ?? [])
      .filter((tool) => tool.category === category)
      .map((tool) => tool.name)
      .sort((a, b) => a.localeCompare(b)),
  })).filter((group) => group.names.length > 0);

  return (
    <section id="shelf" className="shelf" aria-labelledby="shelf-title">
      <header className="shelf-head">
        <h2 id="shelf-title" className="shelf-title">
          On the shelf today
        </h2>
        <p className="shelf-meta tnum">
          {tools === null || unreachable ? (
            formatDay(todayUtc)
          ) : (
            <>
              {plural(tools.length, "tool")} free
              <span className="meta-sep" aria-hidden="true" />
              {formatDay(todayUtc)}
            </>
          )}
        </p>
      </header>

      {tools === null ? (
        <div className="shelf-loading" role="status" aria-label="Checking the shelf">
          {[62, 78, 48, 70].map((width) => (
            <div key={width} className="shelf-row" aria-hidden="true">
              <span className="skeleton-bar skeleton-bar--thin" style={{ width: "5.5rem" }} />
              <span className="skeleton-bar" style={{ width: `${width}%` }} />
            </div>
          ))}
        </div>
      ) : unreachable ? (
        <p className="shelf-empty">
          The shelf can&rsquo;t be reached right now. Sign in to see the full board, or try again
          in a moment.
        </p>
      ) : groups.length === 0 ? (
        <p className="shelf-empty">
          Everything is out on loan, or nobody has listed a tool yet. Sign in and yours could be
          the first one here.
        </p>
      ) : (
        <ul className="shelf-rows">
          {groups.map((group) => (
            <li key={group.category} className="shelf-row">
              <h3 className="shelf-cat">
                <CategoryIcon category={group.category} size={16} />
                {CATEGORY_LABELS[group.category]}
              </h3>
              <ul className="shelf-tools">
                {group.names.map((name, index) => (
                  <li key={`${name}-${index}`}>{name}</li>
                ))}
              </ul>
              <span className="shelf-count tnum" aria-hidden="true">
                {group.names.length}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

class ShelfBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
