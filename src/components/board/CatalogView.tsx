"use client";

import { useQuery } from "convex/react";
import { Check, Clock, PackageOpen } from "lucide-react";
import Link from "next/link";
import { useMemo } from "react";
import { api } from "@convex/_generated/api";
import { formatDay } from "@/lib/dates";
import {
  CATEGORY_LABELS,
  CONDITION_LABELS,
  plural,
  TOOL_CATEGORIES,
  type ToolCategory,
} from "@/lib/format";
import { useDialogState, useHashChoice, useTodayUtc } from "@/lib/hooks";
import { runViewTransition, toTransitionName } from "@/lib/motion";
import { type BorrowTarget, RequestBorrowDialog } from "../RequestBorrowDialog";
import { CategoryIcon } from "../ui/CategoryIcon";
import { EmptyState, PageHeader, RowSkeleton } from "../ui/Feedback";
import { TrustedBadge } from "../ui/TrustedBadge";

type Filter = "all" | ToolCategory;
const FILTERS: readonly Filter[] = ["all", ...TOOL_CATEGORIES];

export function CatalogView() {
  const todayUtc = useTodayUtc();
  // One subscription for the whole board; the category filter narrows it in the
  // browser so a filter change is instant and can animate as a single view transition.
  const tools = useQuery(api.tools.listCatalog, { todayUtc });
  const [filter, setFilter] = useHashChoice<Filter>(FILTERS, "all");
  const borrow = useDialogState<BorrowTarget>();

  const sorted = useMemo(() => {
    if (!tools) return undefined;
    return [...tools].sort(
      (a, b) =>
        Number(a.availability !== "available") - Number(b.availability !== "available") ||
        a.name.localeCompare(b.name)
    );
  }, [tools]);

  const counts = useMemo(() => {
    const map = new Map<Filter, number>(FILTERS.map((key) => [key, 0]));
    for (const tool of tools ?? []) {
      map.set(tool.category, (map.get(tool.category) ?? 0) + 1);
    }
    map.set("all", tools?.length ?? 0);
    return map;
  }, [tools]);

  const visible = sorted?.filter((tool) => filter === "all" || tool.category === filter);
  const freeToday = tools?.filter((tool) => tool.availability === "available").length ?? 0;

  const chooseFilter = (next: Filter) => {
    if (next === filter) return;
    runViewTransition(() => setFilter(next));
  };

  return (
    <>
      <PageHeader
        title="All Tools"
        lede={
          tools ? (
            <span className="tnum">
              {plural(tools.length, "tool")} on the board, {freeToday} free today.
            </span>
          ) : (
            "Everything your neighbors have put on the shelf."
          )
        }
      />

      <div className="chip-bar" role="group" aria-label="Filter by category">
        {FILTERS.map((key) => {
          const active = key === filter;
          const count = counts.get(key) ?? 0;
          return (
            <button
              key={key}
              type="button"
              className="chip"
              aria-pressed={active}
              onClick={() => chooseFilter(key)}
            >
              {active ? <span className="chip-indicator" aria-hidden="true" /> : null}
              {key === "all" ? null : <CategoryIcon category={key} size={15} />}
              <span>{key === "all" ? "All" : CATEGORY_LABELS[key]}</span>
              {tools ? (
                <span className="chip-count tnum">
                  {count}
                  <span className="sr-only"> {count === 1 ? "tool" : "tools"}</span>
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {visible === undefined ? (
        <RowSkeleton rows={6} label="Loading tools" />
      ) : visible.length === 0 ? (
        tools && tools.length > 0 && filter !== "all" ? (
          <EmptyState
            mark={<CategoryIcon category={filter} size={22} />}
            title={`Nothing in ${CATEGORY_LABELS[filter]} yet`}
            action={
              <button type="button" className="btn btn-secondary" onClick={() => chooseFilter("all")}>
                Show All Tools
              </button>
            }
          >
            Nobody has listed anything here. If you own something that fits, it would be the first.
          </EmptyState>
        ) : (
          <EmptyState
            mark={<PackageOpen aria-hidden="true" size={22} />}
            title="The shelf is empty"
            action={
              <Link href="/board/listings" className="btn btn-primary">
                List the First Tool
              </Link>
            }
          >
            Tools appear here as soon as a neighbor lists one. A drill, a ladder, a stock pot:
            anything you&rsquo;d lend across the fence.
          </EmptyState>
        )
      ) : (
        <ul className="row-list" aria-label="Tools">
          {visible.map((tool) => (
            <li
              key={tool._id}
              className="tool-row"
              style={{ viewTransitionName: toTransitionName("tool", tool._id) }}
            >
              <span className="tile" aria-hidden="true">
                <CategoryIcon category={tool.category} size={18} />
              </span>

              <div className="tool-what">
                <h2 className="row-title">{tool.name}</h2>
                <p className="row-meta">
                  {CATEGORY_LABELS[tool.category]}
                  <span className="meta-sep" aria-hidden="true" />
                  <span className="sr-only">Condition: </span>
                  {CONDITION_LABELS[tool.condition]}
                </p>
                {tool.description ? <p className="row-description">{tool.description}</p> : null}
              </div>

              <div className="tool-owner">
                {tool.isMine ? (
                  <span className="mine-tag">Your tool</span>
                ) : (
                  <>
                    <span className="owner-name">
                      <span className="sr-only">Lender: </span>
                      {tool.ownerName}
                    </span>
                    {tool.ownerIsTrustedLender ? <TrustedBadge /> : null}
                  </>
                )}
              </div>

              <div className="tool-state">
                {tool.availability === "available" ? (
                  <span className="pill" data-status="available">
                    <Check aria-hidden="true" size={13} />
                    Available
                  </span>
                ) : (
                  <span className="pill tnum" data-status="on-loan">
                    <Clock aria-hidden="true" size={13} />
                    On loan until {tool.onLoanUntil ? formatDay(tool.onLoanUntil) : "it is returned"}
                  </span>
                )}
              </div>

              <div className="tool-action">
                {tool.isMine ? (
                  <Link href="/board/listings" className="btn btn-sm btn-ghost">
                    Manage Listing
                  </Link>
                ) : (
                  <button
                    type="button"
                    className={`btn btn-sm ${
                      tool.availability === "available" ? "btn-primary" : "btn-secondary"
                    }`}
                    onClick={() =>
                      borrow.show({ _id: tool._id, name: tool.name, ownerName: tool.ownerName })
                    }
                  >
                    Request to Borrow
                    <span className="sr-only"> {tool.name}</span>
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <RequestBorrowDialog
        open={borrow.open}
        formKey={borrow.seq}
        tool={borrow.payload}
        todayUtc={todayUtc}
        onClose={borrow.hide}
      />
    </>
  );
}
