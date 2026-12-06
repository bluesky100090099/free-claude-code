import { CreateBucketCommand, GetObjectCommand, HeadObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { beforeAll, describe, expect, it } from "vitest";
import { S3StorageDriver, s3SettingsFromEnv } from "@/server/storage/s3";

describe("S3 settings", () => {
  it("requires a bucket and paired keys, and validates the prefix", () => {
    expect(() => s3SettingsFromEnv({})).toThrow(/S3_BUCKET/);
    expect(() => s3SettingsFromEnv({ S3_BUCKET: "b", S3_ACCESS_KEY_ID: "x" })).toThrow(/both/);
    expect(() => s3SettingsFromEnv({ S3_BUCKET: "b", S3_PREFIX: "../x" })).toThrow(/S3_PREFIX/);
    const s = s3SettingsFromEnv({ S3_BUCKET: "b", S3_PREFIX: "/prod/", S3_SERVER_SIDE_ENCRYPTION: "none" });
    expect(s).toMatchObject({ bucket: "b", prefix: "prod", region: "auto", serverSideEncryption: null, forcePathStyle: false, credentials: undefined });
    expect(s3SettingsFromEnv({ S3_BUCKET: "b" }).serverSideEncryption).toBe("AES256");
    // Empty values (as left by copying .env.example) mean the defaults.
    expect(s3SettingsFromEnv({ S3_BUCKET: "b", S3_SERVER_SIDE_ENCRYPTION: "", S3_REGION: "", S3_ACCESS_KEY_ID: "", S3_SECRET_ACCESS_KEY: "" })).toMatchObject({ serverSideEncryption: "AES256", region: "auto", credentials: undefined });
    expect(s3SettingsFromEnv({ S3_BUCKET: "b", S3_SERVER_SIDE_ENCRYPTION: "aws:kms" }).serverSideEncryption).toBe("aws:kms");
    expect(() => s3SettingsFromEnv({ S3_BUCKET: "b", S3_SERVER_SIDE_ENCRYPTION: "rot13" })).toThrow(/S3_SERVER_SIDE_ENCRYPTION/);
  });

  it("refuses unsafe keys before any request", async () => {
    const d = new S3StorageDriver(s3SettingsFromEnv({ S3_BUCKET: "b", S3_REGION: "us-east-1", S3_ACCESS_KEY_ID: "x", S3_SECRET_ACCESS_KEY: "y", S3_ENDPOINT: "http://127.0.0.1:9" }));
    await expect(d.get("../etc/passwd")).rejects.toThrow(/Unsafe storage key/);
  });

  it("does not leak credentials in errors", async () => {
    const d = new S3StorageDriver(
      s3SettingsFromEnv({ S3_BUCKET: "b", S3_REGION: "us-east-1", S3_ACCESS_KEY_ID: "AKIDLEAKCHECK", S3_SECRET_ACCESS_KEY: "SECRETLEAKCHECK", S3_ENDPOINT: "http://127.0.0.1:9", S3_FORCE_PATH_STYLE: "true" }),
    );
    const err = await d.put("books/a/file.epub", new Uint8Array([1]), "application/epub+zip").catch((e: Error) => e);
    expect(String((err as Error).message)).toBe("Storage put failed");
    expect(String(err)).not.toMatch(/LEAKCHECK/);
  }, 30_000);
});

// Runs against a real S3-compatible server when S3_TEST_ENDPOINT is set
// (e.g. `moto_server -p 5055` and S3_TEST_ENDPOINT=http://127.0.0.1:5055).
const endpoint = process.env.S3_TEST_ENDPOINT;
describe.skipIf(!endpoint)("S3StorageDriver against an S3-compatible server", () => {
  const env = { S3_BUCKET: `ll-test-${Date.now()}`, S3_REGION: "us-east-1", S3_ENDPOINT: endpoint, S3_FORCE_PATH_STYLE: "true", S3_ACCESS_KEY_ID: "test", S3_SECRET_ACCESS_KEY: "test", S3_PREFIX: "app" };
  const settings = s3SettingsFromEnv(env);
  const raw = new S3Client({ region: "us-east-1", endpoint, forcePathStyle: true, credentials: settings.credentials });
  const d = new S3StorageDriver(settings);

  beforeAll(async () => {
    await raw.send(new CreateBucketCommand({ Bucket: env.S3_BUCKET }));
  });

  it("round-trips bytes and metadata under the prefix, with encryption and no-store", async () => {
    const bytes = new Uint8Array(300_000).map((_, i) => i % 251);
    await d.put("books/abc/file.epub", bytes, "application/epub+zip");
    expect(await d.stat("books/abc/file.epub")).toEqual({ size: 300_000, contentType: "application/epub+zip" });
    expect(Buffer.from((await d.get("books/abc/file.epub"))!).equals(Buffer.from(bytes))).toBe(true);
    const head = await raw.send(new HeadObjectCommand({ Bucket: env.S3_BUCKET, Key: "app/books/abc/file.epub" }));
    expect(head.ServerSideEncryption).toBe("AES256");
    expect(head.CacheControl).toBe("private, no-store");
    // The key outside the prefix does not exist.
    await expect(raw.send(new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: "books/abc/file.epub" }))).rejects.toThrow();
  });

  it("returns null for missing objects and deletes idempotently", async () => {
    expect(await d.get("books/missing/file.pdf")).toBeNull();
    expect(await d.stat("books/missing/file.pdf")).toBeNull();
    await d.put("covers/x/file.png", new Uint8Array([9]), "image/png");
    await d.delete("covers/x/file.png");
    await d.delete("covers/x/file.png");
    expect(await d.get("covers/x/file.png")).toBeNull();
  });
});
