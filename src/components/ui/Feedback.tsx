import { LoaderCircle, TriangleExclamationPoint } from "lucide-react";
import type { ReactNode } from "react";

/** An inline error next to the control that caused it. Announced when it appears. */
export function ErrorNote({ id, children }: { id?: string; children: ReactNode }) {
  if (!children) return null;
  return (
    <p id={id} className="error-note" role="alert">
      <TriangleExclamationPoint aria-hidden="true" size={15} />
      <span>{children}</span>
    </p>
  );
}

export function Spinner({ size = 16 }: { size?: number }) {
  return <LoaderCircle aria-hidden="true" size={size} className="spinner" />;
}

/**
 * An empty state that says what belongs here and offers the next step.
 * `mark` is a small drawn icon; `action` is usually one button or link.
 */
export function EmptyState({
  mark,
  title,
  children,
  action,
}: {
  mark?: ReactNode;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      {mark ? (
        <div className="empty-mark" aria-hidden="true">
          {mark}
        </div>
      ) : null}
      <h2 className="empty-title">{title}</h2>
      {children ? <p className="empty-body">{children}</p> : null}
      {action ? <div className="empty-action">{action}</div> : null}
    </div>
  );
}

/** Placeholder rows shaped like the list that is loading. */
export function RowSkeleton({ rows = 4, label }: { rows?: number; label: string }) {
  return (
    <div className="skeleton-list" role="status" aria-label={label}>
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="skeleton-row" aria-hidden="true">
          <span className="skeleton-bar" style={{ width: `${34 + ((index * 17) % 28)}%` }} />
          <span className="skeleton-bar skeleton-bar--thin" style={{ width: `${52 + ((index * 23) % 30)}%` }} />
        </div>
      ))}
    </div>
  );
}

export function PageHeader({
  title,
  lede,
  action,
}: {
  title: string;
  lede?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <header className="page-head">
      <div className="min-w-0">
        <h1 className="page-title">{title}</h1>
        {lede ? <p className="page-lede">{lede}</p> : null}
      </div>
      {action ? <div className="page-head-action">{action}</div> : null}
    </header>
  );
}
