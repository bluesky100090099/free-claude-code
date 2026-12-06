/** The admin launch checklist reports real configuration and never marks the site ready by itself. */
import { sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { insertUser } from "./users";

const enabled = process.env.INTEGRATION === "1";

describe.skipIf(!enabled)("launch checklist", async () => {
  const { db } = await import("@/server/db/client");
  const s = await import("@/server/db/schema");
  const { launchChecklist } = await import("@/server/admin/launch");
  const byId = (items: { id: string; status: string; detail: string }[], id: string) => items.find((i) => i.id === id)!;

  beforeAll(async () => {
    await db.execute(sql`truncate table users, publishers, books, subscription_plans, site_settings restart identity cascade`);
    const [pub] = await db.insert(s.publishers).values({ name: "Launch Press", slug: "launch-press" }).returning();
    await db.insert(s.books).values({ publisherId: pub.id, slug: "mad-book", title: "MAD", description: "d", priceCents: 9900, currency: "MAD", status: "published" });
    await db.insert(s.subscriptionPlans).values({ slug: "m", name: "Monthly", priceCents: 500, currency: "USD" });
    await insertUser(db as never, "admin@launch.invalid", "admin");
  });

  it("local sandbox setup: lists what is missing, flags admins without 2FA and the sandbox", async () => {
    const items = await launchChecklist({ PAYMENTS_PROVIDERS: "sandbox", APP_URL: "http://localhost:3000" });
    expect(byId(items, "currency").status).toBe("todo");
    expect(byId(items, "sandbox").status).toBe("todo");
    expect(byId(items, "provider-paddle").status).toBe("todo");
    expect(byId(items, "currency-support").detail).toMatch(/No real provider/);
    expect(byId(items, "admin-mfa").status).toBe("todo");
    expect(byId(items, "deployment").status).toBe("todo");
    expect(byId(items, "live").status).toBe("todo");
    for (const id of ["merchant", "legal", "tax", "prices", "backups", "uptime", "waf"]) expect(byId(items, id).status).toBe("manual");
    for (const id of ["storage", "alerts", "captcha", "client-ip"]) expect(byId(items, id).status).toBe("todo");
    // Never "ready": manual items stay manual whatever the configuration.
    expect(items.every((i) => i.status === "done")).toBe(false);
  });

  it("with PayPal only, MAD books and memberships are reported as not payable", async () => {
    const items = await launchChecklist({ PAYMENTS_PROVIDERS: "paypal", PAYPAL_CLIENT_ID: "x", PAYPAL_CLIENT_SECRET: "y", PAYPAL_WEBHOOK_ID: "z" });
    expect(byId(items, "provider-paypal").status).toBe("done");
    const support = byId(items, "currency-support");
    expect(support.status).toBe("todo");
    expect(support.detail).toContain("books in MAD");
    expect(support.detail).toContain("memberships in USD");
  });

  it("with Paddle enabled every price has a provider, but Paddle's currency list stays a manual check", async () => {
    const items = await launchChecklist({ PAYMENTS_PROVIDERS: "paddle", PADDLE_API_KEY: "x", PADDLE_WEBHOOK_SECRET: "y", PADDLE_CLIENT_TOKEN: "z" });
    expect(byId(items, "currency-support").status).toBe("done");
    expect(byId(items, "paddle-currency").status).toBe("manual");
    expect(byId(items, "live").status).toBe("todo");
  });

  it("operations items turn done only from real settings; backups, uptime and WAF stay manual", async () => {
    const items = await launchChecklist({
      APP_URL: "http://localhost:3000",
      STORAGE_DRIVER: "s3",
      S3_BUCKET: "private-books",
      ERROR_ALERT_WEBHOOK_URL: "https://hooks.example/abc",
      TURNSTILE_SITE_KEY: "s",
      TURNSTILE_SECRET_KEY: "k",
      CLIENT_IP_HEADER: "cf-connecting-ip",
    });
    for (const id of ["storage", "alerts", "captcha", "client-ip"]) expect(byId(items, id).status, id).toBe("done");
    for (const id of ["backups", "uptime", "waf"]) expect(byId(items, id).status).toBe("manual");
    expect(byId(items, "alerts").detail).not.toContain("hooks.example");
    expect(byId(items, "alerts").status).toBe("done");
    expect(byId((await launchChecklist({ ERROR_ALERT_WEBHOOK_URL: "http://insecure" })), "alerts").status).toBe("todo");
  });
});
