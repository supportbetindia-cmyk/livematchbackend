import type { Match } from "./provider.ts";

export type LivePatch = Pick<Match, "score" | "status" | "matchStarted" | "matchEnded" | "now"> & { updatedAt: number };
export type Send = (event: "snapshot" | "patch", data: Record<string, LivePatch | null>) => void;

type Options = {
  fetchLive: () => Promise<Match[]>;
  liveSeconds?: number;
  idleSeconds?: number;
  log?: (msg: string) => void;
  onMatches?: (matches: Match[]) => Promise<void> | void;
};

export function createLiveHub({ fetchLive, liveSeconds = 5, idleSeconds = 120, log = () => {}, onMatches }: Options) {
  let state: Record<string, LivePatch> = {};
  let last = new Map<string, string>();
  const clients = new Set<Send>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;

  async function tick(): Promise<Match[] | null> {
    let matches: Match[];
    try {
      matches = await fetchLive();
    } catch (e) {
      log(`live tick failed: ${(e as Error).message}`);
      return null;
    }
    const next = new Map(
      matches
        .filter((m) => m.matchStarted)
        .map((m) => [m.id, JSON.stringify({ score: m.score ?? [], status: m.status, matchStarted: m.matchStarted, matchEnded: m.matchEnded, now: m.now })]),
    );
    const patch: Record<string, LivePatch | null> = {};
    for (const [id, json] of next) if (last.get(id) !== json) patch[id] = { ...JSON.parse(json), updatedAt: Date.now() };
    for (const id of last.keys()) if (!next.has(id)) patch[id] = null;
    last = next;

    if (Object.keys(patch).length) {
      const merged = { ...state };
      for (const [id, value] of Object.entries(patch)) {
        if (value) merged[id] = value;
        else delete merged[id];
      }
      state = merged;
      for (const send of clients) send("patch", patch);
    }
    if (onMatches) await Promise.resolve(onMatches(matches)).catch((e) => log(`live: onMatches failed: ${(e as Error).message}`));
    return matches;
  }

  async function loop() {
    const matches = await tick();
    if (!running) return;
    const live = matches?.some((m) => m.matchStarted && !m.matchEnded);
    timer = setTimeout(loop, (live ? liveSeconds : idleSeconds) * 1000);
  }

  return {
    tick,
    start() {
      if (running) return;
      running = true;
      log(`live: polling every ${liveSeconds}s while a match is live, every ${idleSeconds}s otherwise`);
      void loop();
    },
    stop() {
      running = false;
      clearTimeout(timer);
    },
    subscribe(send: Send) {
      send("snapshot", state);
      clients.add(send);
      return () => void clients.delete(send);
    },
    clientCount: () => clients.size,
  };
}

export type LiveHub = ReturnType<typeof createLiveHub>;
