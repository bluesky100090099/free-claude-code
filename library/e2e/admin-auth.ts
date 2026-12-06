import { readFile } from "node:fs/promises";
import { expect, type Page } from "@playwright/test";
import { totp } from "../tests/support/totp";
import { E2E_ADMIN_FILE } from "./global-setup";

export type AdminCreds = { email: string; password: string; totpSecret: string };

export async function adminCredentials(): Promise<AdminCreds> {
  return JSON.parse(await readFile(E2E_ADMIN_FILE, "utf8"));
}

/** Sign in as the e2e administrator: password, then the authenticator code. */
export async function signInAdmin(page: Page, next = "/library") {
  const a = await adminCredentials();
  await page.goto(`/sign-in?next=${encodeURIComponent(next)}`);
  await page.getByLabel("Email").fill(a.email);
  await page.getByLabel("Password", { exact: true }).fill(a.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/sign-in\/verify/);
  await page.getByTestId("two-factor-code").fill(totp(a.totpSecret));
  await page.getByRole("button", { name: "Verify and sign in" }).click();
  await expect(page).not.toHaveURL(/\/sign-in/);
}
