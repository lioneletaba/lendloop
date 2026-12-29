import { type ReactNode, ViewTransition } from "react";

/**
 * A template remounts on every tab switch, so this `<ViewTransition>` is the outermost
 * boundary of each page: the old page fades out and the new one settles in.
 * `<Link>` navigations are React transitions, which is what activates it.
 * Browsers without the View Transitions API, and reduced-motion users, get a plain swap.
 */
export default function BoardTemplate({ children }: { children: ReactNode }) {
  return (
    <ViewTransition enter="page-enter" exit="page-exit" default="none">
      <div className="page">{children}</div>
    </ViewTransition>
  );
}
