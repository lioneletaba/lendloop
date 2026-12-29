"use client";

import { useQuery } from "convex/react";
import { Archive, Clock, Pencil, Plus, Trash, Wrench } from "lucide-react";
import Link from "next/link";
import { api } from "@convex/_generated/api";
import { CATEGORY_LABELS, CONDITION_LABELS, plural } from "@/lib/format";
import { useDialogState } from "@/lib/hooks";
import { RelativeTime } from "../ActivityTimeline";
import { ConfirmRemoveDialog, type RemovableTool } from "../ConfirmRemoveDialog";
import { type EditableTool, ToolFormDialog } from "../ToolFormDialog";
import { CategoryIcon } from "../ui/CategoryIcon";
import { EmptyState, PageHeader, RowSkeleton } from "../ui/Feedback";

export function ListingsView() {
  const tools = useQuery(api.tools.listMine, {});
  const form = useDialogState<{ tool: EditableTool | null }>();
  const removal = useDialogState<RemovableTool>();

  const active = tools?.filter((tool) => tool.isActive);
  const removed = tools
    ?.filter((tool) => !tool.isActive)
    .sort((a, b) => (b.removedAt ?? 0) - (a.removedAt ?? 0));

  const addButton = (
    <button type="button" className="btn btn-primary" onClick={() => form.show({ tool: null })}>
      <Plus aria-hidden="true" size={16} />
      Add a Tool
    </button>
  );

  return (
    <>
      <PageHeader
        title="My Listings"
        lede="The tools you lend. Neighbors can ask for any of them."
        action={addButton}
      />

      {active === undefined ? (
        <RowSkeleton rows={4} label="Loading your listings" />
      ) : active.length === 0 ? (
        <EmptyState
          mark={<Wrench aria-hidden="true" size={22} />}
          title="You haven't listed anything yet"
          action={addButton}
        >
          Start with the thing you use twice a year. Give it a name, a category and its condition,
          and it shows on the board straight away.
        </EmptyState>
      ) : (
        <ul className="row-list" aria-label="Your active listings">
          {active.map((tool) => (
            <li key={tool._id} className="tool-row tool-row--mine">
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

              <div className="tool-state">
                {tool.pendingCount > 0 ? (
                  <Link href="/board/incoming" className="pill pill--link tnum" data-status="pending">
                    <Clock aria-hidden="true" size={13} />
                    {plural(tool.pendingCount, "pending request")}
                  </Link>
                ) : (
                  <span className="row-meta">No pending requests</span>
                )}
              </div>

              <div className="tool-action">
                <button
                  type="button"
                  className="btn btn-sm btn-secondary"
                  onClick={() =>
                    form.show({
                      tool: {
                        _id: tool._id,
                        name: tool.name,
                        category: tool.category,
                        condition: tool.condition,
                        description: tool.description,
                      },
                    })
                  }
                >
                  <Pencil aria-hidden="true" size={14} />
                  Edit<span className="sr-only"> {tool.name}</span>
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  onClick={() =>
                    removal.show({
                      _id: tool._id,
                      name: tool.name,
                      pendingCount: tool.pendingCount,
                    })
                  }
                >
                  <Trash aria-hidden="true" size={14} />
                  Remove<span className="sr-only"> {tool.name}</span>
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {removed && removed.length > 0 ? (
        <section className="section" aria-labelledby="removed-title">
          <h2 id="removed-title" className="section-title">
            Removed <span className="section-count tnum">{removed.length}</span>
          </h2>
          <ul className="row-list" aria-label="Removed listings">
            {removed.map((tool) => (
              <li key={tool._id} className="tool-row tool-row--archived">
                <span className="tile" aria-hidden="true">
                  <Archive size={17} strokeWidth={1.75} />
                </span>
                <div className="tool-what">
                  <h3 className="row-title">{tool.name}</h3>
                  <p className="row-meta">
                    {CATEGORY_LABELS[tool.category]}
                    <span className="meta-sep" aria-hidden="true" />
                    {tool.removedAs === "admin" ? "Removed by an admin" : "Removed by you"}
                    {tool.removedAt ? (
                      <>
                        <span className="meta-sep" aria-hidden="true" />
                        <RelativeTime at={tool.removedAt} />
                      </>
                    ) : null}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <ToolFormDialog
        open={form.open}
        formKey={form.seq}
        tool={form.payload?.tool ?? null}
        onClose={form.hide}
      />
      <ConfirmRemoveDialog
        open={removal.open}
        formKey={removal.seq}
        tool={removal.payload}
        capacity="owner"
        onClose={removal.hide}
      />
    </>
  );
}
