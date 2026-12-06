/** True when a URL points at this machine (local development and browser tests). */
export function isLocalDeployment(appUrl = process.env.APP_URL ?? ""): boolean {
  try {
    const host = new URL(appUrl).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  } catch {
    return false;
  }
}
