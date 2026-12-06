import type { Instrumentation } from "next";

/** Runs once when a server instance starts (not during `next build`). */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { assertProductionConfig } = await import("./server/config/production");
    assertProductionConfig();
  }
}

/**
 * Every uncaught server error (pages, route handlers, server actions, proxy) is logged as one
 * redacted JSON line and, when ERROR_ALERT_WEBHOOK_URL is set, sent as a short alert. Request
 * headers, bodies, cookies and query strings are never included.
 */
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { logEvent, safePath, sendAlert } = await import("./server/observability/log");
  const e = err instanceof Error ? err : new Error(String(err));
  const digest = typeof err === "object" && err !== null && "digest" in err ? String((err as { digest: unknown }).digest) : undefined;
  const fields = { method: request.method, path: safePath(request.path), route: context.routePath, routeType: context.routeType, digest, error: e };
  logEvent("error", "request_error", fields);
  await sendAlert(`request_error:${context.routePath}`, `Server error on ${request.method} ${context.routePath}: ${e.name}`, { route: context.routePath, digest });
};
