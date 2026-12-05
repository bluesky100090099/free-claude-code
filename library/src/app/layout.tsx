import type { Metadata, Viewport } from "next";
import { site } from "@/config/site";
import { getCurrentUser } from "@/server/auth/viewer";
import { getEnvironmentSettings } from "@/server/settings";
import { Providers } from "./Providers";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: `${site.name} — ${site.tagline}`, template: `%s · ${site.name}` },
  description: site.description,
  metadataBase: new URL(process.env.APP_URL ?? "http://localhost:3000"),
};

// Pages depend on the database, the session and entitlements: always render per request.
export const dynamic = "force-dynamic";

export const viewport: Viewport = {
  themeColor: "#2a1f17",
  colorScheme: "light",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const [environment, viewer] = await Promise.all([getEnvironmentSettings(), getCurrentUser()]);
  return (
    <html lang="en" className="h-full antialiased">
      <body className="flex min-h-full flex-col bg-paper text-ink">
        <a href="#main" className="skip-link">
          Skip to content
        </a>
        <Providers environment={environment} accountHemisphere={viewer?.hemisphere ?? null}>{children}</Providers>
      </body>
    </html>
  );
}
