"use client";

import { SignInButton, useAuth } from "@clerk/nextjs";
import { ArrowRight } from "lucide-react";
import Link from "next/link";

/**
 * The one action on the public page. Signed out, it opens Clerk's sign-in as a modal
 * and lands on the board. Signed in, it is a plain link to the board.
 * `initialSignedIn` comes from the server so the first paint already shows the right one.
 */
export function LandingCta({
  variant,
  initialSignedIn,
}: {
  variant: "primary" | "quiet";
  initialSignedIn: boolean;
}) {
  const { isLoaded, isSignedIn } = useAuth();
  const signedIn = isLoaded ? Boolean(isSignedIn) : initialSignedIn;
  const className = variant === "primary" ? "btn btn-primary btn-lg" : "btn btn-ghost";

  if (signedIn) {
    return (
      <Link href="/board" className={className}>
        Open tool board
        <ArrowRight aria-hidden="true" size={variant === "primary" ? 18 : 16} />
      </Link>
    );
  }

  return (
    <SignInButton mode="modal" forceRedirectUrl="/board" signUpForceRedirectUrl="/board">
      <button type="button" className={className}>
        {variant === "primary" ? "Sign in to lend or borrow" : "Sign in"}
      </button>
    </SignInButton>
  );
}
