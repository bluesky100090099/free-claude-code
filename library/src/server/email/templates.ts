import "server-only";
import type { Email } from "./index";

const SITE = "Lantern & Leaf";

function escape(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function layout(title: string, paragraphs: string[], action?: { label: string; url: string }) {
  const body = paragraphs.map((p) => `<p style="margin:0 0 16px">${escape(p)}</p>`).join("");
  const button = action
    ? `<p style="margin:24px 0"><a href="${escape(action.url)}" style="background:#5b3a1a;color:#fff;padding:12px 20px;border-radius:999px;text-decoration:none;font-weight:600">${escape(action.label)}</a></p><p style="margin:0 0 16px;font-size:13px;color:#555">Or paste this link into your browser:<br>${escape(action.url)}</p>`
    : "";
  return `<!doctype html><html><body style="font-family:Georgia,serif;color:#222;max-width:560px;margin:0 auto;padding:24px"><h1 style="font-size:22px">${escape(title)}</h1>${body}${button}<p style="font-size:12px;color:#777">${SITE}</p></body></html>`;
}

export function verifyEmailMessage(to: string, name: string, url: string): Email {
  const lines = [`Hello ${name},`, `Confirm your email address to finish creating your ${SITE} account. The link expires in one hour.`, "If you didn’t create an account, you can ignore this email."];
  return { to, subject: `Confirm your email for ${SITE}`, text: `${lines.join("\n\n")}\n\n${url}\n`, html: layout("Confirm your email", lines, { label: "Confirm email", url }) };
}

export function resetPasswordMessage(to: string, name: string, url: string): Email {
  const lines = [`Hello ${name},`, "Someone (hopefully you) asked to reset the password for your account. The link expires in one hour and can be used once.", "If you didn’t ask for this, ignore this email: your password stays the same."];
  return { to, subject: `Reset your ${SITE} password`, text: `${lines.join("\n\n")}\n\n${url}\n`, html: layout("Reset your password", lines, { label: "Choose a new password", url }) };
}

export function existingAccountMessage(to: string, name: string, signInUrl: string): Email {
  const lines = [`Hello ${name},`, `Someone tried to create a new ${SITE} account with this email address, but you already have one.`, "If that was you, sign in instead, or reset your password if you’ve forgotten it. If it wasn’t you, no action is needed."];
  return { to, subject: `You already have a ${SITE} account`, text: `${lines.join("\n\n")}\n\n${signInUrl}\n`, html: layout("You already have an account", lines, { label: "Sign in", url: signInUrl }) };
}

export function passwordChangedMessage(to: string, name: string): Email {
  const lines = [`Hello ${name},`, "The password for your account was just changed and your other sessions were signed out.", "If this wasn’t you, reset your password straight away."];
  return { to, subject: `Your ${SITE} password was changed`, text: lines.join("\n\n"), html: layout("Password changed", lines) };
}

// ─── Purchase and membership notices ────────────────────────────────────────────────

export type ReceiptLine = { label: string; value: string };

/**
 * Confirmation emails for payments. These are the library's own confirmations, not tax
 * invoices: when a merchant of record (e.g. Paddle) is used, its receipt/invoice is sent
 * separately by that company.
 */
export function paymentNoticeMessage(o: {
  to: string;
  name: string;
  subject: string;
  title: string;
  intro: string[];
  lines: ReceiptLine[];
  outro: string[];
  action?: { label: string; url: string };
  test: boolean;
}): Email {
  const subject = `${o.test ? "[TEST] " : ""}${o.subject}`.replace(/[\r\n]+/g, " ").slice(0, 200);
  const testNote = o.test ? ["This was a test payment in a sandbox: no real money was taken."] : [];
  const paragraphs = [`Hello ${o.name},`, ...testNote, ...o.intro];
  const table = o.lines.map((l) => `${l.label}: ${l.value}`);
  const text = [...paragraphs, table.join("\n"), ...o.outro, ...(o.action ? [`${o.action.label}: ${o.action.url}`] : [])].join("\n\n");
  const rows = o.lines.map((l) => `<tr><td style="padding:4px 12px 4px 0;color:#555">${escape(l.label)}</td><td style="padding:4px 0">${escape(l.value)}</td></tr>`).join("");
  const html = layout(o.title, paragraphs).replace(`<p style="font-size:12px;color:#777">${SITE}</p>`, () => `<table style="margin:0 0 16px;font-size:15px">${rows}</table>${o.outro.map((p) => `<p style="margin:0 0 16px">${escape(p)}</p>`).join("")}${o.action ? `<p style="margin:24px 0"><a href="${escape(o.action.url)}" style="background:#5b3a1a;color:#fff;padding:12px 20px;border-radius:999px;text-decoration:none;font-weight:600">${escape(o.action.label)}</a></p>` : ""}<p style="font-size:12px;color:#777">${SITE}</p>`);
  return { to: o.to, subject, text, html };
}
