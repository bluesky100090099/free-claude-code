"use client";

import { passkeyClient } from "@better-auth/passkey/client";
import { twoFactorClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

/** Browser client for the Better Auth endpoints under /api/auth (same origin). */
export const authClient = createAuthClient({ plugins: [twoFactorClient(), passkeyClient()] });

type AuthError = { status?: number; code?: string; message?: string } | null | undefined;

/** Plain-language messages; never reveal whether an account exists. */
export function authErrorMessage(error: AuthError, fallback = "Something went wrong. Please try again."): string {
  if (!error) return fallback;
  if (error.status === 429) return "Too many attempts. Please wait a few minutes and try again.";
  switch (error.code) {
    case "INVALID_EMAIL_OR_PASSWORD":
      return "That email and password don’t match an account.";
    case "EMAIL_NOT_VERIFIED":
      return "Please confirm your email address first. We’ve sent you a new confirmation link.";
    case "PASSWORD_TOO_SHORT":
      return "Use at least 10 characters for your password.";
    case "PASSWORD_TOO_LONG":
      return "Use 128 characters or fewer for your password.";
    case "INVALID_EMAIL":
      return "Enter a valid email address.";
    case "INVALID_PASSWORD":
      return "Your current password isn’t correct.";
    case "INVALID_CODE":
    case "INVALID_BACKUP_CODE":
      return "That code didn’t work. Check it and try again.";
    case "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE":
    case "ACCOUNT_TEMPORARILY_LOCKED":
      return "Too many wrong codes. Wait 15 minutes and try again.";
    case "INVALID_TWO_FACTOR_COOKIE":
      return "Your sign-in took too long. Please start again.";
    case "ADMIN_REQUIRES_TWO_FACTOR":
      return "Administrators must keep two-step verification turned on.";
    case "RECENT_SIGN_IN_REQUIRED":
      return "For your security, sign out and sign in again before adding a passkey.";
    case "PASSWORD_COMPROMISED":
      return "This password has appeared in a data breach. Please choose a different one.";
    case "MISSING_RESPONSE":
    case "VERIFICATION_FAILED":
      return "Please complete the human check above and try again.";
    case "INVALID_TOKEN":
      return "This link is invalid or has expired. Please request a new one.";
    default:
      return error.status === 403 ? "This request was refused. Reload the page and try again." : fallback;
  }
}
