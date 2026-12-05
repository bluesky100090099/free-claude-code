"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { localProgress } from "./local-store";

const subscribe = (cb: () => void) => {
  window.addEventListener("storage", cb);
  return () => window.removeEventListener("storage", cb);
};

/** Shows this browser's saved position for the book, if any. */
export function ContinueReading({ bookId, slug }: { bookId: string; slug: string }) {
  const snapshot = useSyncExternalStore(
    subscribe,
    () => JSON.stringify(localProgress.latest(bookId)),
    () => "null",
  );
  const p = JSON.parse(snapshot) as ReturnType<typeof localProgress.latest>;
  if (!p) return null;
  const pct = Math.max(0, Math.min(100, Math.round(p.percent)));
  const where = p.locator.format === "pdf" ? `page ${p.locator.page}` : `${pct}% through`;
  return (
    <div className="card mt-6 p-5" aria-labelledby="progress-title">
      <h2 id="progress-title" className="text-xl">
        Your reading
      </h2>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-parchment" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Reading progress">
        <div className="h-full rounded-full bg-moss" style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-2 text-sm text-muted">
        You’re {where} ({p.format.toUpperCase()}). Saved in this browser.
      </p>
      <Link href={`/read/${slug}?format=${p.format}`} className="btn btn-primary mt-4">
        Continue reading
      </Link>
    </div>
  );
}
