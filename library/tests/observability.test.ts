import { afterEach, describe, expect, it, vi } from "vitest";
import { logEvent, redact, redactString, resetAlertsForTests, safePath, sendAlert } from "@/server/observability/log";

describe("log redaction", () => {
  it("masks secrets by key name, emails, bearer tokens and long tokens", () => {
    const out = redact({
      password: "hunter2hunter2",
      apiKey: "x",
      Authorization: "Bearer abc",
      sessionToken: "s",
      backupCode: "1234-5678",
      status: 500,
      note: "reader jane.doe@example.com used Bearer sk_live_0123 and key pdl_sdbx_apikey_0123456789abcdefghijklmnopqrstuv, card 4111111111111111",
    }) as Record<string, unknown>;
    expect(out.password).toBe("[redacted]");
    expect(out.apiKey).toBe("[redacted]");
    expect(out.Authorization).toBe("[redacted]");
    expect(out.sessionToken).toBe("[redacted]");
    expect(out.backupCode).toBe("[redacted]");
    expect(out.status).toBe(500);
    const note = String(out.note);
    expect(note).not.toMatch(/jane\.doe|sk_live_0123|pdl_sdbx|4111111111111111/);
    expect(note).toContain("[email]");
  });

  it("drops query strings from paths and truncates long text", () => {
    expect(safePath("/reset-password?token=abcdef0123456789abcdef0123456789xyz&x=1")).toBe("/reset-password");
    expect(redactString("a".repeat(10) + " ".repeat(600), 50).length).toBeLessThanOrEqual(51);
  });

  it("errors keep name and a redacted message only (no stack)", () => {
    const e = new Error("failed for jane@example.com");
    expect(redact(e)).toEqual({ name: "Error", message: "failed for [email]" });
  });

  it("writes one JSON line", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    logEvent("error", "x", { password: "p", path: "/a" });
    const line = JSON.parse(String(spy.mock.calls[0][0]));
    expect(line).toMatchObject({ level: "error", event: "x", password: "[redacted]", path: "/a" });
    spy.mockRestore();
  });
});

describe("alerts", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    resetAlertsForTests();
  });

  it("is off without an https webhook, and throttled to once a minute per kind", async () => {
    const fetchMock = vi.fn(async () => new Response("ok"));
    vi.stubGlobal("fetch", fetchMock);
    expect(await sendAlert("k", "boom", {}, {})).toBe(false);
    expect(await sendAlert("k", "boom", {}, { ERROR_ALERT_WEBHOOK_URL: "http://insecure.example" })).toBe(false);
    const env = { ERROR_ALERT_WEBHOOK_URL: "https://hooks.example/abc", APP_URL: "https://books.example.com" };
    expect(await sendAlert("k", "failed for jane@example.com", { token: "t" }, env)).toBe(true);
    expect(await sendAlert("k", "again", {}, env)).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body.text).toBe("[books.example.com] failed for [email]");
    expect(body.token).toBe("[redacted]");
  });

  it("never throws when the webhook fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("down"))));
    expect(await sendAlert("k2", "x", {}, { ERROR_ALERT_WEBHOOK_URL: "https://hooks.example/abc" })).toBe(false);
  });
});

describe("receipt template", () => {
  it("escapes titles, keeps $-patterns literal and keeps subjects on one line", async () => {
    const { paymentNoticeMessage } = await import("@/server/email/templates");
    const m = paymentNoticeMessage({
      to: "r@example.invalid",
      name: "<b>Reader</b>",
      subject: "Your receipt: A $& B\r\nBcc: x@evil.example",
      title: "Thanks",
      intro: ["Hi"],
      lines: [{ label: "Book", value: "Tom & <Jerry> $` $' $&" }],
      outro: [],
      test: true,
    });
    expect(m.subject).toBe("[TEST] Your receipt: A $& B Bcc: x@evil.example");
    expect(m.html).toContain("Tom &amp; &lt;Jerry&gt; $` $&#39; $&amp;");
    expect(m.html).not.toContain("<b>Reader</b>");
  });
});
