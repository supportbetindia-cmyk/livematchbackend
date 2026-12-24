import type { Saved, Store } from "./store.ts";

export type Life = { revalidate: number; expire: number };

export const LIFE = {
  live: { revalidate: 120, expire: 300 },
  liveMatch: { revalidate: 10, expire: 60 },
  tenMinutes: { revalidate: 600, expire: 3600 },
  halfHour: { revalidate: 1800, expire: 7200 },
  hours: { revalidate: 3600, expire: 86400 },
  days: { revalidate: 86400, expire: 604800 },
  // Matches that ended days ago don't change; crawlers re-reading them shouldn't cost provider requests.
  final: { revalidate: 30 * 86400, expire: 365 * 86400 },
} satisfies Record<string, Life>;

const MAX_ENTRIES = 5000;
const MIN_REFETCH_MS = 3000; // an outdated value is refetched at most every 3 s, so a lagging provider can't trigger a fetch per request
const RETRY_MS = 60_000; // after a failed fetch, the last good value is served and the provider asked again a minute later

type Entry = { value: unknown; at: number; refreshAt: number; expiresAt: number };

// Two shelves: memory (fast, lost on restart) and, when a store is given, Postgres (the last good value of every entry).
// A memory miss reads the store; a successful fetch writes both; a failed fetch serves the last good value if there is one.
export function createCache(now = Date.now, store: () => Store | null = () => null) {
  const entries = new Map<string, Entry>();
  const inflight = new Map<string, Promise<unknown>>();
  const reading = new Map<string, Promise<Saved | null>>();

  function put(key: string, entry: Entry) {
    entries.delete(key);
    entries.set(key, entry);
    if (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value!);
  }
  function remember(key: string, value: unknown, at: number, { revalidate, expire }: Life) {
    put(key, { value, at, refreshAt: at + revalidate * 1000, expiresAt: at + expire * 1000 });
  }

  function saved(key: string): Promise<Saved | null> {
    const s = store();
    if (!s) return Promise.resolve(null);
    let pending = reading.get(key);
    if (!pending) {
      pending = s
        .get(key)
        .catch((e) => {
          console.error(`cricket cache: reading ${key} from the database failed`, e);
          return null; // the database is a backup; without it the cache works as before
        })
        .finally(() => reading.delete(key));
      reading.set(key, pending);
    }
    return pending;
  }

  function refresh<T>(key: string, fetch: () => Promise<T>, life: Life | ((value: T) => Life), fallback?: Entry): Promise<T> {
    let pending = inflight.get(key) as Promise<T> | undefined;
    if (!pending) {
      pending = (async () => {
        try {
          const value = await fetch();
          const t = now();
          remember(key, value, t, typeof life === "function" ? life(value) : life);
          store()?.set(key, value, t).catch((e) => console.error(`cricket cache: saving ${key} to the database failed`, e));
          return value;
        } catch (e) {
          if (!fallback) throw e;
          const t = now();
          put(key, { ...fallback, refreshAt: t + RETRY_MS, expiresAt: t + RETRY_MS });
          console.warn(`cricket cache: ${key} served from its last good copy (${(e as Error).message})`);
          return fallback.value as T;
        }
      })().finally(() => inflight.delete(key));
      inflight.set(key, pending);
    }
    return pending;
  }

  return async function cached<T>(key: string, fetch: () => Promise<T>, life: Life | ((value: T) => Life), outdated?: (value: T) => boolean): Promise<T> {
    let hit = entries.get(key);
    if (!hit) {
      const s = await saved(key);
      if (s) remember(key, s.value, s.at, typeof life === "function" ? life(s.value as T) : life);
      hit = entries.get(key);
    }
    if (hit && now() < hit.expiresAt && !(outdated?.(hit.value as T) && now() - hit.at >= MIN_REFETCH_MS)) {
      if (now() >= hit.refreshAt) refresh(key, fetch, life, hit).catch(() => {});
      return hit.value as T;
    }
    return refresh(key, fetch, life, hit);
  };
}

let store: Store | null = null;
// Called once at startup with the Postgres store; until then (and in tests) the cache is memory-only.
export const useStore = (s: Store) => void (store = s);
export const cached = createCache(Date.now, () => store);
