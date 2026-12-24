export type RequestSource = "web" | "worker";

type Options = { now?: () => number; reserve?: number; hourlyCeiling?: number; staleAfterMs?: number };

export function createLimits({ now = Date.now, reserve = 20, hourlyCeiling = 6000, staleAfterMs = 60_000 }: Options = {}) {
  let pausedUntil = 0;
  let remaining: { value: number; at: number } | null = null;
  const perHour = new Map<string, { hour: number; count: number }>();
  const endpointPausedUntil = new Map<string, number>();

  function before(endpoint: string, source: RequestSource) {
    const t = now();
    if (t < pausedUntil) throw new Error(`Sportmonks asked us to wait; calls paused for ${Math.ceil((pausedUntil - t) / 1000)}s`);
    const until = endpointPausedUntil.get(endpoint) ?? 0;
    if (t < until) throw new Error(`Sportmonks ${endpoint}: rate limited; calls paused for ${Math.ceil((until - t) / 1000)}s`);
    if (source === "web" && remaining && t - remaining.at < staleAfterMs && remaining.value < reserve) {
      throw new Error(`Sportmonks allowance low (${remaining.value} left); kept for live scores`);
    }
    const hour = Math.floor(t / 3_600_000);
    // Live work (score polling, live match details) has its own hourly budget, so heavy page traffic
    // (crawlers opening thousands of old matches) can't use it up and freeze live scores.
    const key = `${endpoint}:${source}`;
    const counter = perHour.get(key);
    if (!counter || counter.hour !== hour) perHour.set(key, { hour, count: 1 });
    else if (counter.count >= hourlyCeiling) throw new Error(`Sportmonks ${endpoint}: hourly ceiling of ${hourlyCeiling} reached`);
    else counter.count++;
  }

  function after(res: { status: number; headers: Headers }) {
    const t = now();
    const left = res.headers.get("x-ratelimit-remaining");
    if (left !== null && Number.isFinite(Number(left))) remaining = { value: Number(left), at: t };
    if (res.status === 429) {
      const wait = Number(res.headers.get("retry-after"));
      pausedUntil = t + (Number.isFinite(wait) && wait > 0 ? wait : 60) * 1000;
    }
  }

  // Sportmonks' per-endpoint limit ("Too Many Attempts.", HTTP 400) has no retry-after. Stop calling that endpoint for a while:
  // retrying every page view keeps the limit from ever resetting. Other endpoints (live scores) carry on.
  function pause(endpoint: string, ms = 300_000) {
    endpointPausedUntil.set(endpoint, now() + ms);
  }

  return { before, after, pause };
}

export const limits = createLimits();
