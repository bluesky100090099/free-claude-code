/**
 * Stand-in for `next/headers` in Vitest. Route handlers under test receive their Request
 * explicitly, so these are only reached by code paths that the tests don't exercise.
 */
export async function headers(): Promise<Headers> {
  return new Headers();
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
