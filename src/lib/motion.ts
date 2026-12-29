import { flushSync } from "react-dom";

/**
 * Native browser motion only: no animation library.
 *
 * Two mechanisms are used side by side and never for the same update:
 * - React's `<ViewTransition>` for updates React already runs as transitions
 *   (route changes between board tabs, deferred loan lists).
 * - `runViewTransition` below for immediate, user-driven state changes
 *   (category filter, admin section switch) where the DOM must change inside
 *   the `document.startViewTransition` callback.
 */

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function supportsViewTransitions(): boolean {
  return typeof document !== "undefined" && "startViewTransition" in document;
}

/**
 * Runs a synchronous state update inside a View Transition when the browser supports
 * it and the person has not asked for reduced motion. Otherwise the update just runs.
 * The update is flushed synchronously so the browser captures the new DOM.
 */
export function runViewTransition(update: () => void): void {
  if (!supportsViewTransitions() || prefersReducedMotion()) {
    update();
    return;
  }
  try {
    document.startViewTransition(() => {
      flushSync(update);
    });
  } catch {
    // A transition that cannot start must never block the state change itself.
    update();
  }
}

/**
 * A stable, valid CSS identifier for `view-transition-name`, e.g. `loan-jd7f3k2`.
 * Anything outside [A-Za-z0-9_-] is dropped so an id can never break out of the ident.
 */
export function toTransitionName(prefix: string, id: string): string {
  const safePrefix = prefix.replace(/[^a-zA-Z_-]/g, "") || "vt";
  const safeId = id.replace(/[^a-zA-Z0-9_-]/g, "");
  return `${safePrefix}-${safeId || "x"}`;
}
