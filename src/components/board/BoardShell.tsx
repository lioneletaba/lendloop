"use client";

import { SignInButton, useClerk } from "@clerk/nextjs";
import { useQuery } from "convex/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { api } from "@convex/_generated/api";
import { describeErrorCode } from "@/lib/format";
import { useTodayUtc } from "@/lib/hooks";
import { NowProvider } from "../ActivityTimeline";
import { useUserSync } from "../ConvexClientProvider";
import { RowSkeleton } from "../ui/Feedback";
import { ToastProvider } from "../ui/Toast";
import { AccountMenu, type Me } from "./AccountMenu";

const DEMO_MODE = process.env.NEXT_PUBLIC_DEMO_MODE === "true";

const MeContext = createContext<Me | null>(null);

/** The signed-in, synced user. Board pages render only once this exists. */
export function useMe(): Me {
  const me = useContext(MeContext);
  if (!me) throw new Error("useMe must be used inside the board shell");
  return me;
}

const TABS = [
  { href: "/board", label: "All Tools", exact: true },
  { href: "/board/listings", label: "My Listings", exact: false },
  { href: "/board/requests", label: "My Requests", exact: false },
  { href: "/board/incoming", label: "Incoming", exact: false },
] as const;

export function BoardShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { status, errorCode, retry } = useUserSync();
  const todayUtc = useTodayUtc();
  const ready = status === "ready";
  const me = useQuery(api.users.me, ready ? {} : "skip");
  const resyncAttemptedRef = useRef(false);
  const [resyncExhausted, setResyncExhausted] = useState(false);

  useEffect(() => {
    if (me) {
      resyncAttemptedRef.current = false;
      const timer = window.setTimeout(() => setResyncExhausted(false), 0);
      return () => window.clearTimeout(timer);
    }
    if (ready && me === null) {
      if (!resyncAttemptedRef.current) {
        resyncAttemptedRef.current = true;
        retry();
      } else {
        const timer = window.setTimeout(() => setResyncExhausted(true), 0);
        return () => window.clearTimeout(timer);
      }
    }
  }, [ready, me, retry]);

  const effectiveStatus = ready && me === null && resyncExhausted ? "error" : status;
  const effectiveErrorCode =
    effectiveStatus === "error" && !errorCode ? "USER_NOT_SYNCED" : errorCode;
  // Same subscription as the Incoming page; Convex shares it. Feeds the tab's count.
  const incoming = useQuery(api.loans.listIncoming, ready && me ? { todayUtc } : "skip");
  const waiting = incoming?.filter((loan) => loan.status === "pending" && !loan.isExpired).length ?? 0;

  const tabs: Array<{ href: string; label: string; exact: boolean; count?: number }> = [
    ...TABS.map((tab) => (tab.href === "/board/incoming" ? { ...tab, count: waiting } : tab)),
    ...(me?.role === "admin" ? [{ href: "/board/admin", label: "Admin", exact: false }] : []),
  ];

  return (
    <ToastProvider>
      <NowProvider>
        <a href="#board-main" className="skip-link">
          Skip to content
        </a>

        {DEMO_MODE ? (
          <div className="demo-banner" role="note">
            <strong>Demo mode.</strong>{" "}
            <span>
              These are shared test accounts. Anything you add is visible to other reviewers and
              may be reset.
            </span>
          </div>
        ) : null}

        <header className="topbar">
          <div className="topbar-inner">
            <Link href="/board" className="wordmark" aria-label="LendLoop, all tools">
              LendLoop
            </Link>

            <nav aria-label="Board sections" className="tabs">
              {tabs.map((tab) => {
                const active = tab.exact ? pathname === tab.href : pathname.startsWith(tab.href);
                return (
                  <Link
                    key={tab.href}
                    href={tab.href}
                    className="tab"
                    aria-current={active ? "page" : undefined}
                  >
                    {tab.label}
                    {tab.count ? (
                      <span className="tab-count tnum">
                        {tab.count}
                        <span className="sr-only"> waiting for your answer</span>
                      </span>
                    ) : null}
                    {active ? <span className="tab-indicator" aria-hidden="true" /> : null}
                  </Link>
                );
              })}
            </nav>

            <AccountMenu me={me ?? null} demoMode={DEMO_MODE} />
          </div>
        </header>

        <main id="board-main" className="board-main" tabIndex={-1}>
          {me ? (
            <MeContext.Provider value={me}>{children}</MeContext.Provider>
          ) : (
            <SessionState
              status={effectiveStatus}
              errorCode={effectiveErrorCode}
              retry={() => {
                resyncAttemptedRef.current = false;
                setResyncExhausted(false);
                retry();
              }}
            />
          )}
        </main>
      </NowProvider>
    </ToastProvider>
  );
}

/** What the main area shows while there is no synced user yet, or when sync failed. */
function SessionState({
  status,
  errorCode,
  retry,
}: {
  status: ReturnType<typeof useUserSync>["status"];
  errorCode: string | null;
  retry: () => void;
}) {
  const clerk = useClerk();
  const signOut = () => clerk.signOut({ redirectUrl: "/" });

  if (status === "signed-out") {
    return (
      <div className="notice-panel">
        <h1 className="page-title">You&rsquo;re signed out</h1>
        <p className="page-lede">Sign in to see the tool board, your listings and your requests.</p>
        <div className="notice-actions">
          <SignInButton mode="modal" forceRedirectUrl="/board">
            <button type="button" className="btn btn-primary">
              Sign in to lend or borrow
            </button>
          </SignInButton>
          <Link href="/" className="btn btn-ghost">
            Back to the front page
          </Link>
        </div>
      </div>
    );
  }

  if (status === "unverified") {
    return (
      <div className="notice-panel" role="alert">
        <h1 className="page-title">Your session couldn&rsquo;t be confirmed</h1>
        <p className="page-lede">
          You&rsquo;re signed in, but the LendLoop backend didn&rsquo;t accept the session. Reloading
          usually fixes it. If it keeps happening, sign out and back in.
        </p>
        <div className="notice-actions">
          <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
            Reload
          </button>
          <button type="button" className="btn btn-ghost" onClick={signOut}>
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  if (status === "error") {
    const roleProblem = errorCode === "FORBIDDEN";
    return (
      <div className="notice-panel" role="alert">
        <h1 className="page-title">
          {roleProblem ? "This account can\u2019t open the board" : "Your account isn\u2019t set up yet"}
        </h1>
        <p className="page-lede">
          {roleProblem
            ? "The role on this account isn't one LendLoop recognizes, so access is blocked. An admin can correct it."
            : describeErrorCode(errorCode)}
        </p>
        <div className="notice-actions">
          <button type="button" className="btn btn-primary" onClick={retry}>
            Try Again
          </button>
          <button type="button" className="btn btn-ghost" onClick={signOut}>
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="board-loading">
      <div className="skeleton-title" aria-hidden="true" />
      <RowSkeleton rows={5} label="Opening your board" />
    </div>
  );
}
