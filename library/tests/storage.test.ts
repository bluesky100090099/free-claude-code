import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { LocalStorageDriver } from "@/server/storage/local";
import { assertSafeKey } from "@/server/storage/types";

describe("storage keys", () => {
  it("rejects traversal and odd keys", () => {
    for (const k of ["../etc/passwd", "books/../../x", "/abs", "a//b", "UPPER", "", "books/x/"]) {
      expect(() => assertSafeKey(k), k).toThrow();
    }
    expect(() => assertSafeKey("books/3f2a/file.epub")).not.toThrow();
  });
});

describe("LocalStorageDriver", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lib-storage-"));
  afterAll(() => rm(dir, { recursive: true, force: true }));
  const s = new LocalStorageDriver(dir);

  it("round-trips bytes and metadata", async () => {
    await s.put("books/a/file.epub", new Uint8Array([1, 2, 3]), "application/epub+zip");
    expect(Array.from((await s.get("books/a/file.epub"))!)).toEqual([1, 2, 3]);
    expect(await s.stat("books/a/file.epub")).toEqual({ size: 3, contentType: "application/epub+zip" });
    await s.delete("books/a/file.epub");
    expect(await s.get("books/a/file.epub")).toBeNull();
  });
});
