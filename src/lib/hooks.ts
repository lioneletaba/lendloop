"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getTodayUtc } from "./dates";

/**
 * The current UTC day, re-checked every 30 s so open tabs roll over at 00:00 UTC and
 * every date-aware query re-subscribes with the new day.
 * Pass the server-rendered day as `initial` to keep hydration identical.
 */
export function useTodayUtc(initial?: string): string {
  const [today, setToday] = useState(() => initial ?? getTodayUtc());

  useEffect(() => {
    const sync = () => setToday((prev) => {
      const next = getTodayUtc();
      return next === prev ? prev : next;
    });
    sync();
    const timer = window.setInterval(sync, 30_000);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);

  return today;
}

/** A clock for relative times ("3 minutes ago") that ticks without a page reload. */
export function useNow(intervalMs: number = 30_000): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = window.setInterval(tick, intervalMs);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [intervalMs]);

  return now;
}

/**
 * Keeps the last loaded result on screen while a query re-subscribes with new
 * arguments, so a filter change never flashes a skeleton.
 */
export function useLastDefined<T>(value: T | undefined): { data: T | undefined; isStale: boolean } {
  const [last, setLast] = useState<T | undefined>(value);
  // Adjusting state during render is the supported way to remember a previous value.
  if (value !== undefined && value !== last) {
    setLast(value);
  }
  const data = value !== undefined ? value : last;
  return { data, isStale: value === undefined && data !== undefined };
}

/**
 * State for a native `<dialog>` that keeps its payload after closing, so the content
 * stays rendered while the 180 ms exit transition plays.
 */
export function useDialogState<T>(): {
  open: boolean;
  payload: T | null;
  /** Increments on every `show`, so a form keyed by it starts fresh each time. */
  seq: number;
  show: (payload: T) => void;
  hide: () => void;
} {
  const [state, setState] = useState<{ open: boolean; payload: T | null; seq: number }>({
    open: false,
    payload: null,
    seq: 0,
  });
  const show = useCallback(
    (payload: T) => setState((prev) => ({ open: true, payload, seq: prev.seq + 1 })),
    []
  );
  const hide = useCallback(() => setState((prev) => ({ ...prev, open: false })), []);
  return { open: state.open, payload: state.payload, seq: state.seq, show, hide };
}

/**
 * One choice mirrored into the URL hash (`/board#garden`), so a filter or a section
 * survives a reload and can be shared. The hash is read after mount to keep hydration
 * identical to the server render.
 */
export function useHashChoice<T extends string>(
  allowed: readonly T[],
  fallback: T
): [T, (next: T) => void] {
  const [choice, setChoice] = useState<T>(fallback);
  const allowedRef = useRef(allowed);

  useEffect(() => {
    const read = () => {
      const raw = decodeURIComponent(window.location.hash.replace(/^#/, ""));
      // Skip-link landmark hashes must not clobber the active filter or section choice.
      if (raw === "board-main" || raw === "shelf") return;
      const match = allowedRef.current.find((item) => item === raw);
      setChoice(match ?? fallback);
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, [fallback]);

  const choose = useCallback(
    (next: T) => {
      setChoice(next);
      const url = new URL(window.location.href);
      url.hash = next === fallback ? "" : next;
      window.history.replaceState(window.history.state, "", url);
    },
    [fallback]
  );

  return [choice, choose];
}
