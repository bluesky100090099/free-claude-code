"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/server/auth/viewer";
import {
  cancelMembershipAtPeriodEnd,
  CheckoutError,
  sandboxCheckoutFor,
  simulateSandboxCheckout,
  simulateSandboxMembership,
  startBookCheckout,
  startMembershipCheckout,
} from "@/server/payments/checkout";
import { requestHost, safeReturnPath } from "@/server/payments/request";

export type CheckoutState = { error?: string; message?: string } | null;

async function signedIn(back: string) {
  const viewer = await getCurrentUser();
  if (!viewer) redirect(`/sign-in?next=${encodeURIComponent(back)}`);
  return viewer;
}

const providerField = (form: FormData) => {
  const v = form.get("provider");
  return typeof v === "string" && /^[a-z]{2,20}$/.test(v) ? v : null;
};

/** Run a checkout step; reader-facing problems become an inline message. */
async function attempt<T>(fn: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; state: CheckoutState }> {
  try {
    return { ok: true, value: await fn() };
  } catch (e) {
    if (e instanceof CheckoutError) return { ok: false, state: { error: e.message } };
    throw e;
  }
}

export async function buyBookAction(_: CheckoutState, form: FormData): Promise<CheckoutState> {
  const back = safeReturnPath(form.get("back"));
  const viewer = await signedIn(back);
  const coupon = form.get("coupon");
  const code = typeof coupon === "string" ? coupon.slice(0, 64) : null;
  const r = await attempt(async () => startBookCheckout(viewer.id, String(form.get("bookId") ?? ""), await requestHost(), new Date(), providerField(form), code));
  if (!r.ok) return r.state;
  redirect(r.value.url);
}

export async function joinPlanAction(_: CheckoutState, form: FormData): Promise<CheckoutState> {
  const back = safeReturnPath(form.get("back"));
  const viewer = await signedIn(back);
  const r = await attempt(async () => startMembershipCheckout(viewer.id, String(form.get("planId") ?? ""), await requestHost(), new Date(), providerField(form)));
  if (!r.ok) return r.state;
  redirect(r.value.url);
}

export async function cancelMembershipAction(_: CheckoutState, form: FormData): Promise<CheckoutState> {
  const viewer = await signedIn("/library");
  const r = await attempt(async () => cancelMembershipAtPeriodEnd(viewer.id, String(form.get("subscriptionId") ?? ""), await requestHost()));
  if (!r.ok) return r.state;
  revalidatePath("/library");
  return { message: "Your membership will end at the end of the current period. You can keep reading until then." };
}

/** Sandbox checkout page buttons. The outcome arrives as a signed event, never directly. */
export async function simulateCheckoutAction(_: CheckoutState, form: FormData): Promise<CheckoutState> {
  const ref = String(form.get("ref") ?? "");
  const viewer = await signedIn(`/checkout/sandbox/${encodeURIComponent(ref)}`);
  const outcome = form.get("outcome");
  if (outcome !== "success" && outcome !== "failure" && outcome !== "cancel") return { error: "Choose an outcome." };
  const r = await attempt(async () => simulateSandboxCheckout(viewer.id, ref, outcome, await requestHost()));
  if (!r.ok) return r.state;
  const c = await sandboxCheckoutFor(viewer.id, ref);
  redirect(c?.kind === "membership" ? `/checkout/return?membership=${c.id}` : `/checkout/return?order=${c?.id ?? ""}`);
}

export async function simulateMembershipAction(_: CheckoutState, form: FormData): Promise<CheckoutState> {
  const viewer = await signedIn("/library");
  const action = form.get("simulate");
  if (action !== "renew" && action !== "fail" && action !== "end") return { error: "Choose an action." };
  const r = await attempt(async () => simulateSandboxMembership(viewer.id, String(form.get("subscriptionId") ?? ""), action, await requestHost()));
  if (!r.ok) return r.state;
  revalidatePath("/library");
  if (r.value.outcome === "rejected") return { error: `The test event was rejected (${r.value.reason}).` };
  return { message: { renew: "Test renewal recorded.", fail: "Test failed payment recorded: the membership is past due.", end: "Test membership ended." }[action] };
}
