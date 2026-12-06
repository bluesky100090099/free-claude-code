import Link from "next/link";
import { connection } from "next/server";
import { Lantern } from "@/components/SiteHeader";
import { CaptchaProvider } from "@/features/auth/captcha";
import { turnstileSiteKey } from "@/server/security/captcha";

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  // Read the Turnstile site key at request time, not at build time.
  await connection();
  return (
    <div className="mx-auto flex max-w-md flex-col px-4 py-12 sm:py-16">
      <Link href="/" className="mx-auto mb-6" aria-label="Home">
        <Lantern className="h-12 w-12" />
      </Link>
      <div className="card p-6 sm:p-8">
        <CaptchaProvider siteKey={turnstileSiteKey()}>{children}</CaptchaProvider>
      </div>
    </div>
  );
}
