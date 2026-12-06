import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { formatPrice } from "@/lib/format";
import { getCurrentUser } from "@/server/auth/viewer";
import { sandboxCheckoutFor } from "@/server/payments/checkout";
import { sandboxStatus } from "@/server/payments/config";
import { requestHost } from "@/server/payments/request";
import { ActionButton } from "../../ActionButton";
import { simulateCheckoutAction } from "../../actions";

export const metadata: Metadata = { title: "Test checkout", robots: { index: false, follow: false } };

/**
 * The sandbox's stand-in for a provider's hosted checkout page. Local only (404 otherwise),
 * clearly a test, and it has no card fields: the buttons only decide which signed event the
 * sandbox sends. The book unlocks when that event is processed, not when this page is left.
 */
export default async function SandboxCheckoutPage(props: PageProps<"/checkout/sandbox/[ref]">) {
  const { ref } = await props.params;
  if (!sandboxStatus(await requestHost()).enabled) notFound();
  const viewer = await getCurrentUser();
  if (!viewer) redirect(`/sign-in?next=${encodeURIComponent(`/checkout/sandbox/${ref}`)}`);
  const c = await sandboxCheckoutFor(viewer.id, ref);
  if (!c) notFound();
  const open = (c.kind === "order" ? c.status === "pending" : c.status === "incomplete") && !c.expired;
  const back = c.kind === "order" ? `/checkout/return?order=${c.id}` : `/checkout/return?membership=${c.id}`;

  return (
    <div className="mx-auto max-w-xl px-4 py-14">
      <div role="note" data-testid="sandbox-banner" className="rounded-2xl border-2 border-dashed border-brass bg-parchment p-4 text-sm">
        <p className="font-semibold uppercase tracking-wide">Test checkout: no real payment</p>
        <p className="mt-1">
          This is the local development sandbox. No money moves and no card details are asked for. It does not work on the public site.
        </p>
      </div>
      <section className="card mt-6 p-6" aria-labelledby="sbx-title">
        <h1 id="sbx-title" className="text-3xl">
          {c.kind === "order" ? "Buy the ebook" : "Become a member"}
        </h1>
        <p className="mt-2 text-lg">{c.title}</p>
        <p className="mt-1 font-display text-3xl" data-testid="sandbox-amount">
          {formatPrice(c.totalCents, c.currency)}
          {c.kind === "membership" ? <span className="text-base"> per period</span> : null}
        </p>
        {open ? (
          <>
            <p className="mt-4 text-sm text-muted">Choose what the test payment should do:</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <ActionButton action={simulateCheckoutAction} fields={{ ref, outcome: "success" }} label="Simulate successful payment" pendingLabel="Confirming…" />
              <ActionButton action={simulateCheckoutAction} fields={{ ref, outcome: "failure" }} label="Simulate failed payment" className="btn btn-secondary" />
              <ActionButton action={simulateCheckoutAction} fields={{ ref, outcome: "cancel" }} label="Cancel" className="btn btn-secondary" />
            </div>
          </>
        ) : (
          <p className="mt-4 text-sm" role="status">
            {c.expired && (c.status === "pending" || c.status === "incomplete") ? "This checkout has expired. Start again from the book page." : "This checkout is finished."}{" "}
            <Link href={back} className="underline">
              See its status
            </Link>
          </p>
        )}
      </section>
    </div>
  );
}
