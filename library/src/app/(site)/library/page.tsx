import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { BookGrid } from "@/components/BookCard";
import { BookCover } from "@/components/BookCover";
import { formatDate } from "@/lib/format";
import { personalLibrary } from "@/server/account/library";
import { getCurrentUser } from "@/server/auth/viewer";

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
  const lib = await personalLibrary(viewer.id);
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
        {lib.owned.length > 0 ? (
          <div className="mt-5">
            <BookGrid books={lib.owned} />
          </div>
        ) : (
          <p className="mt-3 text-ink-soft">Books you buy are yours to keep and will be listed here. Checkout isn’t open yet.</p>
        )}
      </section>

      <section aria-labelledby="membership-h" className="mt-12">
        <h2 id="membership-h" className="text-3xl text-ink">Membership</h2>
        {lib.memberships.length > 0 ? (
          <ul className="mt-4 grid gap-3">
            {lib.memberships.map((m, i) => (
              <li key={i} className="card flex flex-wrap items-center justify-between gap-3 p-4">
                <div>
                  <p className="font-medium text-ink">{m.planName}</p>
                  <p className="text-sm text-muted">
                    {STATUS[m.status] ?? m.status}
                    {m.currentPeriodEnd ? ` · ${m.live && !m.cancelAtPeriodEnd && m.status !== "canceled" ? "renews" : "access until"} ${formatDate(m.currentPeriodEnd)}` : ""}
                  </p>
                </div>
                {m.live ? (
                  <Link href="/store?access=subscription" className="btn btn-secondary">
                    Books included
                  </Link>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-ink-soft">You don’t have a membership. Memberships aren’t on sale yet.</p>
        )}
        {liveMembership ? <p className="mt-3 text-sm text-muted">Membership books can be read online while your membership is active.</p> : null}
      </section>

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
