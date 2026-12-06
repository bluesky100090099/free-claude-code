import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { BookGrid } from "@/components/BookCard";
import { BookCover } from "@/components/BookCover";
import { formatDate } from "@/lib/format";
import { personalLibrary } from "@/server/account/library";
import { getCurrentUser } from "@/server/auth/viewer";
import { checkoutMode } from "@/server/payments/request";
import { ActionButton } from "../checkout/ActionButton";
import { cancelMembershipAction, simulateMembershipAction } from "../checkout/actions";

export const metadata: Metadata = { title: "My library", robots: { index: false } };

const STATUS: Record<string, string> = {
  active: "Active",
  trialing: "Trial",
  past_due: "Payment overdue",
  canceled: "Cancelled",
  expired: "Ended",
};

export default async function LibraryPage({ searchParams }: PageProps<"/library">) {
  const sp = await searchParams;
  const viewer = await getCurrentUser();
  if (!viewer) redirect(sp.error ? "/sign-in?error=verification&next=/library" : "/sign-in?next=/library");
  const [lib, mode] = await Promise.all([personalLibrary(viewer.id), checkoutMode()]);
  const liveMembership = lib.memberships.find((m) => m.live);
  const empty = lib.owned.length === 0 && lib.saved.length === 0 && lib.inProgress.length === 0 && lib.memberships.length === 0;

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
      <p className="eyebrow">Your shelves</p>
      <h1 className="mt-2 text-5xl text-ink">My library</h1>
      {sp.welcome ? (
        <p role="status" className="mt-4 rounded-xl border border-moss/30 bg-moss/5 p-4 text-ink-soft">
          Welcome, {viewer.name}! Your email is confirmed and your account is ready.
        </p>
      ) : null}

      {empty ? (
        <div className="card mt-8 p-8 text-center">
          <p className="text-lg text-ink">Your shelves are empty for now.</p>
          <p className="mt-2 text-ink-soft">Books you buy, save for later or start reading will appear here.</p>
          <Link href="/store" className="btn btn-primary mt-6">
            Browse the bookstore
          </Link>
        </div>
      ) : null}

      {lib.inProgress.length > 0 ? (
        <section aria-labelledby="reading-h" className="mt-10">
          <h2 id="reading-h" className="text-3xl text-ink">Continue reading</h2>
          <ul className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {lib.inProgress.map(({ book, percent, updatedAt }) => (
              <li key={book.id} className="card flex gap-4 p-4">
                <div className="w-16 shrink-0">
                  <BookCover {...book} size="sm" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-display text-xl text-ink">{book.title}</p>
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-line/60" role="progressbar" aria-label={`${book.title} reading progress`} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
                    <div className="h-full bg-brass" style={{ width: `${percent}%` }} />
                  </div>
                  <p className="mt-1 text-xs text-muted">
                    {percent}% · {formatDate(updatedAt)}
                  </p>
                  <Link href={`/read/${book.slug}`} className="btn btn-primary mt-3 min-h-9 px-4 py-1 text-sm">
                    Continue
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="owned-h" className="mt-12">
        <h2 id="owned-h" className="text-3xl text-ink">Your books</h2>
        <p className="mt-1 text-sm text-muted">Bought or given to you: yours to keep, whatever happens to a membership.</p>
        {lib.owned.length > 0 ? (
          <div className="mt-5" data-testid="owned-books">
            <BookGrid books={lib.owned} />
            {lib.owned.some((b) => b.source === "grant") ? (
              <p className="mt-3 text-sm text-muted">
                Given by the library: {lib.owned.filter((b) => b.source === "grant").map((b) => b.title).join(", ")}.
              </p>
            ) : null}
          </div>
        ) : (
          <p className="mt-3 text-ink-soft">Books you buy are yours to keep and will be listed here.{mode === "closed" ? " Checkout isn’t open yet." : ""}</p>
        )}
      </section>

      {lib.downloads.length > 0 ? (
        <section aria-labelledby="downloads-h" className="mt-12">
          <h2 id="downloads-h" className="text-3xl text-ink">Downloads</h2>
          <ul className="mt-4 grid gap-2" data-testid="download-list">
            {lib.downloads.map(({ book, formats }) => (
              <li key={book.id} className="card flex flex-wrap items-center justify-between gap-3 p-3">
                <span className="font-medium text-ink">{book.title}</span>
                <span className="flex gap-2">
                  {formats.map((f) => (
                    <a key={f} href={`/api/read/${book.id}/download?format=${f}`} className="btn btn-secondary min-h-9 px-4 py-1 text-sm" download>
                      {f.toUpperCase()}
                    </a>
                  ))}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-sm text-muted">
            <Link href="/account/purchases" className="underline">
              Purchase and download history
            </Link>
          </p>
        </section>
      ) : null}

      <section aria-labelledby="membership-h" className="mt-12">
        <h2 id="membership-h" className="text-3xl text-ink">Membership</h2>
        {lib.memberships.length > 0 ? (
          <ul className="mt-4 grid gap-3" data-testid="memberships">
            {lib.memberships.map((m) => (
              <li key={m.id} className="card p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-medium text-ink">
                      {m.planName}
                      {m.provider === "manual" ? <span className="ml-2 text-xs text-muted">(given by the library)</span> : null}
                      {m.provider === "sandbox" ? <span className="ml-2 rounded-full bg-parchment px-2 py-0.5 text-xs">Test</span> : null}
                    </p>
                    <p className="text-sm text-muted" data-testid="membership-status">
                      {STATUS[m.status] ?? m.status}
                      {m.currentPeriodEnd ? ` · ${m.live && !m.cancelAtPeriodEnd && m.status !== "canceled" && m.provider !== "manual" ? "renews" : "access until"} ${formatDate(m.currentPeriodEnd)}` : ""}
                      {m.live && m.cancelAtPeriodEnd && m.provider !== "manual" ? " · won’t renew" : ""}
                    </p>
                  </div>
                  {m.live && m.provider !== "manual" && !m.cancelAtPeriodEnd && mode !== "closed" ? (
                    <ActionButton action={cancelMembershipAction} fields={{ subscriptionId: m.id }} label="Cancel at end of period" className="btn btn-secondary" testId="cancel-membership" />
                  ) : null}
                </div>
                {m.live && m.provider === "sandbox" && mode === "test" ? (
                  <div className="mt-3 rounded-xl border border-dashed border-brass p-3" data-testid="sandbox-membership-controls">
                    <p className="text-xs font-semibold uppercase tracking-wide">Test controls (sandbox only)</p>
                    <p className="text-xs text-muted">Stand-ins for what a payment provider does on its own schedule. No real money.</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {!m.cancelAtPeriodEnd ? <ActionButton action={simulateMembershipAction} fields={{ subscriptionId: m.id, simulate: "renew" }} label="Simulate renewal" className="btn btn-secondary min-h-9 px-3 py-1 text-sm" /> : null}
                      <ActionButton action={simulateMembershipAction} fields={{ subscriptionId: m.id, simulate: "fail" }} label="Simulate failed payment" className="btn btn-secondary min-h-9 px-3 py-1 text-sm" />
                      <ActionButton action={simulateMembershipAction} fields={{ subscriptionId: m.id, simulate: "end" }} label="Simulate period end" className="btn btn-secondary min-h-9 px-3 py-1 text-sm" />
                    </div>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-ink-soft">
            You don’t have a membership.{" "}
            {mode === "closed" ? (
              "Memberships aren’t on sale yet."
            ) : (
              <Link href="/store?access=subscription" className="underline">
                See the books included
              </Link>
            )}
          </p>
        )}
        {liveMembership ? <p className="mt-3 text-sm text-muted">Membership books can be read online while your membership is active. They aren’t yours to keep.</p> : null}
      </section>

      {lib.membershipBooks.length > 0 ? (
        <section aria-labelledby="included-h" className="mt-12">
          <h2 id="included-h" className="text-3xl text-ink">Included in your membership</h2>
          <p className="mt-1 text-sm text-muted">Readable while your membership is active.</p>
          <div className="mt-5" data-testid="membership-books">
            <BookGrid books={lib.membershipBooks} />
          </div>
        </section>
      ) : null}

      <section aria-labelledby="saved-h" className="mt-12">
        <h2 id="saved-h" className="text-3xl text-ink">Saved for later</h2>
        {lib.saved.length > 0 ? (
          <div className="mt-5">
            <BookGrid books={lib.saved} />
          </div>
        ) : (
          <p className="mt-3 text-ink-soft">Use “Save for later” on any book’s page to keep it here.</p>
        )}
      </section>
    </div>
  );
}
