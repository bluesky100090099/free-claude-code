import "server-only";

/**
 * The single server-side seam for "who is making this request".
 *
 * Stage 4 has no sign-in yet, so every request is anonymous. Stage 5 replaces the body
 * of this function with the auth library's session lookup; nothing else in the content
 * pipeline needs to change. Never derive the viewer from query parameters, headers set
 * by the client, or anything stored in the browser.
 */
export async function getCurrentUserId(): Promise<string | null> {
  return null;
}
