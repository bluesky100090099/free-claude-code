import "server-only";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { db } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { isLocalDeployment, sendEmail } from "@/server/email";
import { existingAccountMessage, passwordChangedMessage, resetPasswordMessage, verifyEmailMessage } from "@/server/email/templates";
import { hashPassword, PASSWORD_MAX, PASSWORD_MIN, verifyPassword } from "./password";

const appUrl = process.env.BETTER_AUTH_URL || process.env.APP_URL || "http://localhost:3000";
const secureCookies = new URL(appUrl).protocol === "https:";

if (process.env.NODE_ENV === "production" && !isLocalDeployment(appUrl) && !secureCookies) {
  // A public deployment must use HTTPS, or session cookies could travel in clear text.
  throw new Error("BETTER_AUTH_URL / APP_URL must be an https:// URL in production");
}

/**
 * Authentication and sessions (Better Auth). Email + password only; no social providers.
 * Sessions are stored in Postgres and checked on every request (no cookie cache), so
 * signing out or revoking a session takes effect immediately.
 */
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
    },
  },
  advanced: {
    database: { generateId: "uuid" },
    useSecureCookies: secureCookies,
    cookiePrefix: "ll",
    ipAddress: { ipAddressHeaders: ["x-forwarded-for"] },
    // Explicit so the same CSRF/origin checks run in tests as in production (Better Auth
    // otherwise skips them under NODE_ENV=test).
    disableOriginCheck: false,
    disableCSRFCheck: false,
  },
  // Profile changes go through our own validated server actions; account deletion and
  // email changes need a support process first (purchases are tied to the account).
  disabledPaths: ["/delete-user", "/change-email", "/update-user"],
  plugins: [nextCookies()],
});

export type Session = typeof auth.$Infer.Session;
