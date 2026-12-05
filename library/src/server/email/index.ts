import "server-only";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

export type Email = { to: string; subject: string; text: string; html?: string };

/**
 * Outgoing email. Drivers:
 * - `resend`: production. Sends through the Resend HTTP API with RESEND_API_KEY.
 * - `log`:    development. Prints the message (including links) to the server console.
 * - `file`:   end-to-end tests. Writes each message as JSON to EMAIL_FILE_DIR.
 * - `memory`: unit/integration tests. Keeps messages in memory (see `sentEmails`).
 * The non-sending drivers are refused on a real deployment, so a misconfiguration can
 * never print password-reset links into production logs.
 */
type Driver = "resend" | "log" | "file" | "memory";

declare global {
  var __llSentEmails: Email[] | undefined;
}

/** Messages captured by the `memory` driver (tests only). */
export function sentEmails(): Email[] {
  globalThis.__llSentEmails ??= [];
  return globalThis.__llSentEmails;
}

export function isLocalDeployment(appUrl = process.env.APP_URL ?? ""): boolean {
  try {
    const host = new URL(appUrl).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    return false;
  }
}

export function emailDriver(): Driver {
  const raw = (process.env.EMAIL_DRIVER ?? "log").toLowerCase();
  if (raw !== "resend" && raw !== "log" && raw !== "file" && raw !== "memory") {
    throw new Error(`Unknown EMAIL_DRIVER "${raw}"`);
  }
  if (raw !== "resend" && process.env.NODE_ENV === "production" && !isLocalDeployment()) {
    throw new Error(`EMAIL_DRIVER=${raw} is for local development and tests only; use "resend" in production.`);
  }
  return raw;
}

export async function sendEmail(email: Email): Promise<void> {
  const driver = emailDriver();
  switch (driver) {
    case "memory":
      sentEmails().push(email);
      return;
    case "log":
      console.info(`\n[email:log] To: ${email.to}\nSubject: ${email.subject}\n\n${email.text}\n`);
      return;
    case "file": {
      const dir = process.env.EMAIL_FILE_DIR || "./.test-emails";
      await mkdir(dir, { recursive: true });
      const name = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`;
      await writeFile(path.join(dir, name), JSON.stringify(email), { mode: 0o600 });
      return;
    }
    case "resend":
      return sendWithResend(email);
  }
}

async function sendWithResend(email: Email): Promise<void> {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!key || !from) throw new Error("RESEND_API_KEY and EMAIL_FROM must be set for EMAIL_DRIVER=resend");
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [email.to], subject: email.subject, text: email.text, html: email.html }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    // Never include the message body (it may contain a reset link) in the error.
    throw new Error(`Resend rejected the message (${res.status})`);
  }
}
