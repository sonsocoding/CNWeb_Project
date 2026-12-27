/** In-memory stand-in for the string commands of the Redis client, with the TTL of each key. */
export function createFakeRedis() {
  const values = new Map<string, string>();
  const ttls = new Map<string, number>();
  const client = {
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string, opts?: { EX?: number; NX?: boolean }) => {
      if (opts?.NX && values.has(key)) return null;
      values.set(key, value);
      if (opts?.EX) ttls.set(key, opts.EX);
      return 'OK';
    },
    del: async (keys: string | string[]) => {
      for (const key of [keys].flat()) {
        values.delete(key);
        ttls.delete(key);
      }
    },
    incr: async (key: string) => {
      const next = Number(values.get(key) ?? 0) + 1;
      values.set(key, String(next));
      return next;
    },
    expire: async (key: string, seconds: number) => void ttls.set(key, seconds),
    ttl: async (key: string) => ttls.get(key) ?? -2,
  };
  return { client, values, ttls, clear: () => { values.clear(); ttls.clear(); } };
}
