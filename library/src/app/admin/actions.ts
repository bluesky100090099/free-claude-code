"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  createDraftBook,
  deleteDraftBook,
  setBookContributors,
  setBookGenres,
  setBookStatus,
  updateBookMetadata,
  updatePreview,
  type BookStatus,
  type PreviewInput,
} from "@/server/admin/books";
import { deleteContributor, deleteGenre, saveContributor, saveGenre } from "@/server/admin/catalog";
import { createCoupon, setCouponActive } from "@/server/admin/coupons";
import { AdminInputError } from "@/server/admin/errors";
import { clientIp } from "@/server/http/client-ip";
import { AdminDenied, requireAdminAction, type Admin } from "@/server/admin/guard";
import { addManualMembership, endManualMembership, grantBook, savePlan, setEntitlementRevoked } from "@/server/admin/members";

/*
 * Admin server actions. Each one checks, on the server and on every call, that the caller
 * is an administrator (requireAdminAction) before reading the form: a Server Action can be
 * invoked by anyone who knows its id, so hiding the admin pages is never relied on.
 * None of these actions accepts a role: administrator rights are managed only by the
 * command-line provisioning tool.
 */

export type AdminActionState = { ok: boolean; message: string; fields?: Record<string, string>; data?: Record<string, unknown> } | null;

/** The caller's address for the activity log, read the same trusted way as for rate limits. */
async function ip() {
  return clientIp(await headers());
}

async function run(fn: (admin: Admin, ctx: { ip: string | null }) => Promise<AdminActionState | void>, success: string): Promise<AdminActionState> {
  let admin: Admin;
  try {
    admin = await requireAdminAction();
  } catch (e) {
    if (e instanceof AdminDenied) return { ok: false, message: e.message };
    throw e;
  }
  try {
    return (await fn(admin, { ip: await ip() })) ?? { ok: true, message: success };
  } catch (e) {
    if (e instanceof AdminInputError) return { ok: false, message: e.message, fields: e.fields };
    console.error("[admin action]", e);
    return { ok: false, message: "Something went wrong on the server. Nothing was saved; try again." };
  }
}

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
const bool = (f: FormData, k: string) => f.get(k) === "on" || f.get(k) === "true" || f.get(k) === "1";
const opt = (f: FormData, k: string) => {
  const v = str(f, k).trim();
  return v === "" ? undefined : v;
};

// ─── Books ───────────────────────────────────────────────────────────────────────────────

export async function createBookAction(_prev: AdminActionState, form: FormData): Promise<AdminActionState> {
  let id: string | null = null;
  const state = await run(async (admin, ctx) => {
    id = (await createDraftBook(admin, { title: str(form, "title") }, ctx)).id;
  }, "Draft created.");
  if (id) redirect(`/admin/books/${id}?created=1`);
  return state;
}

export async function saveBookMetadataAction(_prev: AdminActionState, form: FormData): Promise<AdminActionState> {
  const bookId = str(form, "bookId");
  return run(async (admin, ctx) => {
    await updateBookMetadata(
      admin,
      bookId,
      {
        title: str(form, "title"),
        subtitle: str(form, "subtitle"),
        slug: str(form, "slug"),
        description: str(form, "description"),
        synopsis: str(form, "synopsis"),
        language: str(form, "language"),
        publishedOn: str(form, "publishedOn"),
        pageCount: str(form, "pageCount"),
        price: str(form, "price"),
        currency: str(form, "currency"),
        coverColor: str(form, "coverColor"),
        coverAccent: str(form, "coverAccent"),
        allowOnlineReading: bool(form, "allowOnlineReading"),
        allowEpubDownload: bool(form, "allowEpubDownload"),
        allowPdfDownload: bool(form, "allowPdfDownload"),
        subscriptionEligible: bool(form, "subscriptionEligible"),
        purchasable: bool(form, "purchasable"),
        featured: bool(form, "featured"),
      },
      ctx,
    );
    revalidatePath(`/admin/books/${bookId}`);
    revalidatePath("/", "layout");
  }, "Book details saved.");
}

export async function changeBookStatusAction(_prev: AdminActionState, form: FormData): Promise<AdminActionState> {
  const bookId = str(form, "bookId");
  const target = str(form, "status") as BookStatus;
  if (!["draft", "published", "archived"].includes(target)) return { ok: false, message: "Unknown status." };
  return run(async (admin, ctx) => {
    await setBookStatus(admin, bookId, target, ctx);
    revalidatePath("/", "layout");
    return { ok: true, message: { published: "Published. The book is now in the store.", draft: "Moved back to drafts. It’s hidden from the store.", archived: "Archived. It’s hidden from the store; readers who own it keep it." }[target] };
  }, "Saved.");
}

export async function deleteBookAction(_prev: AdminActionState, form: FormData): Promise<AdminActionState> {
  const bookId = str(form, "bookId");
  if (str(form, "confirm") !== "delete") return { ok: false, message: "Type “delete” to confirm.", fields: { confirm: "Type “delete” to confirm." } };
  let done = false;
  const state = await run(async (admin, ctx) => {
    await deleteDraftBook(admin, bookId, ctx);
    done = true;
  }, "Draft deleted.");
  if (done) {
    revalidatePath("/admin/books");
    redirect("/admin/books?deleted=1");
  }
  return state;
}

export async function saveBookCreditsAction(_prev: AdminActionState, form: FormData): Promise<AdminActionState> {
  const bookId = str(form, "bookId");
  const ids = form.getAll("contributorId").map(String);
  const roles = form.getAll("role").map(String);
  const credits = ids.map((contributorId, i) => ({ contributorId, role: roles[i] ?? "" })).filter((c) => c.contributorId !== "");
  return run(async (admin, ctx) => {
    await setBookContributors(admin, bookId, credits, ctx);
    revalidatePath(`/admin/books/${bookId}`);
    revalidatePath("/", "layout");
  }, "Contributors saved.");
}

export async function saveBookGenresAction(_prev: AdminActionState, form: FormData): Promise<AdminActionState> {
  const bookId = str(form, "bookId");
  return run(async (admin, ctx) => {
    await setBookGenres(admin, bookId, form.getAll("genreId").map(String), ctx);
    revalidatePath(`/admin/books/${bookId}`);
    revalidatePath("/", "layout");
  }, "Categories saved.");
}

export async function saveBookPreviewAction(_prev: AdminActionState, form: FormData): Promise<AdminActionState> {
  const bookId = str(form, "bookId");
  const mode = str(form, "mode");
  const input = { mode, percent: opt(form, "percent"), chapters: opt(form, "chapters"), chapterIndex: opt(form, "chapterNumber"), blockIndex: opt(form, "blockIndex"), page: opt(form, "page") };
  // The form counts sections from 1; the boundary stores a 0-based index.
  if (input.chapterIndex !== undefined && /^\d+$/.test(input.chapterIndex)) input.chapterIndex = String(Number(input.chapterIndex) - 1);
  return run(async (admin, ctx) => {
    const summary = await updatePreview(admin, bookId, input as unknown as PreviewInput, ctx);
    revalidatePath(`/admin/books/${bookId}`);
    const words = [summary.epub, summary.pdf].filter(Boolean).join(" ");
    return { ok: true, message: `Preview saved. ${words || "Upload a file to see what readers will get."}${summary.empty ? " Visitors won’t see any free preview." : ""}` };
  }, "Preview saved.");
}

// ─── Contributors and categories ─────────────────────────────────────────────────────────

export async function saveContributorAction(_prev: AdminActionState, form: FormData): Promise<AdminActionState> {
  const id = opt(form, "id") ?? null;
  return run(async (admin, ctx) => {
    await saveContributor(admin, id, { name: str(form, "name"), slug: str(form, "slug"), bio: str(form, "bio") }, ctx);
    revalidatePath("/admin/contributors");
    revalidatePath("/", "layout");
  }, id ? "Contributor saved." : "Contributor added.");
}

export async function deleteContributorAction(_prev: AdminActionState, form: FormData): Promise<AdminActionState> {
  return run(async (admin, ctx) => {
    await deleteContributor(admin, str(form, "id"), ctx);
    revalidatePath("/admin/contributors");
  }, "Contributor deleted.");
}

export async function saveGenreAction(_prev: AdminActionState, form: FormData): Promise<AdminActionState> {
  const id = opt(form, "id") ?? null;
  return run(async (admin, ctx) => {
    await saveGenre(admin, id, { name: str(form, "name"), slug: str(form, "slug") }, ctx);
    revalidatePath("/admin/categories");
    revalidatePath("/", "layout");
  }, id ? "Category saved." : "Category added.");
}

export async function deleteGenreAction(_prev: AdminActionState, form: FormData): Promise<AdminActionState> {
  return run(async (admin, ctx) => {
    await deleteGenre(admin, str(form, "id"), ctx);
    revalidatePath("/admin/categories");
  }, "Category deleted.");
}

// ─── Readers' access ─────────────────────────────────────────────────────────────────────

export async function grantBookAction(_prev: AdminActionState, form: FormData): Promise<AdminActionState> {
  const userId = str(form, "userId");
  return run(async (admin, ctx) => {
    await grantBook(admin, userId, str(form, "bookId"), ctx);
    revalidatePath(`/admin/users/${userId}`);
  }, "Access granted.");
}

export async function setEntitlementAction(_prev: AdminActionState, form: FormData): Promise<AdminActionState> {
  const revoke = str(form, "revoke") === "1";
  return run(async (admin, ctx) => {
    await setEntitlementRevoked(admin, str(form, "entitlementId"), revoke, ctx);
    revalidatePath(`/admin/users/${str(form, "userId")}`);
  }, revoke ? "Access revoked." : "Access restored.");
}

export async function addMembershipAction(_prev: AdminActionState, form: FormData): Promise<AdminActionState> {
  const userId = str(form, "userId");
  return run(async (admin, ctx) => {
    await addManualMembership(admin, userId, { planId: str(form, "planId"), periodEnd: str(form, "periodEnd") }, ctx);
    revalidatePath(`/admin/users/${userId}`);
  }, "Membership added. No payment was taken.");
}

export async function endMembershipAction(_prev: AdminActionState, form: FormData): Promise<AdminActionState> {
  return run(async (admin, ctx) => {
    await endManualMembership(admin, str(form, "subscriptionId"), ctx);
    revalidatePath(`/admin/users/${str(form, "userId")}`);
  }, "Membership ended.");
}

export async function savePlanAction(_prev: AdminActionState, form: FormData): Promise<AdminActionState> {
  const id = opt(form, "id") ?? null;
  return run(async (admin, ctx) => {
    await savePlan(
      admin,
      id,
      {
        name: str(form, "name"),
        slug: str(form, "slug"),
        description: str(form, "description"),
        price: str(form, "price"),
        currency: str(form, "currency"),
        interval: str(form, "interval") as "month",
        scope: str(form, "scope") as "selected",
        includesNewReleases: bool(form, "includesNewReleases"),
        allowsDownloads: bool(form, "allowsDownloads"),
        active: bool(form, "active"),
        bookIds: form.getAll("bookId").map(String),
      },
      ctx,
    );
    revalidatePath("/admin/memberships");
    revalidatePath("/", "layout");
  }, id ? "Plan saved." : "Plan created.");
}

// ─── Orders ──────────────────────────────────────────────────────────────────────────────

/** Ask the payment provider to refund a paid order. Logged whether or not it succeeds. */
export async function refundOrderAction(_prev: AdminActionState, form: FormData): Promise<AdminActionState> {
  const orderId = str(form, "orderId");
  const state = await run(async (admin, ctx) => {
    if (str(form, "confirm").trim().toLowerCase() !== "refund") {
      return { ok: false, message: "Type “refund” to confirm.", fields: { confirm: "Type “refund” to confirm." } };
    }
    const { refundOrder } = await import("@/server/admin/commerce");
    const outcome = await refundOrder(admin, orderId, { ...ctx, host: (await headers()).get("host") });
    if (outcome === "requested") {
      return { ok: true, message: "Refund requested. The provider confirms it shortly; the reader keeps the book until then." };
    }
  }, "Refunded. The reader no longer has this book.");
  if (state?.ok) revalidatePath(`/admin/orders/${orderId}`);
  return state;
}

export async function saveStoreSettingsAction(_prev: AdminActionState, form: FormData): Promise<AdminActionState> {
  const state = await run(async (admin, ctx) => {
    const { saveStoreSettings } = await import("@/server/settings/store");
    await saveStoreSettings(admin, { defaultCurrency: str(form, "defaultCurrency") }, ctx);
  }, "Saved.");
  if (state?.ok) revalidatePath("/admin/settings");
  return state;
}

// ─── Discount codes ────────────────────────────────────────────────────────────────────────

export async function createCouponAction(_prev: AdminActionState, form: FormData): Promise<AdminActionState> {
  return run(async (admin, ctx) => {
    const c = await createCoupon(
      admin,
      {
        code: str(form, "code"),
        description: str(form, "description"),
        kind: str(form, "kind") as "percent",
        percent: str(form, "percent"),
        amount: str(form, "amount"),
        currency: str(form, "currency"),
        scope: str(form, "scope") as "all_books",
        bookIds: form.getAll("bookId").map(String),
        startsAt: str(form, "startsAt"),
        endsAt: str(form, "endsAt"),
        maxRedemptions: str(form, "maxRedemptions"),
        oncePerReader: bool(form, "oncePerReader"),
      },
      ctx,
    );
    revalidatePath("/admin/coupons");
    return { ok: true, message: `Discount code ${c.code} created.` };
  }, "Discount code created.");
}

export async function setCouponActiveAction(_prev: AdminActionState, form: FormData): Promise<AdminActionState> {
  const active = str(form, "active") === "1";
  return run(async (admin, ctx) => {
    await setCouponActive(admin, str(form, "couponId"), active, ctx);
    revalidatePath("/admin/coupons");
  }, active ? "Code switched on." : "Code switched off.");
}
