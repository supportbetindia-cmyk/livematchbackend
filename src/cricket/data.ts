import { HttpError } from "../errors.ts";
import { cached, LIFE } from "./cache.ts";
import * as p from "./provider.ts";
import type { Match } from "./provider.ts";

const notFound = () => new HttpError(404, "not_found", "Not found.");

function validId(id: string) {
  if (!/^\d{1,10}$/.test(id)) throw notFound();
  return String(Number(id));
}

const orNull = <T>(promise: Promise<T>) => promise.catch((e) => (e instanceof p.NotFound ? null : Promise.reject(e)));

// Lookups of ids not in our lists (old matches, players, teams) cost a Sportmonks call each when not cached.
// Crawlers walking old pages used up the hourly fixtures allowance at 2000 (2026-12-21); keep most of it for live and recent matches.
const UNLISTED_PER_HOUR = 300;
let unlistedHour = -1;
let unlistedUsed = 0;
function checkUnlisted() {
  const hour = Math.floor(Date.now() / 3600000);
  if (hour !== unlistedHour) [unlistedHour, unlistedUsed] = [hour, 0];
  if (unlistedUsed >= UNLISTED_PER_HOUR) {
    throw new HttpError(429, "lookup_limit", "Too many lookups of unlisted ids this hour. Try again later.", 3600);
  }
  unlistedUsed++;
}

// The live hub already fetches live matches every 5 s; reuse that instead of a separate, slower cache.
let hub: { at: number; matches: Match[] } | null = null;
// Live matches someone opened in the last 2 minutes.
const watched = new Map<string, number>();
export function setLiveMatches(matches: Match[]) {
  const before = hub?.matches;
  hub = { at: Date.now(), matches };
  // A new ball in a watched match: fetch its details now, so the app's request (sent when it sees the ball) finds them ready or on the way.
  for (const [id, at] of watched) {
    if (Date.now() - at > 120_000) {
      watched.delete(id);
      continue;
    }
    const was = before?.find((m) => m.id === id);
    const now = matches.find((m) => m.id === id);
    if (was && now && JSON.stringify(was.score ?? []) !== JSON.stringify(now.score ?? [])) loadMatchDetail(id).catch(() => {});
  }
}
// True when the 5-second live feed already has a different score than this cached match.
const newerLiveScore = (id: string, match: Match) => {
  const live = hub?.matches.find((m) => m.id === id);
  return !!live && JSON.stringify(live.score ?? []) !== JSON.stringify(match.score ?? []);
};
export const getCurrentMatches = () =>
  hub && Date.now() - hub.at < 30_000 ? Promise.resolve(hub.matches) : cached("live", () => p.fetchLive(), LIFE.live);
export async function getMatches() {
  const [all, live] = await Promise.all([cached("matches", () => p.fetchMatches(), LIFE.tenMinutes), getCurrentMatches().catch(() => [])]);
  const now = new Map(live.map((m) => [m.id, m]));
  return all.map((m) => now.get(m.id) ?? m);
}
export const getTeams = () => cached("teams", () => p.fetchTeams(), LIFE.days);
export const getRankings = () => cached("rankings", () => p.fetchRankings(), LIFE.days);
export const getLeagues = () => cached("leagues", () => p.fetchLeagues(), LIFE.days);

async function isListedSeason(id: string) {
  const [matches, leagues] = await Promise.all([getMatches().catch(() => []), getLeagues().catch(() => [])]);
  return matches.some((m) => m.series_id === id) || leagues.some((l) => l.seasonId === id);
}
const isListedTeam = async (id: string) => (await getTeams().catch(() => [])).some((t) => t.id === id);

export async function getSeasonStats(seasonId: string) {
  const key = validId(seasonId);
  return cached(
    `stats:${key}`,
    async () => {
      if (!(await isListedSeason(key))) checkUnlisted();
      return p.fetchSeasonStats(key);
    },
    LIFE.hours,
  );
}

export async function getRecentMatches(teamId: string) {
  const key = validId(teamId);
  return cached(
    `results:${key}`,
    async () => {
      if (!(await isListedTeam(key))) checkUnlisted();
      return p.fetchTeamResults(key);
    },
    LIFE.hours,
  );
}

export async function getHeadToHead(a: string, b: string) {
  const [x, y] = [validId(a), validId(b)].sort();
  return cached(
    `h2h:${x}:${y}`,
    async () => {
      if (!(await isListedTeam(x)) || !(await isListedTeam(y))) checkUnlisted();
      return p.fetchHeadToHead(x, y);
    },
    LIFE.hours,
  );
}

export async function getSeriesList() {
  const bySeries = Map.groupBy(await getMatches(), (m) => m.series_id);
  return [...bySeries].map(([id, ms]) => p.seriesFromMatches(id, ms)).sort((a, b) => a.startDate.localeCompare(b.startDate));
}

export async function getMatchDetail(id: string) {
  const key = validId(id);
  watched.set(key, Date.now());
  const detail = await loadMatchDetail(key);
  if (!detail) throw notFound();
  return detail;
}

// Started 3+ days ago and finished: late corrections are done, so the scorecard is final.
const endedDaysAgo = (date: string) => Date.now() - Date.parse(date) > 3 * 86_400_000;

function loadMatchDetail(key: string) {
  return cached(
    `match:${key}`,
    async () => {
      const listed = (await Promise.all([getMatches(), getCurrentMatches()].map((l) => l.catch(() => [])))).flat();
      if (!listed.some((m) => m.id === key)) checkUnlisted();
      const live = hub?.matches.some((m) => m.id === key && m.matchStarted && !m.matchEnded);
      return orNull(p.fetchMatchDetail(key, live ? "worker" : "web")); // live matches use the live budget
    },
    (d) => (!d ? LIFE.days : d.match.matchEnded ? (endedDaysAgo(d.match.date) ? LIFE.final : LIFE.days) : d.match.matchStarted ? LIFE.liveMatch : LIFE.tenMinutes),
    (d) => !!d && newerLiveScore(key, d.match),
  );
}

export async function getSeries(id: string) {
  const key = validId(id);
  return cached(
    `series:${key}`,
    async () => {
      if (!(await isListedSeason(key))) checkUnlisted();
      return p.fetchSeries(key);
    },
    LIFE.halfHour,
  );
}

export async function getPointsTable(id: string) {
  const key = validId(id);
  return cached(
    `points:${key}`,
    async () => {
      if (!(await isListedSeason(key))) checkUnlisted();
      return p.fetchPointsTable(key);
    },
    LIFE.halfHour,
  );
}

export async function getTeamMatches(id: string) {
  const key = validId(id);
  if (!(await getTeams()).some((t) => t.id === key)) throw notFound();
  return cached(`team:${key}`, () => p.fetchTeamMatches(key), LIFE.halfHour);
}

export async function getPlayer(id: string) {
  const key = validId(id);
  const player = await cached(
    `player:${key}`,
    async () => {
      checkUnlisted();
      return orNull(p.fetchPlayer(key));
    },
    LIFE.days,
  );
  if (!player) throw notFound();
  return player;
}

export const upcoming = (ms: Match[]) => ms.filter((m) => !m.matchStarted).sort((a, b) => a.dateTimeGMT.localeCompare(b.dateTimeGMT));
