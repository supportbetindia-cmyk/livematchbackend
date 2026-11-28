// Keeps the API inside Sportmonks' real limits, using what Sportmonks reports on every response
// (replaces the daily counter the websites shared through Firebase):
// - x-ratelimit-remaining: requests left in the current window for this server's address. When it drops below
//   RESERVE, page-driven ("web") calls are refused so live scores ("worker") keep updating.
// - 429: Sportmonks is refusing us. Every call pauses for its Retry-After (60s if absent) instead of hammering it
//   and extending the lockout. Pages keep showing their last cached data meanwhile.
// - A ceiling per endpoint per clock hour, just under Sportmonks' 2,000, in case a bug ever loops.
// ponytail: in-process state — right for the one API container that calls Sportmonks.

export type RequestSource = "web" | "worker";

type Options = { now?: () => number; reserve?: number; hourlyCeiling?: number; staleAfterMs?: number };

export function createLimits({ now = Date.now, reserve = 20, hourlyCeiling = 1800, staleAfterMs = 60_000 }: Options = {}) {
  let pausedUntil = 0;
  let remaining: { value: number; at: number } | null = null;
  const perHour = new Map<string, { hour: number; count: number }>();

  // Throws (without calling Sportmonks) when the call must not be made now.
  function before(endpoint: string, source: RequestSource) {
    const t = now();
    if (t < pausedUntil) throw new Error(`Sportmonks asked us to wait; calls paused for ${Math.ceil((pausedUntil - t) / 1000)}s`);
    // A remaining count older than staleAfterMs may be from a window that has since reset: ignore it.
    if (source === "web" && remaining && t - remaining.at < staleAfterMs && remaining.value < reserve) {
      throw new Error(`Sportmonks allowance low (${remaining.value} left); kept for live scores`);
    }
    const hour = Math.floor(t / 3_600_000);
    const counter = perHour.get(endpoint);
    if (!counter || counter.hour !== hour) perHour.set(endpoint, { hour, count: 1 });
    else if (counter.count >= hourlyCeiling) throw new Error(`Sportmonks ${endpoint}: hourly ceiling of ${hourlyCeiling} reached`);
    else counter.count++;
  }

  // Reads Sportmonks' answer: how much allowance is left, and whether it told us to back off.
  function after(res: { status: number; headers: Headers }) {
    const t = now();
    const left = res.headers.get("x-ratelimit-remaining");
    if (left !== null && Number.isFinite(Number(left))) remaining = { value: Number(left), at: t };
    if (res.status === 429) {
      const wait = Number(res.headers.get("retry-after"));
      pausedUntil = t + (Number.isFinite(wait) && wait > 0 ? wait : 60) * 1000;
    }
  }

  return { before, after };
}

export const limits = createLimits();
