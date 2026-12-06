/**
 * Structured server logs: one JSON object per line on stdout/stderr, which every hosting
 * platform collects. Values are redacted before they are written: keys that look like
 * secrets are replaced, emails and long tokens in strings are masked, and query strings
 * are dropped from paths. Never pass request bodies or headers here.
 */
type Level = "info" | "warn" | "error";
type Fields = Record<string, unknown>;

const SECRET_KEY = /pass(word)?|secret|token|authori[sz]ation|cookie|api[-_]?key|signature|session|otp|backup|card|iban/i;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// Long runs of token-like characters (keys, JWTs, reset tokens, card-number-like digits).
const TOKEN = /\b(?:[A-Za-z0-9_-]{32,}|\d{12,19})\b/g;
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi;

export function redactString(s: string, max = 500): string {
  const out = s.replace(BEARER, "$1 [redacted]").replace(EMAIL, "[email]").replace(TOKEN, "[redacted]");
  return out.length > max ? `${out.slice(0, max)}…` : out;
}

/** Path without its query string, so links with tokens never reach the logs. */
export function safePath(path: string): string {
  return redactString(path.split("?")[0] ?? "", 200);
}

export function redact(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return redactString(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Error) return { name: value.name, message: redactString(value.message) };
  if (depth > 3) return "[…]";
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => redact(v, depth + 1));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 40)) {
      out[k] = SECRET_KEY.test(k) ? "[redacted]" : redact(v, depth + 1);
    }
    return out;
  }
  return String(value);
}

export function logEvent(level: Level, event: string, fields: Fields = {}): void {
  const line = JSON.stringify({ time: new Date().toISOString(), level, event, ...(redact(fields) as Fields) });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.info(line);
}

// ─── Alerts ────────────────────────────────────────────────────────────────────────────

const lastAlert = new Map<string, number>();
const ALERT_INTERVAL_MS = 60_000;

/**
 * Sends a short, redacted alert to ERROR_ALERT_WEBHOOK_URL (an https incoming-webhook URL,
 * e.g. Slack, Discord, or an uptime/alerting service), at most once a minute per kind.
 * Never throws and never waits more than 3 seconds.
 */
export async function sendAlert(kind: string, summary: string, fields: Fields = {}, env: Record<string, string | undefined> = process.env): Promise<boolean> {
  const url = env.ERROR_ALERT_WEBHOOK_URL;
  if (!url || !url.startsWith("https://")) return false;
  const now = Date.now();
  if ((lastAlert.get(kind) ?? 0) + ALERT_INTERVAL_MS > now) return false;
  lastAlert.set(kind, now);
  const text = `[${env.APP_URL ? new URL(env.APP_URL).host : "library"}] ${redactString(summary, 300)}`;
  try {
    // `text` is read by Slack-style webhooks, `content` by Discord-style ones.
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, content: text, kind, ...(redact(fields) as Fields) }),
      signal: AbortSignal.timeout(3000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export function resetAlertsForTests() {
  lastAlert.clear();
}
