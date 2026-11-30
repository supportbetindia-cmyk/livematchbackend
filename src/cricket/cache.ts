
export type Life = { revalidate: number; expire: number }; // seconds


export const LIFE = {
  live: { revalidate: 120, expire: 300 },
  // One match in play (scorecard + ball by ball): fresh enough for the app's ball-by-ball headline.
  // About 180 Sportmonks calls an hour per live match that someone is watching.
  liveMatch: { revalidate: 20, expire: 60 },
  tenMinutes: { revalidate: 600, expire: 3600 },
  halfHour: { revalidate: 1800, expire: 7200 },
  hours: { revalidate: 3600, expire: 86400 },
  days: { revalidate: 86400, expire: 604800 },
} satisfies Record<string, Life>;

const MAX_ENTRIES = 5000; 

export function createCache(now = Date.now) {
  const entries = new Map<string, { value: unknown; refreshAt: number; expiresAt: number }>();
  const inflight = new Map<string, Promise<unknown>>();


  function refresh<T>(key: string, fetch: () => Promise<T>, life: Life | ((value: T) => Life)): Promise<T> {
    let pending = inflight.get(key) as Promise<T> | undefined;
    if (!pending) {
      pending = Promise.resolve()
        .then(fetch) // a fetch that throws synchronously still becomes a rejection
        .then((value) => {
          const { revalidate, expire } = typeof life === "function" ? life(value) : life;
          const t = now();
          entries.delete(key); // re-insert: Map order then runs oldest-refreshed first, for eviction
          entries.set(key, { value, refreshAt: t + revalidate * 1000, expiresAt: t + expire * 1000 });
          if (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value!);
          return value;
        })
        .finally(() => inflight.delete(key));
      inflight.set(key, pending);
    }
    return pending;
  }

  
  return async function cached<T>(key: string, fetch: () => Promise<T>, life: Life | ((value: T) => Life)): Promise<T> {
    const hit = entries.get(key);
    if (hit && now() < hit.expiresAt) {
      // Stale: serve now; a failed background refresh is dropped and retried on a later request.
      if (now() >= hit.refreshAt) refresh(key, fetch, life).catch(() => {});
      return hit.value as T;
    }
    return refresh(key, fetch, life);
  };
}

export const cached = createCache();
