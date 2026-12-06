/**
 * Pure access-control rules. No I/O: callers load the facts, this decides.
 * Every protected route goes through `resolveAccess` / `canDownload`.
 */

export type BookAccessFacts = {
  id: string;
  status: "draft" | "published" | "archived";
  allowOnlineReading: boolean;
  allowEpubDownload: boolean;
  allowPdfDownload: boolean;
  subscriptionEligible: boolean;
  /** Price 0 means the book is free: readable in full online by anyone (no purchase record). */
  priceCents: number;
};

/** A free book: readable online by everyone; downloads still need an account. */
export function isFreeBook(book: Pick<BookAccessFacts, "priceCents">): boolean {
  return book.priceCents === 0;
}

export type SubscriptionFacts = {
  status: "incomplete" | "trialing" | "active" | "past_due" | "canceled" | "expired";
  currentPeriodEnd: Date | null;
  plan: {
    scope: "all_eligible" | "selected";
    allowsDownloads: boolean;
    /** Book ids explicitly included when scope = "selected". */
    bookIds: ReadonlySet<string> | readonly string[];
  };
};

export type ViewerFacts = {
  /** null for anonymous visitors. */
  userId: string | null;
  isAdmin: boolean;
  /** True if the user has a non-revoked purchase/grant entitlement for this book. */
  ownsBook: boolean;
  subscriptions: readonly SubscriptionFacts[];
};

export type AccessReason = "admin" | "purchase" | "free" | "subscription" | "preview" | "unavailable";

export type Access = {
  /** "full" = whole book; "preview" = only the free preview; "none" = nothing. */
  level: "full" | "preview" | "none";
  reason: AccessReason;
};

export const PAST_DUE_GRACE_MS = 3 * 24 * 60 * 60 * 1000;

function includes(set: ReadonlySet<string> | readonly string[], id: string) {
  return set instanceof Set ? set.has(id) : (set as readonly string[]).includes(id);
}

/** Is this subscription currently granting access at all (ignoring which books)? */
export function isSubscriptionLive(sub: SubscriptionFacts, now: Date): boolean {
  if (!sub.currentPeriodEnd) return false;
  const end = sub.currentPeriodEnd.getTime();
  switch (sub.status) {
    case "active":
    case "trialing":
      return now.getTime() < end;
    case "past_due":
      // Short grace window while the provider retries the card.
      return now.getTime() < end + PAST_DUE_GRACE_MS;
    // A canceled subscription keeps access until the end of the paid period.
    case "canceled":
      return now.getTime() < end;
    default:
      return false;
  }
}

export function subscriptionCoversBook(sub: SubscriptionFacts, book: BookAccessFacts): boolean {
  if (!book.subscriptionEligible) return false;
  if (sub.plan.scope === "all_eligible") return true;
  return includes(sub.plan.bookIds, book.id);
}

function liveCoveringSubscriptions(viewer: ViewerFacts, book: BookAccessFacts, now: Date) {
  return viewer.subscriptions.filter(
    (s) => isSubscriptionLive(s, now) && subscriptionCoversBook(s, book),
  );
}

export function resolveAccess(book: BookAccessFacts, viewer: ViewerFacts, now: Date): Access {
  if (viewer.isAdmin) return { level: "full", reason: "admin" };

  // Unpublished books are invisible to everyone but admins. Archived books stay
  // readable by people who own them, but are no longer sold or previewed.
  if (book.status === "draft") return { level: "none", reason: "unavailable" };
  if (book.status === "archived" && !viewer.ownsBook) {
    return { level: "none", reason: "unavailable" };
  }

  if (!book.allowOnlineReading) {
    // Download-only titles: a preview is still offered online so visitors can sample them.
    // Owners read by downloading.
    return { level: "preview", reason: "preview" };
  }

  if (viewer.userId && viewer.ownsBook) return { level: "full", reason: "purchase" };
  if (isFreeBook(book)) return { level: "full", reason: "free" };
  if (viewer.userId && liveCoveringSubscriptions(viewer, book, now).length > 0) {
    return { level: "full", reason: "subscription" };
  }
  return { level: "preview", reason: "preview" };
}

export type DownloadDecision =
  | { allowed: true; via: "admin" | "purchase" | "free" | "subscription" }
  | { allowed: false; why: "not_signed_in" | "format_not_offered" | "not_entitled" };

export function canDownload(
  book: BookAccessFacts,
  viewer: ViewerFacts,
  format: "epub" | "pdf",
  now: Date,
): DownloadDecision {
  if (!viewer.userId) return { allowed: false, why: "not_signed_in" };
  if (viewer.isAdmin) return { allowed: true, via: "admin" };
  if (book.status === "draft") return { allowed: false, why: "not_entitled" };

  const offered = format === "epub" ? book.allowEpubDownload : book.allowPdfDownload;
  if (!offered) return { allowed: false, why: "format_not_offered" };

  if (viewer.ownsBook) return { allowed: true, via: "purchase" };
  if (book.status === "archived") return { allowed: false, why: "not_entitled" };
  if (isFreeBook(book)) return { allowed: true, via: "free" };

  const subs = liveCoveringSubscriptions(viewer, book, now);
  if (subs.some((s) => s.plan.allowsDownloads)) return { allowed: true, via: "subscription" };
  return { allowed: false, why: "not_entitled" };
}
