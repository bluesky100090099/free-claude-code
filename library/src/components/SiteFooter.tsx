import Link from "next/link";
import { site } from "@/config/site";
import { Lantern } from "./SiteHeader";

export function SiteFooter() {
  return (
    <footer className="mt-24 bg-walnut text-paper">
      <div className="mx-auto grid max-w-7xl gap-10 px-4 py-14 sm:px-6 md:grid-cols-[2fr_1fr_1fr]">
        <div>
          <div className="flex items-center gap-2.5">
            <Lantern />
            <span className="font-display text-2xl">{site.name}</span>
          </div>
          <p className="mt-3 max-w-sm text-sm text-paper/80">{site.description}</p>
        </div>
        <nav aria-label="Explore">
          <h2 className="font-sans text-xs font-semibold uppercase tracking-[0.16em] text-brass-bright">Explore</h2>
          <ul className="mt-3 space-y-2 text-sm">
            <li><Link className="hover:underline" href="/">The Library</Link></li>
            <li><Link className="hover:underline" href="/store">Bookstore</Link></li>
            <li><Link className="hover:underline" href="/store?sort=newest">New releases</Link></li>
          </ul>
        </nav>
        <div>
          <h2 className="font-sans text-xs font-semibold uppercase tracking-[0.16em] text-brass-bright">Credits</h2>
          <p className="mt-3 text-sm text-paper/80">
            The seasonal soundscapes and 3D library are generated in your browser. Sounds are synthesised; no third-party recordings are used.
          </p>
        </div>
      </div>
      <div className="border-t border-paper/15">
        <p className="mx-auto max-w-7xl px-4 py-5 text-xs text-paper/70 sm:px-6">
          © {new Date().getFullYear()} {site.publisherName}. All rights reserved.
        </p>
      </div>
    </footer>
  );
}
