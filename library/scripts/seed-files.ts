/**
 * Development only: attach generated sample files to two existing seeded books so the
 * reader can be exercised end to end. The files are built by our own fixture code
 * (original text, generated images); no real book files are uploaded.
 *
 *   the-lamplighters-almanac          → sample EPUB
 *   the-cartographer-of-small-hours   → sample EPUB + sample PDF
 *
 * Re-running replaces the previous sample files. Refuses to run in production.
 */
import { config } from "dotenv";
config({ path: ".env.local" });
config();

import { createHash, randomUUID } from "node:crypto";
import { eq, and } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as s from "../src/server/db/schema";
import { LocalStorageDriver } from "../src/server/storage/local";
import { buildEpubManifest, openEpub } from "../src/server/content/epub";
import { buildPdfManifest, openPdf } from "../src/server/content/pdf";
import { buildSampleEpub } from "./fixtures/sample-epub";
import { buildSamplePdf } from "./fixtures/sample-pdf";

if (process.env.NODE_ENV === "production") {
  console.error("seed:files is for development only.");
  process.exit(1);
}
if ((process.env.STORAGE_DRIVER ?? "local") !== "local") {
  console.error("seed:files only writes to local storage.");
  process.exit(1);
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const db = drizzle(pool, { schema: s, casing: "snake_case" });
const store = new LocalStorageDriver(process.env.STORAGE_LOCAL_DIR ?? "./storage");

async function attach(slug: string, format: "epub" | "pdf", bytes: Uint8Array, filename: string) {
  const [book] = await db.select({ id: s.books.id, title: s.books.title }).from(s.books).where(eq(s.books.slug, slug));
  if (!book) throw new Error(`Book ${slug} not found. Run npm run db:seed first.`);
  const manifest = format === "epub" ? await buildEpubManifest(await openEpub(bytes)) : await buildPdfManifest(await openPdf(bytes));
  const key = `books/${randomUUID()}/file.${format}`;
  await store.put(key, bytes, format === "epub" ? "application/epub+zip" : "application/pdf");

  const [old] = await db.select().from(s.bookFiles).where(and(eq(s.bookFiles.bookId, book.id), eq(s.bookFiles.format, format)));
  const values = {
    bookId: book.id,
    format,
    storageKey: key,
    sizeBytes: bytes.byteLength,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    originalFilename: filename,
    manifest,
  } as const;
  if (old) {
    await db.update(s.bookFiles).set(values).where(eq(s.bookFiles.id, old.id));
    await store.delete(old.storageKey);
  } else {
    await db.insert(s.bookFiles).values(values);
  }
  const shape = manifest.format === "epub" ? `${manifest.chapters.length} spine documents` : `${manifest.pageCount} pages`;
  console.log(`  ${slug}: ${format.toUpperCase()} (${shape}, ${bytes.byteLength} bytes)`);
}

async function main() {
  console.log("Attaching sample files…");
  await attach("the-lamplighters-almanac", "epub", await buildSampleEpub({ title: "The Lamplighter’s Almanac", author: "Rowan Ellery" }), "lamplighters-almanac.epub");
  await attach("the-cartographer-of-small-hours", "epub", await buildSampleEpub({ title: "The Cartographer of Small Hours", author: "Rowan Ellery", chapters: 8 }), "cartographer.epub");
  await attach("the-cartographer-of-small-hours", "pdf", await buildSamplePdf({ title: "The Cartographer of Small Hours" }), "cartographer.pdf");
  console.log("Done.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
