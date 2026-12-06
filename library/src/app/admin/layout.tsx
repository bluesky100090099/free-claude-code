import type { Metadata } from "next";
import Link from "next/link";
import { Lantern } from "@/components/SiteHeader";
import { site } from "@/config/site";
import { requireAdminPage } from "@/server/admin/guard";

export const metadata: Metadata = { title: { default: "Admin", template: `%s · Admin · ${site.name}` }, robots: { index: false, follow: false } };

const NAV = [
  ["/admin", "Overview"],
  ["/admin/books", "Books"],
  ["/admin/contributors", "Contributors"],
  ["/admin/categories", "Categories"],
  ["/admin/users", "Readers"],
  ["/admin/orders", "Orders"],
  ["/admin/memberships", "Memberships"],
  ["/admin/coupons", "Discount codes"],
  ["/admin/settings", "Settings"],
  ["/admin/audit", "Activity log"],
] as const;

/**
 * Admin chrome. The check here only decides whether to draw the chrome: every admin page,
 * server action and route handler performs its own administrator check on the server.
 */
export default async function AdminLayout({ children }: LayoutProps<"/admin">) {
  const admin = await requireAdminPage("/admin");
  return (
    <div className="flex min-h-full flex-1 flex-col bg-paper">
      <header className="border-b border-line bg-walnut text-paper">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3 px-4 py-3 sm:px-6">
          <Link href="/admin" className="flex items-center gap-2">
            <Lantern className="h-7 w-7" />
            <span className="font-display text-xl">{site.name}</span>
            <span className="rounded-full border border-paper/40 px-2 py-0.5 text-xs font-semibold uppercase tracking-wider">Admin</span>
          </Link>
          <span className="ml-auto text-sm opacity-80">Signed in as {admin.email}</span>
          <Link href="/" className="rounded-full border border-paper/40 px-3 py-1 text-sm hover:bg-paper/10">
            View site
          </Link>
        </div>
        <nav aria-label="Admin" className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-3 pb-2 sm:px-5">
          {NAV.map(([href, label]) => (
            <Link key={href} href={href} className="whitespace-nowrap rounded-full px-3 py-1.5 text-sm font-medium text-paper/90 hover:bg-paper/10 hover:text-paper">
              {label}
            </Link>
          ))}
        </nav>
      </header>
      <main id="main" className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6">
        {children}
      </main>
    </div>
  );
}
