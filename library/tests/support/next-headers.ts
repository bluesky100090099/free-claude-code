/**
 * Stand-in for `next/headers` in Vitest. Route handlers under test receive their Request
 * explicitly; server actions read these headers, which a test can set via `testHeaders`.
 */
export const testHeaders = new Headers();
export async function headers(): Promise<Headers> {
  return testHeaders;
}
export async function cookies() {
  const jar = new Map<string, string>();
  return {
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
    has: (name: string) => jar.has(name),
  };
}
