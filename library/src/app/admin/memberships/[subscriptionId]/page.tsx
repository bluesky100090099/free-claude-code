import Link from "next/link";
import { notFound } from "next/navigation";
import { formatPrice } from "@/lib/format";
import { membershipDetail } from "@/server/admin/commerce";
import { requireAdminPage } from "@/server/admin/guard";
import { dateTime } from "../../format";
import { PaymentEvents } from "../../PaymentEvents";

export const metadata = { title: "Membership" };

export default async function MembershipPage(props: PageProps<"/admin/memberships/[subscriptionId]">) {
  const { subscriptionId } = await props.params;
  await requireAdminPage(`/admin/memberships/${subscriptionId}`);
  const d = await membershipDetail(subscriptionId);
  if (!d) notFound();
  const s = d.sub;
  return (
    <div className="grid gap-6">
      <div>
        <Link href="/admin/memberships" className="text-sm text-ink-soft hover:underline">
          ← Memberships
        </Link>
        <h1 className="mt-1 font-display text-4xl">{d.plan}</h1>
        <p className="mt-1 text-ink-soft" data-testid="membership-status">
          Status: <strong>{s.status}</strong>
          {s.cancelAtPeriodEnd ? " · ends at period end" : ""} ·{" "}
          {s.provider === "manual" ? "given by an admin (no payment)" : s.provider === "sandbox" ? "test membership (sandbox), no real money" : s.provider}
        </p>
      </div>
      <section className="card grid gap-2 p-5 text-sm" aria-label="Membership details">
        <p>
          Reader:{" "}
          <Link href={`/admin/users/${s.userId}`} className="font-medium hover:underline">
            {d.name || d.email}
          </Link>{" "}
          ({d.email})
        </p>
        <p>Started: {dateTime(s.createdAt)}</p>
        <p>
          Current period: {dateTime(s.currentPeriodStart)} – {dateTime(s.currentPeriodEnd)}
        </p>
        {s.priceCents != null ? (
          <p>
            Price: {formatPrice(s.priceCents, s.currency ?? "USD")} / {d.interval}
          </p>
        ) : null}
        <p className="text-muted">
          Billed memberships change only through the payment provider’s confirmed events. {s.provider === "manual" ? "Manual memberships are managed from the reader’s page." : ""}
        </p>
      </section>
      <PaymentEvents events={d.events} />
    </div>
  );
}
