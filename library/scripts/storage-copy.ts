/**
 * Copy every stored file the database refers to from one storage driver to another, e.g.
 * from local disk to an S3 bucket before switching STORAGE_DRIVER in production.
 *
 *   npm run storage:copy -- --from=local --to=s3 [--dry-run]
 *
 * Source "local" reads STORAGE_LOCAL_DIR (default ./storage); "s3" reads the S3_* settings.
 * Book files are checked against the SHA-256 stored at upload, before and after copying.
 * Generated preview PDFs (previews/…) are a cache and are rebuilt on demand, so they are skipped.
 * Nothing is deleted from the source. Prints keys and counts only, never file contents or keys.
 */
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
config({ quiet: true });

import { createHash } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { isNotNull } from "drizzle-orm";
import { Pool } from "pg";
import * as s from "../src/server/db/schema";
import { LocalStorageDriver } from "../src/server/storage/local";
import { S3StorageDriver, s3SettingsFromEnv } from "../src/server/storage/s3";
import type { StorageDriver } from "../src/server/storage/types";

function driver(kind: string | undefined): StorageDriver {
  if (kind === "local") return new LocalStorageDriver(process.env.STORAGE_LOCAL_DIR ?? "./storage");
  if (kind === "s3") return new S3StorageDriver(s3SettingsFromEnv());
  throw new Error(`Use --from and --to with "local" or "s3" (got ${JSON.stringify(kind)})`);
}

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const dryRun = process.argv.includes("--dry-run");

async function main() {
  const from = driver(arg("from"));
  const to = driver(arg("to"));
  if (arg("from") === arg("to")) throw new Error("--from and --to must differ");
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const db = drizzle(pool, { schema: s });
  try {
    const files = await db.select({ key: s.bookFiles.storageKey, sha256: s.bookFiles.sha256 }).from(s.bookFiles);
    const covers = await db.select({ key: s.books.coverKey }).from(s.books).where(isNotNull(s.books.coverKey));
    const audio = await db.select({ key: s.audioAssets.storageKey, type: s.audioAssets.mimeType }).from(s.audioAssets);
    const items: { key: string; sha256?: string; type?: string }[] = [
      ...files,
      ...covers.map((c) => ({ key: c.key! })),
      ...audio,
    ];
    let copied = 0;
    let skipped = 0;
    const problems: string[] = [];
    for (const item of items) {
      const existing = await to.stat(item.key);
      const meta = await from.stat(item.key);
      if (!meta) {
        problems.push(`missing in source: ${item.key}`);
        continue;
      }
      if (existing && existing.size === meta.size) {
        skipped++;
        continue;
      }
      if (dryRun) {
        copied++;
        continue;
      }
      const bytes = await from.get(item.key);
      if (!bytes) {
        problems.push(`missing in source: ${item.key}`);
        continue;
      }
      if (item.sha256 && createHash("sha256").update(bytes).digest("hex") !== item.sha256) {
        problems.push(`checksum mismatch in source: ${item.key}`);
        continue;
      }
      await to.put(item.key, bytes, meta.contentType || item.type || "application/octet-stream");
      const back = await to.get(item.key);
      if (!back || (item.sha256 && createHash("sha256").update(back).digest("hex") !== item.sha256) || back.byteLength !== bytes.byteLength) {
        problems.push(`verification failed after copy: ${item.key}`);
        continue;
      }
      copied++;
    }
    console.log(`${dryRun ? "[dry run] would copy" : "copied"} ${copied}, already present ${skipped}, problems ${problems.length} (of ${items.length} files)`);
    for (const p of problems) console.log(` - ${p}`);
    if (problems.length) process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

main().catch((e: Error) => {
  console.error(e.message);
  process.exit(1);
});
