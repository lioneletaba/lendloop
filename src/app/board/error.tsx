"use client";

import Link from "next/link";
import { useEffect } from "react";
import { describeError } from "@/lib/format";

export default function BoardError({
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
    <div className="notice-panel" role="alert">
      <h1 className="page-title">This page didn&rsquo;t load</h1>
      <p className="page-lede">{describeError(error)}</p>
      <div className="notice-actions">
        <button type="button" className="btn btn-primary" onClick={reset}>
          Try Again
        </button>
        <Link href="/board" className="btn btn-ghost">
          Back to All Tools
        </Link>
      </div>
    </div>
  );
}
