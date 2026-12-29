import { auth } from "@clerk/nextjs/server";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { BoardShell } from "@/components/board/BoardShell";

export const metadata: Metadata = {
  title: { default: "Tool Board", template: "%s · LendLoop" },
  robots: { index: false },
};

/**
 * The authenticated workspace.
 *
 * Two UX gates keep signed-out visitors out: `src/proxy.ts` matches `/board(.*)`, and
 * this layout checks the session itself, so the gate does not depend on path matching
 * alone. Neither is the security boundary: every Convex function checks identity and
 * role on the server. The shell then waits for the Convex user row before a page mounts.
 */
export default async function BoardLayout({ children }: { children: ReactNode }) {
  const { userId, redirectToSignIn } = await auth();
  if (!userId) {
    return redirectToSignIn();
  }
  return <BoardShell>{children}</BoardShell>;
}
