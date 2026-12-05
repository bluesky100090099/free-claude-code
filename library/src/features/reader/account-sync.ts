"use client";

import type { LocalBookmark, LocalLocator } from "./local-store";

/**
 * Signed-in readers: reading position and bookmarks are stored in their account through
 * /api/me/* (same-origin, cookie session). The server checks the session and the book's
 * visibility on every call; nothing here is trusted for access decisions.
 */
export type AccountReading = {
  progress: { locator: LocalLocator; percent: number; updatedAt: string } | null;
  bookmarks: LocalBookmark[];
};

const opts = (method: string, body?: unknown, keepalive = false): RequestInit => ({
  method,
  credentials: "same-origin",
  keepalive,
  headers: body === undefined ? undefined : { "Content-Type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});

export async function putProgress(bookId: string, locator: LocalLocator, percent: number, keepalive = false): Promise<boolean> {
  try {
    const res = await fetch(`/api/me/progress/${bookId}`, opts("PUT", { locator, percent: Math.max(0, Math.min(100, percent)) }, keepalive));
    return res.ok;
  } catch {
    return false;
  }
}

export async function addAccountBookmark(bookId: string, locator: LocalLocator, label: string): Promise<LocalBookmark | null> {
  try {
    const res = await fetch(`/api/me/bookmarks/${bookId}`, opts("POST", { locator, label: label.slice(0, 200) }));
    if (!res.ok) return null;
    return ((await res.json()) as { bookmark: LocalBookmark }).bookmark;
  } catch {
    return null;
  }
}

export async function deleteAccountBookmark(bookId: string, id: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/me/bookmarks/${bookId}?id=${encodeURIComponent(id)}`, opts("DELETE"));
    return res.ok || res.status === 404;
  } catch {
    return false;
  }
}
