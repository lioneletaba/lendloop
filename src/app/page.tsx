import { auth } from "@clerk/nextjs/server";
import { fetchQuery } from "convex/nextjs";
import { api } from "@convex/_generated/api";
import { LandingCta } from "@/components/landing/LandingCta";
import { LoanSlip } from "@/components/landing/LoanSlip";
import { PublicShelf, type ShelfTool } from "@/components/landing/PublicShelf";
import { getTodayUtc } from "@/lib/dates";

// The shelf is live data and `todayUtc` changes every day, so this page renders per
// request. Nothing is fetched at build time.
export const dynamic = "force-dynamic";

const SHELF_TIMEOUT_MS = 2_500;

/**
 * Server-side first paint of the public shelf. `tools.listPublic` returns only
 * `{ name, category }`. Any failure (Convex not running, a slow network, a missing
 * URL) resolves to `null`, and the client subscription takes over.
 */
async function loadShelf(todayUtc: string): Promise<ShelfTool[] | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), SHELF_TIMEOUT_MS);
    });
    return await Promise.race([fetchQuery(api.tools.listPublic, { todayUtc }), timeout]);
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function readSignedIn(): Promise<boolean> {
  try {
    const { userId } = await auth();
    return Boolean(userId);
  } catch {
    return false;
  }
}

export default async function LandingPage() {
  const todayUtc = getTodayUtc();
  const [initialTools, signedIn] = await Promise.all([loadShelf(todayUtc), readSignedIn()]);

  return (
    <div className="landing">
      <a href="#shelf" className="skip-link">
        Skip to the shelf
      </a>

      <header className="landing-top">
        <span className="wordmark wordmark--lg">LendLoop</span>
        <LandingCta variant="quiet" initialSignedIn={signedIn} />
      </header>

      <main>
        <section className="hero" aria-labelledby="hero-title">
          <h1 id="hero-title" className="hero-title">
            <span>Borrow what you need.</span> <em>Lend what you don&rsquo;t.</em>
          </h1>

          <div className="hero-grid">
            <div className="hero-pitch">
              <p className="hero-lede">
                LendLoop is the shared tool shelf for your street. See what&rsquo;s free today, ask
                for the dates you need, and the owner says yes or no.
              </p>
              <LandingCta variant="primary" initialSignedIn={signedIn} />
              <p className="hero-fine">No payments, no deposits. A name, two dates and a return.</p>
            </div>

            <PublicShelf initialTools={initialTools} initialTodayUtc={todayUtc} />
          </div>
        </section>

        <section className="how" aria-labelledby="how-title">
          <div className="how-inner">
            <LoanSlip todayUtc={todayUtc} />

            <div className="how-copy">
              <h2 id="how-title" className="display-2">
                How a loan goes
              </h2>
              <ol className="steps">
                <li>
                  <h3>Pick your dates</h3>
                  <p>
                    Choose a pick-up day and a return day, up to 30 days apart. The owner is
                    notified with your request.
                  </p>
                </li>
                <li>
                  <h3>The owner decides</h3>
                  <p>
                    They approve or decline. Approved dates are blocked, so the same drill is never
                    promised to two people for the same weekend.
                  </p>
                </li>
                <li>
                  <h3>Bring it back</h3>
                  <p>
                    The owner marks it returned and it goes back on the shelf. Run late, and a
                    daily overdue reminder is triggered until it&rsquo;s home.
                  </p>
                </li>
              </ol>
            </div>
          </div>
        </section>

        <section className="keeps" aria-labelledby="keeps-title">
          <h2 id="keeps-title" className="display-2">
            What the loop keeps track of, so you don&rsquo;t have to
          </h2>
          <dl className="keeps-list">
            <div>
              <dt>Who has what, until when</dt>
              <dd>
                Every tool shows whether it&rsquo;s available or out on loan, and the day it&rsquo;s
                due back.
              </dd>
            </div>
            <div>
              <dt>The notifications nobody wants to write</dt>
              <dd>
                A request, an approval, a decline, a return: each one triggers a single automated
                notification for the person who needs to know.
              </dd>
            </div>
            <div>
              <dt>Who&rsquo;s been a good lender</dt>
              <dd>
                Neighborhood admins can mark someone a Trusted Lender. The badge sits next to their
                name on every tool they list.
              </dd>
            </div>
            <div>
              <dt>Your privacy</dt>
              <dd>
                Neighbors see your name and your tools. Your email address is used to notify you
                and is never shown on the board.
              </dd>
            </div>
          </dl>
        </section>

        <section className="closing" aria-labelledby="closing-title">
          <h2 id="closing-title" className="closing-title">
            Got a ladder that mostly leans on a wall?
          </h2>
          <p className="closing-lede">
            Put it on the shelf. A listing is a name, a category, its condition and a sentence
            about it.
          </p>
          <LandingCta variant="primary" initialSignedIn={signedIn} />
        </section>
      </main>

      <footer className="landing-foot">
        <span className="wordmark">LendLoop</span>
        <span>A neighborhood lending board built with Next.js, Convex, Clerk and n8n.</span>
      </footer>
    </div>
  );
}
