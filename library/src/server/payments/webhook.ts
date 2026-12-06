import "server-only";
import { after } from "next/server";
import { sendPaymentNotice } from "./notices";
import { applyPaymentEvent } from "./process";
import { enabledProvider } from "./registry";

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

/**
 * The single entry point for payment events: the HTTP route and the sandbox's in-process
 * delivery both call this. Unknown or disabled providers → 404; a bad signature or body →
 * 400 with nothing recorded; otherwise the event is applied (or recorded as duplicate/rejected).
 */
export async function receiveWebhook(providerId: string, req: Request): Promise<Response> {
  const host = req.headers.get("host") ?? new URL(req.url).host;
  const provider = enabledProvider(providerId, host);
  if (!provider) return reply(404, { error: "not_found" });
  if (req.method !== "POST") return reply(405, { error: "method_not_allowed" });
  const verified = await provider.verifyWebhook(req);
  if (!verified.ok) return reply(verified.status, { error: verified.reason });
  // Genuine but irrelevant notifications are acknowledged so the provider stops retrying.
  if ("ignore" in verified) return reply(200, { outcome: "ignored", reason: verified.ignore });
  const result = await applyPaymentEvent(provider.id, verified.envelope);
  // Only the first, successful processing of an event emails the reader.
  // Sent after the response so a slow email service can't make the provider time out and retry.
  // Outside a request (scripts, tests) `after` is unavailable and the email is sent inline.
  if (result.outcome === "processed") {
    const envelope = verified.envelope;
    const send = () => sendPaymentNotice(provider.id, envelope);
    try {
      after(send);
    } catch {
      await send();
    }
  }
  return reply(200, result);
}
