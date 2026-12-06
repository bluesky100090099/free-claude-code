import "server-only";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { captcha, haveIBeenPwned, twoFactor } from "better-auth/plugins";
import { passkey } from "@better-auth/passkey";
import { db } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { isLocalDeployment, sendEmail } from "@/server/email";
import { existingAccountMessage, passwordChangedMessage, resetPasswordMessage, verifyEmailMessage } from "@/server/email/templates";
import { recordSecurityEvent, type SecurityEventType } from "@/server/security/events";
import { clientIp, clientIpSettings } from "@/server/http/client-ip";
import { CAPTCHA_ENDPOINTS, turnstileConfig } from "@/server/security/captcha";
import { hashPassword, PASSWORD_MAX, PASSWORD_MIN, verifyPassword } from "./password";

const appUrl = process.env.BETTER_AUTH_URL || process.env.APP_URL || "http://localhost:3000";
const secureCookies = new URL(appUrl).protocol === "https:";

if (process.env.NODE_ENV === "production" && !isLocalDeployment(appUrl) && !secureCookies) {
  // A public deployment must use HTTPS, or session cookies could travel in clear text.
  throw new Error("BETTER_AUTH_URL / APP_URL must be an https:// URL in production");
}

/** Sign-in steps that prove a second factor; sessions they create are marked. */
export const SECOND_FACTOR_PATHS = new Set(["/two-factor/verify-totp", "/two-factor/verify-backup-code", "/passkey/verify-authentication"]);

const SUCCESS_EVENTS: Record<string, SecurityEventType | ((signedIn: boolean) => SecurityEventType)> = {
  "/sign-in/email": "sign_in.password",
  "/two-factor/verify-totp": (hadSession) => (hadSession ? "two_factor.verified" : "sign_in.second_factor"),
  "/two-factor/verify-backup-code": "sign_in.backup_code",
  "/two-factor/disable": "two_factor.disabled",
  "/two-factor/generate-backup-codes": "backup_codes.regenerated",
  "/passkey/verify-registration": "passkey.added",
  "/passkey/delete-passkey": "passkey.removed",
  "/passkey/verify-authentication": "sign_in.passkey",
  "/change-password": "password.changed",
};

/** How recent a sign-in must be to add a passkey when two-step verification is off. */
export const RECENT_SIGN_IN_MS = 60 * 60 * 1000;

export function passkeyRegistrationAllowed(
  current: { user: Record<string, unknown>; session: { createdAt: Date | string } & Record<string, unknown> },
  now: Date,
): boolean {
  if (current.session.secondFactorAt) return true;
  if (current.user.twoFactorEnabled === true) return false;
  return now.getTime() - new Date(current.session.createdAt).getTime() <= RECENT_SIGN_IN_MS;
}

const rpOrigin = new URL(appUrl).origin;
const rpID = new URL(appUrl).hostname;

/**
 * Authentication and sessions (Better Auth). Email + password, with optional TOTP
 * two-step verification (required for administrators) and passkeys / FIDO2 security keys.
 * No social providers.
 * Sessions are stored in Postgres and checked on every request (no cookie cache), so
 * signing out or revoking a session takes effect immediately.
 */
/** Cloudflare Turnstile on sign-up, sign-in and reset requests, when configured. */
function captchaPlugin() {
  const t = turnstileConfig();
  if (!t) return [];
  return [
    captcha({
      provider: "cloudflare-turnstile",
      secretKey: t.secretKey,
      endpoints: CAPTCHA_ENDPOINTS,
      allowedHostnames: t.hostnames,
      ...(t.verifyUrl ? { siteVerifyURLOverride: t.verifyUrl } : {}),
    }),
  ];
}

export const auth = betterAuth({
  appName: "Lantern & Leaf",
  baseURL: appUrl,
  basePath: "/api/auth",
  // BETTER_AUTH_SECRET is read from the environment; Better Auth refuses to start a
  // production server without it.
  trustedOrigins: [new URL(appUrl).origin],
  telemetry: { enabled: false },
  database: drizzleAdapter(db, {
    provider: "pg",
    schema,
    transaction: true,
  }),
  user: {
    modelName: "users",
    additionalFields: {
      // Server-controlled: cannot be set through sign-up or profile updates.
      role: { type: "string", required: false, defaultValue: "reader", input: false },
      hemisphere: { type: "string", required: false, input: false },
    },
  },
  session: {
    modelName: "authSessions",
    expiresIn: 60 * 60 * 24 * 30,
    updateAge: 60 * 60 * 24,
    freshAge: 60 * 60,
    cookieCache: { enabled: false },
    additionalFields: {
      secondFactorAt: { type: "date", required: false, input: false },
    },
  },
  account: {
    modelName: "authAccounts",
    accountLinking: { enabled: false },
  },
  verification: { modelName: "authVerifications" },
  emailAndPassword: {
    enabled: true,
    // Accounts belong to whoever controls the mailbox (purchases attach to accounts), and
    // sign-up no longer reveals whether an email is registered.
    requireEmailVerification: true,
    minPasswordLength: PASSWORD_MIN,
    maxPasswordLength: PASSWORD_MAX,
    autoSignIn: false,
    revokeSessionsOnPasswordReset: true,
    resetPasswordTokenExpiresIn: 60 * 60,
    password: {
      hash: hashPassword,
      verify: ({ hash, password }) => verifyPassword(hash, password),
    },
    async sendResetPassword({ user, url }) {
      await sendEmail(resetPasswordMessage(user.email, user.name, url));
    },
    async onPasswordReset({ user }) {
      await recordSecurityEvent(user.id, "password.reset");
      await sendEmail(passwordChangedMessage(user.email, user.name));
    },
    async onExistingUserSignUp({ user }) {
      await sendEmail(existingAccountMessage(user.email, user.name, `${new URL(appUrl).origin}/sign-in`));
    },
  },
  emailVerification: {
    sendOnSignUp: true,
    sendOnSignIn: true,
    autoSignInAfterVerification: true,
    expiresIn: 60 * 60,
    async sendVerificationEmail({ user, url }) {
      await sendEmail(verifyEmailMessage(user.email, user.name, url));
    },
  },
  rateLimit: {
    enabled: true,
    storage: "database",
    modelName: "authRateLimits",
    window: 60,
    max: 100,
    customRules: {
      "/sign-in/*": { window: 60, max: 10 },
      "/sign-up/*": { window: 60 * 60, max: 10 },
      "/request-password-reset": { window: 15 * 60, max: 5 },
      "/reset-password": { window: 15 * 60, max: 10 },
      "/send-verification-email": { window: 15 * 60, max: 5 },
      "/change-password": { window: 15 * 60, max: 10 },
      "/two-factor/*": { window: 60, max: 10 },
      "/passkey/*": { window: 60, max: 20 },
    },
  },
  advanced: {
    database: { generateId: "uuid" },
    useSecureCookies: secureCookies,
    cookiePrefix: "ll",
    ipAddress: { ipAddressHeaders: [clientIpSettings().header], ...(clientIpSettings().trustedProxies.length ? { trustedProxies: clientIpSettings().trustedProxies } : {}) },
    // Explicit so the same CSRF/origin checks run in tests as in production (Better Auth
    // otherwise skips them under NODE_ENV=test).
    disableOriginCheck: false,
    disableCSRFCheck: false,
  },
  // Profile changes go through our own validated server actions; account deletion and
  // email changes need a support process first (purchases are tied to the account).
  disabledPaths: ["/delete-user", "/change-email", "/update-user"],
  databaseHooks: {
    session: {
      create: {
        // Record that this session was created by passing a second factor. Only these
        // server endpoints can do so; nothing a client sends sets the field.
        async before(session, ctx) {
          return { data: { ...session, secondFactorAt: ctx?.path && SECOND_FACTOR_PATHS.has(ctx.path) ? new Date() : null } };
        },
      },
    },
  },
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      // Administrators must keep two-step verification on.
      if (ctx.path === "/two-factor/disable") {
        const current = await getSessionFromCtx(ctx);
        if ((current?.user as { role?: string } | undefined)?.role === "admin") {
          throw new APIError("FORBIDDEN", { message: "Administrators must keep two-step verification turned on.", code: "ADMIN_REQUIRES_TWO_FACTOR" });
        }
      }
      // A new passkey is a new way into the account, so a stolen or old session must not be
      // able to add one: the session has to have passed two-step verification (when it is on)
      // or be recent, and registration never signs anyone in by itself.
      if (ctx.path === "/passkey/generate-register-options" || ctx.path === "/passkey/verify-registration") {
        if ((ctx.body as { createSession?: unknown } | undefined)?.createSession) {
          throw new APIError("BAD_REQUEST", { message: "Not allowed.", code: "PASSKEY_CREATE_SESSION_REFUSED" });
        }
        const current = await getSessionFromCtx(ctx);
        if (!current) throw new APIError("UNAUTHORIZED", { message: "Sign in first.", code: "SESSION_REQUIRED" });
        if (!passkeyRegistrationAllowed(current, new Date())) {
          throw new APIError("FORBIDDEN", { message: "For your security, sign in again before adding a passkey.", code: "RECENT_SIGN_IN_REQUIRED" });
        }
      }
    }),
    after: createAuthMiddleware(async (ctx) => {
      const rule = SUCCESS_EVENTS[ctx.path];
      if (!rule) return;
      const returned = ctx.context.returned;
      if (!returned || returned instanceof Error || (returned as { twoFactorRedirect?: boolean }).twoFactorRedirect) return;
      const hadSession = Boolean(ctx.context.session);
      const userId = ctx.context.newSession?.user.id ?? ctx.context.session?.user.id;
      if (!userId) return;
      const type = typeof rule === "function" ? rule(hadSession) : rule;
      await recordSecurityEvent(userId, type, { ip: ctx.request ? clientIp(ctx.request.headers) : null, userAgent: ctx.request?.headers.get("user-agent") ?? null });
    }),
  },
  plugins: [
    ...captchaPlugin(),
    // Opt-in: refuse passwords found in known breaches. Only the first 5 characters of the
    // password's SHA-1 hash are sent to the Have I Been Pwned range API (k-anonymity).
    ...((process.env.PASSWORD_BREACH_CHECK ?? "").toLowerCase() === "true"
      ? [haveIBeenPwned({ customPasswordCompromisedMessage: "This password has appeared in a data breach. Please choose a different one." })]
      : []),
    twoFactor({
      issuer: "Lantern & Leaf",
      twoFactorTable: "twoFactors",
      // Standard RFC 6238 codes (6 digits, 30 s): any authenticator app works.
      totpOptions: { digits: 6, period: 30 },
      backupCodeOptions: { amount: 10, length: 10, storeBackupCodes: "encrypted" },
      accountLockout: { enabled: true, maxFailedAttempts: 10, durationSeconds: 15 * 60 },
    }),
    passkey({
      rpID,
      rpName: "Lantern & Leaf",
      origin: rpOrigin,
      // Every passkey use must unlock with the device's PIN, fingerprint or face (checked by
      // the authenticator; nothing biometric reaches us). Security keys are allowed.
      authenticatorSelection: { userVerification: "required", residentKey: "preferred" },
      schema: { passkey: { modelName: "passkeys" } },
    }),
    nextCookies(),
  ],
});

export type Session = typeof auth.$Infer.Session;
