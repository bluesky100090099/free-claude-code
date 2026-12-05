import Link from "next/link";
import { site } from "@/config/site";
import type { ReactNode } from "react";

export function SiteHeader({ account }: { account?: ReactNode }) {
  return (
    <header className="sticky top-0 z-40 border-b border-line/70 bg-paper/90 backdrop-blur supports-[backdrop-filter]:bg-paper/75">
      <div className="mx-auto flex max-w-7xl items-center gap-4 px-4 py-3 sm:px-6">
        <Link href="/" className="group flex items-center gap-2.5" aria-label={`${site.name} — home`}>
          <Lantern />
          <span className="font-display text-2xl leading-none text-ink">{site.name}</span>
        </Link>

        <nav aria-label="Main" className="ml-4 hidden items-center gap-1 md:flex">
          <NavLink href="/">The Library</NavLink>
          <NavLink href="/store">Bookstore</NavLink>
          <NavLink href="/store?access=subscription">Membership</NavLink>
        </nav>

        <form action="/store" role="search" className="ml-auto hidden sm:block">
          <label htmlFor="site-search" className="sr-only">
            Search books
          </label>
          <input
            id="site-search"
            name="q"
            type="search"
            placeholder="Search titles, authors…"
            className="field h-10 min-h-0 w-56 rounded-full py-1.5 text-sm lg:w-72"
          />
        </form>
        <div className="ml-auto flex items-center gap-2 sm:ml-0">
          {account}
        </div>
      </div>
      <nav aria-label="Main (mobile)" className="flex gap-1 overflow-x-auto px-3 pb-2 md:hidden">
        <NavLink href="/">The Library</NavLink>
        <NavLink href="/store">Bookstore</NavLink>
        <NavLink href="/store?access=subscription">Membership</NavLink>
      </nav>
    </header>
  );
}

function NavLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="whitespace-nowrap rounded-full px-3 py-2 text-sm font-medium text-ink-soft transition-colors hover:bg-parchment hover:text-ink"
    >
      {children}
    </Link>
  );
}

export function Lantern({ className = "h-8 w-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <path d="M16 3v3" stroke="var(--walnut)" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M11 7h10l-1 2H12z" fill="var(--walnut)" />
      <path d="M12 9h8l1.5 14h-11z" fill="var(--brass-bright)" opacity="0.9" />
      <path d="M16 12c1.6 2 1.8 4.2 0 6.5-1.8-2.3-1.6-4.5 0-6.5z" fill="#fff4d6" />
      <path d="M10 23h12v2.5H10z" fill="var(--walnut)" />
      <path d="M21 9c3.5 1.5 6 4 6.5 7.5-2.5-1-4.8-1-6.2-.2" fill="var(--moss)" opacity="0.85" />
    </svg>
  );
}
