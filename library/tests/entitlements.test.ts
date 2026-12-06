import { describe, expect, it } from "vitest";
import {
  canDownload,
  PAST_DUE_GRACE_MS,
  resolveAccess,
  type BookAccessFacts,
  type SubscriptionFacts,
  type ViewerFacts,
} from "@/domain/entitlements";

const now = new Date("2026-06-01T12:00:00Z");
const day = 24 * 60 * 60 * 1000;

const book = (over: Partial<BookAccessFacts> = {}): BookAccessFacts => ({
  id: "b1",
  status: "published",
  allowOnlineReading: true,
  allowEpubDownload: true,
  allowPdfDownload: false,
  subscriptionEligible: true,
  priceCents: 999,
  ...over,
});

const sub = (over: Partial<SubscriptionFacts> = {}): SubscriptionFacts => ({
  status: "active",
  currentPeriodEnd: new Date(now.getTime() + 10 * day),
  plan: { scope: "all_eligible", allowsDownloads: false, bookIds: [] },
  ...over,
});

const viewer = (over: Partial<ViewerFacts> = {}): ViewerFacts => ({
  userId: "u1",
  isAdmin: false,
  ownsBook: false,
  subscriptions: [],
  ...over,
});

describe("resolveAccess", () => {
  it("gives anonymous visitors the preview only", () => {
    expect(resolveAccess(book(), viewer({ userId: null }), now)).toEqual({ level: "preview", reason: "preview" });
  });

  it("gives owners full access", () => {
    expect(resolveAccess(book(), viewer({ ownsBook: true }), now).level).toBe("full");
  });

  it("gives full access through an active subscription that covers the book", () => {
    expect(resolveAccess(book(), viewer({ subscriptions: [sub()] }), now)).toEqual({
      level: "full",
      reason: "subscription",
    });
  });

  it("removes subscription access once the period has ended", () => {
    const expired = sub({ currentPeriodEnd: new Date(now.getTime() - 1) });
    expect(resolveAccess(book(), viewer({ subscriptions: [expired] }), now).level).toBe("preview");
    expect(resolveAccess(book(), viewer({ subscriptions: [sub({ status: "expired" })] }), now).level).toBe("preview");
  });

  it("keeps purchased books readable after a subscription expires", () => {
    const expired = sub({ status: "expired" });
    expect(resolveAccess(book(), viewer({ ownsBook: true, subscriptions: [expired] }), now)).toEqual({
      level: "full",
      reason: "purchase",
    });
  });

  it("does not let a subscription unlock ineligible books", () => {
    expect(resolveAccess(book({ subscriptionEligible: false }), viewer({ subscriptions: [sub()] }), now).level).toBe(
      "preview",
    );
  });

  it("respects selected-books plans", () => {
    const selected = (ids: string[]) =>
      sub({ plan: { scope: "selected", allowsDownloads: false, bookIds: new Set(ids) } });
    expect(resolveAccess(book(), viewer({ subscriptions: [selected(["b1"])] }), now).level).toBe("full");
    expect(resolveAccess(book(), viewer({ subscriptions: [selected(["other"])] }), now).level).toBe("preview");
  });

  it("allows a short grace period for past-due subscriptions, then withdraws access", () => {
    const end = new Date(now.getTime() - 1 * day);
    const pastDue = sub({ status: "past_due", currentPeriodEnd: end });
    expect(resolveAccess(book(), viewer({ subscriptions: [pastDue] }), now).level).toBe("full");
    const later = new Date(end.getTime() + PAST_DUE_GRACE_MS + 1);
    expect(resolveAccess(book(), viewer({ subscriptions: [pastDue] }), later).level).toBe("preview");
  });

  it("keeps canceled subscriptions working until the paid period ends", () => {
    const canceled = sub({ status: "canceled" });
    expect(resolveAccess(book(), viewer({ subscriptions: [canceled] }), now).level).toBe("full");
  });

  it("never grants anything for incomplete subscriptions", () => {
    expect(resolveAccess(book(), viewer({ subscriptions: [sub({ status: "incomplete" })] }), now).level).toBe(
      "preview",
    );
  });

  it("hides drafts from everyone but admins", () => {
    expect(resolveAccess(book({ status: "draft" }), viewer({ ownsBook: true }), now).level).toBe("none");
    expect(resolveAccess(book({ status: "draft" }), viewer({ isAdmin: true }), now).level).toBe("full");
  });

  it("keeps archived books readable for owners only", () => {
    expect(resolveAccess(book({ status: "archived" }), viewer({ ownsBook: true }), now).level).toBe("full");
    expect(resolveAccess(book({ status: "archived" }), viewer({ subscriptions: [sub()] }), now).level).toBe("none");
  });

  it("ignores ownership flags for anonymous viewers", () => {
    expect(resolveAccess(book(), viewer({ userId: null, ownsBook: true }), now).level).toBe("preview");
  });
});

describe("canDownload", () => {
  it("requires sign-in", () => {
    expect(canDownload(book(), viewer({ userId: null }), "epub", now)).toEqual({ allowed: false, why: "not_signed_in" });
  });

  it("only offers formats the owner enabled", () => {
    expect(canDownload(book(), viewer({ ownsBook: true }), "pdf", now)).toEqual({
      allowed: false,
      why: "format_not_offered",
    });
    expect(canDownload(book(), viewer({ ownsBook: true }), "epub", now)).toEqual({ allowed: true, via: "purchase" });
  });

  it("lets subscribers download only when the plan allows downloads", () => {
    const noDl = sub();
    const dl = sub({ plan: { scope: "all_eligible", allowsDownloads: true, bookIds: [] } });
    expect(canDownload(book(), viewer({ subscriptions: [noDl] }), "epub", now).allowed).toBe(false);
    expect(canDownload(book(), viewer({ subscriptions: [dl] }), "epub", now)).toEqual({
      allowed: true,
      via: "subscription",
    });
  });
});

describe("free books (price 0)", () => {
  const free = book({ priceCents: 0, allowEpubDownload: true, allowPdfDownload: false });
  it("are readable in full by anyone, including visitors without an account", () => {
    expect(resolveAccess(free, viewer({ userId: null }), now)).toEqual({ level: "full", reason: "free" });
    expect(resolveAccess(free, viewer(), now)).toEqual({ level: "full", reason: "free" });
  });
  it("are not readable when drafted or archived (unless owned)", () => {
    expect(resolveAccess({ ...free, status: "draft" }, viewer(), now).level).toBe("none");
    expect(resolveAccess({ ...free, status: "archived" }, viewer(), now).level).toBe("none");
  });
  it("offer only a preview online when online reading is switched off", () => {
    expect(resolveAccess({ ...free, allowOnlineReading: false }, viewer(), now).level).toBe("preview");
  });
  it("need sign-in to download and respect the book's download settings", () => {
    expect(canDownload(free, viewer({ userId: null }), "epub", now)).toEqual({ allowed: false, why: "not_signed_in" });
    expect(canDownload(free, viewer(), "epub", now)).toEqual({ allowed: true, via: "free" });
    expect(canDownload(free, viewer(), "pdf", now)).toEqual({ allowed: false, why: "format_not_offered" });
    expect(canDownload({ ...free, status: "archived" }, viewer(), "epub", now).allowed).toBe(false);
  });
  it("a paid book is not treated as free", () => {
    expect(resolveAccess(book(), viewer(), now).level).toBe("preview");
    expect(canDownload(book(), viewer(), "epub", now).allowed).toBe(false);
  });
});
