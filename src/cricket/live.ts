// Live scores: polls Sportmonks every LIVE seconds while a match is live (IDLE seconds otherwise), keeps the
// current state of every live match in memory, and pushes changes to every connected client over Server-Sent
// Events (GET /v1/live/stream). Replaces the websites' live-worker + Firebase /live channel.
// ponytail: one API process holds the state and the connections; put a CDN in front of the stream if one
// process ever can't hold everyone watching (Node is fine with thousands of idle SSE connections).
import type { Match } from "./provider.ts";

// The same shape the websites' Firebase /live children had, so their components don't change.
export type LivePatch = Pick<Match, "score" | "status" | "matchStarted" | "matchEnded" | "now"> & { updatedAt: number };
export type Send = (event: "snapshot" | "patch", data: Record<string, LivePatch | null>) => void;

type Options = {
  fetchLive: () => Promise<Match[]>;
  liveSeconds?: number;
  idleSeconds?: number;
  log?: (msg: string) => void;
  onMatches?: (matches: Match[]) => Promise<void> | void; // every successful poll (push alerts listen here)
};

export function createLiveHub({ fetchLive, liveSeconds = 5, idleSeconds = 120, log = () => {}, onMatches }: Options) {
  let state: Record<string, LivePatch> = {};
  let last = new Map<string, string>(); // match id -> JSON of its live fields, to detect changes
  const clients = new Set<Send>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;

  // One poll. Returns the provider's live list (or null on failure) so the loop can pick its next delay.
  async function tick(): Promise<Match[] | null> {
    let matches: Match[];
    try {
      matches = await fetchLive();
    } catch (e) {
      log(`live tick failed: ${(e as Error).message}`);
      return null; // keep the last known state; clients keep showing it
    }
    const next = new Map(
      matches
        .filter((m) => m.matchStarted)
        .map((m) => [m.id, JSON.stringify({ score: m.score ?? [], status: m.status, matchStarted: m.matchStarted, matchEnded: m.matchEnded, now: m.now })]),
    );
    const patch: Record<string, LivePatch | null> = {};
    for (const [id, json] of next) if (last.get(id) !== json) patch[id] = { ...JSON.parse(json), updatedAt: Date.now() };
    for (const id of last.keys()) if (!next.has(id)) patch[id] = null; // dropped off the live list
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
    // A new client gets the whole current state first, then only changes. Returns the unsubscribe function.
    subscribe(send: Send) {
      send("snapshot", state);
      clients.add(send);
      return () => void clients.delete(send);
    },
    clientCount: () => clients.size,
  };
}

export type LiveHub = ReturnType<typeof createLiveHub>;
