import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { books, subscriptionPlans, users } from "@/server/db/schema";
import { isLocalDeployment } from "@/lib/local-url";
import { configuredProviders, liveApproved, paymentsMode, realProviderStatus } from "@/server/payments/config";
import { paddleProvider } from "@/server/payments/paddle";
import { paypalProvider } from "@/server/payments/paypal";
import { supportsCurrency, type PaymentProvider } from "@/server/payments/provider";
import { productionConfigProblems } from "@/server/config/production";
import { getStoreSettings } from "@/server/settings/store";

type Env = Record<string, string | undefined>;
export type LaunchItem = { id: string; label: string; status: "done" | "todo" | "manual"; detail: string };

/**
 * What still stands between this site and taking real payments. Items the software can
 * check are checked; legal and account steps only the owner can do are always listed as
 * manual. The site is never reported "ready": the owner decides that.
 */
export async function launchChecklist(env: Env = process.env): Promise<LaunchItem[]> {
  const items: LaunchItem[] = [];
  const store = await getStoreSettings();
  items.push({
    id: "currency",
    label: "Store currency chosen",
    status: store.defaultCurrency ? "done" : "todo",
    detail: store.defaultCurrency ? `New books and plans start in ${store.defaultCurrency}.` : "Choose the currency above. Prices are not final until you set them on each book and plan.",
  });

  const real: PaymentProvider[] = [];
  for (const [id, p] of [["paddle", paddleProvider], ["paypal", paypalProvider]] as const) {
    const st = realProviderStatus(id, env);
    if (st.enabled) real.push(p);
    if (configuredProviders(env).includes(id) || id === "paddle") {
      items.push({ id: `provider-${id}`, label: `${id === "paddle" ? "Paddle" : "PayPal"} configured`, status: st.enabled ? "done" : "todo", detail: st.enabled ? `Enabled (${p.isTest ? "sandbox" : "live"}).` : st.reason });
    }
  }
  if (configuredProviders(env).includes("sandbox")) {
    items.push({ id: "sandbox", label: "Local test sandbox turned off", status: "todo", detail: "PAYMENTS_PROVIDERS includes sandbox; remove it before launch." });
  }

  // Every price must be payable by at least one enabled provider.
  const [bookCurrencies, planCurrencies] = await Promise.all([
    db.selectDistinct({ c: books.currency }).from(books).where(and(eq(books.status, "published"), eq(books.purchasable, true), sql`${books.priceCents} > 0`)),
    db.selectDistinct({ c: subscriptionPlans.currency }).from(subscriptionPlans).where(eq(subscriptionPlans.active, true)),
  ]);
  const unpayable = [
    ...bookCurrencies.filter(({ c }) => !real.some((p) => p.capabilities.oneTime && supportsCurrency(p, c))).map(({ c }) => `books in ${c}`),
    ...planCurrencies.filter(({ c }) => !real.some((p) => p.capabilities.subscriptions && supportsCurrency(p, c))).map(({ c }) => `memberships in ${c}`),
  ];
  items.push({
    id: "currency-support",
    label: "Every price can be paid by an enabled provider",
    status: real.length && unpayable.length === 0 ? "done" : "todo",
    detail: !real.length ? "No real provider is enabled yet." : unpayable.length ? `Not payable: ${unpayable.join(", ")}.` : "All published prices have a provider.",
  });
  if (real.some((p) => p.id === "paddle")) {
    items.push({ id: "paddle-currency", label: "Paddle accepts your currencies", status: "manual", detail: "Paddle's supported-currency list must be checked in its dashboard or with its List currencies API." });
  }

  const [{ n: adminsWithout }] = await db.select({ n: sql<number>`count(*)::int` }).from(users).where(and(eq(users.role, "admin"), eq(users.twoFactorEnabled, false)));
  items.push({ id: "admin-mfa", label: "Every administrator uses two-step verification", status: adminsWithout === 0 ? "done" : "todo", detail: adminsWithout === 0 ? "All administrators have it on." : `${adminsWithout} administrator(s) haven't turned it on (they can't open the admin area until they do).` });

  const appUrl = env.APP_URL ?? "";
  const publicUrl = Boolean(appUrl) && !isLocalDeployment(appUrl);
  const prodProblems = publicUrl ? productionConfigProblems({ ...env, NODE_ENV: "production" }) : [];
  items.push({
    id: "deployment",
    label: "Public deployment settings complete",
    status: publicUrl && prodProblems.length === 0 ? "done" : "todo",
    detail: !publicUrl ? "APP_URL is local: the site isn't deployed (deploying needs your approval)." : prodProblems.length ? prodProblems.join(" ") : "HTTPS URLs, email and secrets are set.",
  });

  // Operations: what the software can see is checked; what lives at a provider is manual.
  const s3 = (env.STORAGE_DRIVER ?? "local") === "s3";
  items.push({
    id: "storage",
    label: "Book files kept in durable private storage",
    status: s3 && env.S3_BUCKET ? "done" : "todo",
    detail: s3 && env.S3_BUCKET
      ? `S3-compatible bucket "${env.S3_BUCKET}" is configured. Confirm in the provider's console that public access is blocked and versioning is on.`
      : "Book files are on this server's disk. Create a private S3-compatible bucket, set STORAGE_DRIVER=s3 and copy the files with npm run storage:copy (docs/OPERATIONS.md).",
  });
  items.push({
    id: "alerts",
    label: "Error alerts reach a person",
    status: env.ERROR_ALERT_WEBHOOK_URL?.startsWith("https://") ? "done" : "todo",
    detail: env.ERROR_ALERT_WEBHOOK_URL ? "Server errors are posted to the alert webhook (at most once a minute per kind)." : "Set ERROR_ALERT_WEBHOOK_URL to a chat or incident webhook you watch.",
  });
  items.push({
    id: "captcha",
    label: "Human check on sign-up, sign-in and password reset",
    status: env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY ? "done" : "todo",
    detail: env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY ? "Cloudflare Turnstile keys are set." : "Create a Turnstile widget for your domain and set TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY. Rate limits apply either way.",
  });
  items.push({
    id: "client-ip",
    label: "Visitor addresses read from your proxy",
    status: env.CLIENT_IP_HEADER || env.TRUSTED_PROXIES ? "done" : "todo",
    detail: env.CLIENT_IP_HEADER || env.TRUSTED_PROXIES ? "CLIENT_IP_HEADER / TRUSTED_PROXIES are set: rate limits count real visitors." : "Behind Cloudflare set CLIENT_IP_HEADER=cf-connecting-ip; behind another proxy set TRUSTED_PROXIES. Otherwise rate limits may group visitors together.",
  });
  for (const [id, label, detail] of [
    ["backups", "Backups scheduled and a restore tested", "Schedule scripts/backup.sh (or your host's managed backups) to storage off this server, and run scripts/restore-drill.sh once. The software can't see your schedule."],
    ["uptime", "Uptime monitor on /api/health", "Point an external uptime monitor at https://<your domain>/api/health; it answers 200 when the site and database are up."],
    ["waf", "Firewall and DDoS protection in front of the site", "Put the domain behind a CDN/WAF (for example Cloudflare) with its managed rules and rate limiting on /api/auth and /api/payments. This is set up in the provider's dashboard."],
  ] as const) {
    items.push({ id, label, status: "manual", detail });
  }

  items.push({
    id: "live",
    label: "Live payments approved by the owner",
    status: liveApproved(env) ? "done" : "todo",
    detail: liveApproved(env) ? "PAYMENTS_MODE=live with PAYMENTS_LIVE_APPROVED=true." : `Payments are in ${paymentsMode(env)} mode. Only the owner switches to live, after the steps below.`,
  });

  for (const [id, label, detail] of [
    ["merchant", "Merchant account verified by the provider", "Paddle (or another provider) must approve your account, website and products. Only you or a legally authorised person can apply."],
    ["legal", "Terms, privacy policy and refund policy published", "A refund policy draft is in docs/legal/refund-policy.DRAFT.md. Have the legal texts reviewed for Morocco and your buyers' countries."],
    ["tax", "Tax and foreign-exchange obligations confirmed", "Confirm income declaration and Office des Changes rules for foreign payouts with a qualified accountant in Morocco."],
    ["prices", "Final prices confirmed", "Seeded and placeholder prices are not final. Set each book and plan price yourself."],
  ] as const) {
    items.push({ id, label, status: "manual", detail });
  }
  return items;
}
