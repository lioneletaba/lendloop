"use client";

import Link from "next/link";
import { useEffect } from "react";
import { describeError } from "@/lib/format";

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="board-main">
      <div className="notice-panel" role="alert">
        <h1 className="page-title">Something went wrong</h1>
        <p className="page-lede">{describeError(error)}</p>
        <div className="notice-actions">
          <button type="button" className="btn btn-primary" onClick={reset}>
            Try Again
          </button>
          <Link href="/" className="btn btn-ghost">
            Back to the front page
          </Link>
        </div>
      </div>
    </main>
  );
}
