import Link from "next/link";
import { Lantern } from "@/components/SiteHeader";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto flex max-w-md flex-col px-4 py-12 sm:py-16">
      <Link href="/" className="mx-auto mb-6" aria-label="Home">
        <Lantern className="h-12 w-12" />
      </Link>
      <div className="card p-6 sm:p-8">{children}</div>
    </div>
  );
}
