import type { paymentEvents } from "@/server/db/schema";
import { dateTime } from "./format";

/** The verified payment events recorded for an order or membership. */
export function PaymentEvents({ events }: { events: (typeof paymentEvents.$inferSelect)[] }) {
  return (
    <section className="card p-5" aria-labelledby="events-h">
      <h2 id="events-h" className="mb-3 text-lg font-semibold">Payment events</h2>
      {events.length === 0 ? (
        <p className="text-sm text-muted">None yet.</p>
      ) : (
        <ul className="divide-y divide-line text-sm" data-testid="payment-events">
          {events.map((e) => (
            <li key={e.id} className="flex flex-wrap justify-between gap-2 py-2">
              <span>
                <code>{e.type}</code> · {e.outcome}
                {e.reason ? ` (${e.reason})` : ""}
              </span>
              <span className="text-muted">
                {e.provider} · {dateTime(e.processedAt)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
