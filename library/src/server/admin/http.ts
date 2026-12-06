import "server-only";
import { json } from "@/server/content/http";
import { AdminInputError } from "./errors";

/** Turn a domain error into a response; anything unexpected is logged and hidden. */
export function adminErrorResponse(e: unknown): Response {
  if (e instanceof AdminInputError) return json({ error: e.message, fields: e.fields }, { status: 400 });
  console.error("[admin]", e);
  return json({ error: "Something went wrong on the server. Nothing was changed; try again." }, { status: 500 });
}

/**
 * Read one uploaded file from a multipart request, refusing oversized bodies before they
 * are read (Content-Length) and again after (actual size).
 */
export async function readUpload(req: Request, maxBytes: number): Promise<{ bytes: Uint8Array; name: string } | Response> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  const limitMb = Math.round(maxBytes / 1024 / 1024);
  if (declared > maxBytes + 64 * 1024) return json({ error: `The file is too large (at most ${limitMb} MB).` }, { status: 413 });
  if (!(req.headers.get("content-type") ?? "").startsWith("multipart/form-data")) return json({ error: "Send the file as a form upload." }, { status: 415 });
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return json({ error: "The upload couldn’t be read. Try again." }, { status: 400 });
  }
  const file = form.get("file");
  if (!(file instanceof File)) return json({ error: "Choose a file to upload." }, { status: 400 });
  if (file.size > maxBytes) return json({ error: `The file is too large (at most ${limitMb} MB).` }, { status: 413 });
  return { bytes: new Uint8Array(await file.arrayBuffer()), name: file.name || "upload" };
}
