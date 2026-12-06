import "server-only";
import { randomUUID } from "node:crypto";
import { LocalStorageDriver } from "./local";
import { S3StorageDriver, s3SettingsFromEnv } from "./s3";
import type { StorageDriver } from "./types";

let driver: StorageDriver | undefined;

export function storage(): StorageDriver {
  if (driver) return driver;
  const kind = (process.env.STORAGE_DRIVER ?? "").trim().toLowerCase() || "local";
  if (kind === "local") {
    driver = new LocalStorageDriver(process.env.STORAGE_LOCAL_DIR ?? "./storage");
    return driver;
  }
  if (kind === "s3") {
    driver = new S3StorageDriver(s3SettingsFromEnv());
    return driver;
  }
  throw new Error(`Unsupported STORAGE_DRIVER: ${kind}`);
}

/** New random key under a namespace, e.g. newKey("books", "epub") → books/3f…/file.epub */
export function newKey(namespace: "books" | "covers" | "audio", ext: string): string {
  const safeExt = ext.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8);
  return `${namespace}/${randomUUID()}/file.${safeExt}`;
}
