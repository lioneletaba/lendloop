import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";

// UX gate only: every Convex function re-checks identity and role on the server.
// `/`, `/sign-in(.*)` and `/sign-up(.*)` stay public because only `/board` is matched here.
const isBoardRoute = createRouteMatcher(["/board(.*)"]);

export default clerkMiddleware(async (auth, request) => {
  if (isBoardRoute(request)) {
    await auth.protect();
  }
});

export const config = {
  matcher: [
    // Skip Next.js internals and static files, unless they appear in search params.
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    // Clerk Frontend API proxy path.
    "/__clerk/(.*)",
    // Always run for API routes.
    "/(api|trpc)(.*)",
  ],
};
