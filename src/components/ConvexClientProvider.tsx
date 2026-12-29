"use client";

import { useAuth } from "@clerk/nextjs";
import { ConvexReactClient, useConvexAuth, useMutation } from "convex/react";
import { ConvexProviderWithClerk } from "convex/react-clerk";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { api } from "@convex/_generated/api";
import { getErrorCode } from "@/lib/format";

const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
if (!convexUrl) {
  throw new Error(
    "NEXT_PUBLIC_CONVEX_URL is not set. Run `npx convex dev` or add it to .env.local."
  );
}

const convex = new ConvexReactClient(convexUrl);

/**
 * Where the signed-in person stands with Convex:
 * - `loading`     Clerk or the Convex token exchange is still in flight
 * - `signed-out`  no Clerk session
 * - `unverified`  Clerk has a session but Convex refused its token (issuer or `aud` setup)
 * - `syncing`     `users.ensureCurrent` is creating or refreshing the Convex user row
 * - `ready`       the row exists; user-guarded queries are safe to subscribe
 * - `error`       `users.ensureCurrent` threw (`errorCode` holds the ConvexError code)
 */
export type UserSyncStatus =
  | "loading"
  | "signed-out"
  | "unverified"
  | "syncing"
  | "ready"
  | "error";

interface UserSyncValue {
  status: UserSyncStatus;
  errorCode: string | null;
  retry: () => void;
}

const UserSyncContext = createContext<UserSyncValue>({
  status: "loading",
  errorCode: null,
  retry: () => {},
});

export function useUserSync(): UserSyncValue {
  return useContext(UserSyncContext);
}

type SyncResult =
  | { userId: string; phase: "ready" }
  | { userId: string; phase: "error"; code: string | null };

/**
 * Calls `users.ensureCurrent` once per Convex-authenticated Clerk session, so the Convex
 * user row exists before any `requireUser` query subscribes. The result is keyed by the
 * Clerk user id: switching accounts can never reuse the previous account's "ready".
 */
function UserSyncGate({ children }: { children: ReactNode }) {
  const { isLoaded: clerkLoaded, isSignedIn, userId } = useAuth();
  const { isLoading: convexLoading, isAuthenticated } = useConvexAuth();
  const ensureCurrent = useMutation(api.users.ensureCurrent);
  const [result, setResult] = useState<SyncResult | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!isAuthenticated || !userId) return;
    let cancelled = false;
    ensureCurrent({}).then(
      () => {
        if (!cancelled) setResult({ userId, phase: "ready" });
      },
      (error: unknown) => {
        if (!cancelled) setResult({ userId, phase: "error", code: getErrorCode(error) });
      }
    );
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, userId, ensureCurrent, attempt]);

  const retry = useCallback(() => {
    setResult(null);
    setAttempt((n) => n + 1);
  }, []);

  const value = useMemo<UserSyncValue>(() => {
    const current = result && result.userId === userId ? result : null;
    let status: UserSyncStatus;
    if (!clerkLoaded || convexLoading) status = "loading";
    else if (!isSignedIn) status = "signed-out";
    else if (!isAuthenticated) status = "unverified";
    else if (!current) status = "syncing";
    else status = current.phase;
    return {
      status,
      errorCode: current && current.phase === "error" ? current.code : null,
      retry,
    };
  }, [clerkLoaded, convexLoading, isSignedIn, isAuthenticated, result, userId, retry]);

  return <UserSyncContext.Provider value={value}>{children}</UserSyncContext.Provider>;
}

export function ConvexClientProvider({ children }: { children: ReactNode }) {
  return (
    <ConvexProviderWithClerk client={convex} useAuth={useAuth}>
      <UserSyncGate>{children}</UserSyncGate>
    </ConvexProviderWithClerk>
  );
}
