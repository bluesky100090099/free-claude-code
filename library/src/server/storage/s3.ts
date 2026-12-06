import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client, type ServerSideEncryption } from "@aws-sdk/client-s3";
import { assertSafeKey, type StorageDriver, type StoredObject } from "./types";

type Env = Record<string, string | undefined>;

export type S3Settings = {
  bucket: string;
  region: string;
  endpoint?: string;
  forcePathStyle: boolean;
  prefix: string;
  /** Server-side encryption header sent with every upload; null when the service encrypts on its own and refuses the header. */
  serverSideEncryption: ServerSideEncryption | null;
  credentials?: { accessKeyId: string; secretAccessKey: string };
};

/**
 * Reads S3 settings from the environment. Works with AWS S3 and S3-compatible services
 * (Cloudflare R2, Backblaze B2, Wasabi, MinIO, …) through S3_ENDPOINT. Keys are optional:
 * without them the AWS default credential chain is used (instance role, etc.).
 */
export function s3SettingsFromEnv(env: Env = process.env): S3Settings {
  const bucket = (env.S3_BUCKET ?? "").trim();
  if (!bucket) throw new Error("S3_BUCKET must be set for STORAGE_DRIVER=s3");
  const sse = (env.S3_SERVER_SIDE_ENCRYPTION ?? "").trim() || "AES256";
  if (!["AES256", "aws:kms", "aws:kms:dsse", "none"].includes(sse.toLowerCase() === "none" ? "none" : sse)) throw new Error("S3_SERVER_SIDE_ENCRYPTION must be AES256, aws:kms, aws:kms:dsse or none");
  const id = env.S3_ACCESS_KEY_ID?.trim();
  const secret = env.S3_SECRET_ACCESS_KEY?.trim();
  if (Boolean(id) !== Boolean(secret)) throw new Error("Set both S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY, or neither");
  const prefix = (env.S3_PREFIX ?? "").trim().replace(/^\/+|\/+$/g, "");
  if (prefix && !/^[a-z0-9][a-z0-9/_.-]{0,60}$/.test(prefix)) throw new Error("S3_PREFIX may contain only lowercase letters, digits, / _ . -");
  return {
    bucket,
    region: (env.S3_REGION ?? "auto").trim() || "auto",
    endpoint: env.S3_ENDPOINT?.trim() || undefined,
    forcePathStyle: (env.S3_FORCE_PATH_STYLE ?? "").trim().toLowerCase() === "true",
    prefix,
    serverSideEncryption: sse.toLowerCase() === "none" ? null : (sse as ServerSideEncryption),
    credentials: id && secret ? { accessKeyId: id, secretAccessKey: secret } : undefined,
  };
}

const notFound = (e: unknown) => {
  const err = e as { name?: string; $metadata?: { httpStatusCode?: number } };
  return err?.name === "NoSuchKey" || err?.name === "NotFound" || err?.$metadata?.httpStatusCode === 404;
};

/**
 * Private object storage in an S3 bucket. The bucket must block public access: objects are
 * read only by the server, inside authorised route handlers, and no public or presigned URL
 * is ever handed to a browser. Errors are rethrown without the request or credentials.
 */
export class S3StorageDriver implements StorageDriver {
  private readonly client: S3Client;

  constructor(private readonly settings: S3Settings, client?: S3Client) {
    this.client =
      client ??
      new S3Client({
        region: settings.region,
        endpoint: settings.endpoint,
        forcePathStyle: settings.forcePathStyle,
        credentials: settings.credentials,
        maxAttempts: 3,
      });
  }

  private key(key: string) {
    assertSafeKey(key);
    return this.settings.prefix ? `${this.settings.prefix}/${key}` : key;
  }

  private fail(op: string, e: unknown): never {
    const err = e as { name?: string; $metadata?: { httpStatusCode?: number } };
    console.error(`[storage:s3] ${op} failed: ${err?.$metadata?.httpStatusCode ?? "-"} ${err?.name ?? "Error"}`);
    throw new Error(`Storage ${op} failed`);
  }

  async put(key: string, data: Uint8Array, contentType: string) {
    const Key = this.key(key);
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.settings.bucket,
          Key,
          Body: data,
          ContentType: contentType,
          ContentLength: data.byteLength,
          CacheControl: "private, no-store",
          ...(this.settings.serverSideEncryption ? { ServerSideEncryption: this.settings.serverSideEncryption } : {}),
        }),
      );
    } catch (e) {
      this.fail("put", e);
    }
  }

  async get(key: string): Promise<Uint8Array | null> {
    const Key = this.key(key);
    try {
      const res = await this.client.send(new GetObjectCommand({ Bucket: this.settings.bucket, Key }));
      if (!res.Body) return null;
      return await res.Body.transformToByteArray();
    } catch (e) {
      if (notFound(e)) return null;
      this.fail("get", e);
    }
  }

  async stat(key: string): Promise<StoredObject | null> {
    const Key = this.key(key);
    try {
      const res = await this.client.send(new HeadObjectCommand({ Bucket: this.settings.bucket, Key }));
      return { size: Number(res.ContentLength ?? 0), contentType: res.ContentType ?? "application/octet-stream" };
    } catch (e) {
      if (notFound(e)) return null;
      this.fail("stat", e);
    }
  }

  async delete(key: string) {
    const Key = this.key(key);
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: this.settings.bucket, Key }));
    } catch (e) {
      if (notFound(e)) return;
      this.fail("delete", e);
    }
  }
}
