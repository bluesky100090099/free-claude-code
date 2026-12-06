import Link from "next/link";
import { getCurrentUser } from "@/server/auth/viewer";

/** Header links that depend on who is signed in (resolved on the server). */
export async function AccountNav() {
  const viewer = await getCurrentUser();
  if (!viewer) {
    return (
      <>
        <Link href="/sign-in" className="whitespace-nowrap rounded-full px-3 py-2 text-sm font-medium text-ink-soft hover:bg-parchment hover:text-ink">
          Sign in
        </Link>
        <Link href="/sign-up" className="btn btn-primary hidden min-h-10 px-4 py-1.5 text-sm sm:inline-flex">
          Join
        </Link>
      </>
    );
  }
  const first = viewer.name.split(/\s+/)[0] || "Account";
  return (
    <>
      {/* A convenience link only: /admin checks administrator rights on the server itself. */}
      {viewer.role === "admin" ? (
        <Link href="/admin" className="whitespace-nowrap rounded-full px-3 py-2 text-sm font-medium text-ink-soft hover:bg-parchment hover:text-ink">
          Admin
        </Link>
      ) : null}
      <Link href="/library" className="whitespace-nowrap rounded-full px-3 py-2 text-sm font-medium text-ink-soft hover:bg-parchment hover:text-ink">
        My library
      </Link>
      <Link href="/account" className="whitespace-nowrap rounded-full border border-line px-3 py-1.5 text-sm font-medium text-ink hover:bg-parchment" aria-label={`Account settings for ${viewer.name}`}>
        {first.length > 14 ? `${first.slice(0, 13)}…` : first}
      </Link>
    </>
  );
}
