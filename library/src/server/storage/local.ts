import { mkdir, readFile, rm, rmdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { assertSafeKey, type StorageDriver } from "./types";

/** Stores files on local disk, outside `public/`. Development / single-server only. */
export class LocalStorageDriver implements StorageDriver {
  private readonly root: string;

  constructor(root: string) {
    this.root = path.resolve(root);
  }

  private resolve(key: string) {
    assertSafeKey(key);
    const full = path.resolve(this.root, key);
    if (!full.startsWith(this.root + path.sep)) throw new Error("Storage key escapes root");
    return full;
  }

  async put(key: string, data: Uint8Array, contentType: string) {
    const full = this.resolve(key);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, data, { mode: 0o600 });
    await writeFile(`${full}.meta.json`, JSON.stringify({ contentType }), { mode: 0o600 });
  }

  async get(key: string) {
    try {
      return new Uint8Array(await readFile(this.resolve(key)));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw e;
    }
  }

  async stat(key: string) {
    try {
      const full = this.resolve(key);
      const s = await stat(full);
      const meta = JSON.parse(await readFile(`${full}.meta.json`, "utf8")) as { contentType: string };
      return { size: s.size, contentType: meta.contentType };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw e;
    }
  }

  async delete(key: string) {
    const full = this.resolve(key);
    await rm(full, { force: true });
    await rm(`${full}.meta.json`, { force: true });
    // Keys are <namespace>/<uuid>/file.ext: remove the now-empty per-object folder too.
    await rmdir(path.dirname(full)).catch(() => {});
  }
}
