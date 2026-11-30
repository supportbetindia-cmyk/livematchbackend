// Cached cricket data — the API's version of the website's src/lib/cricket.ts (same cache timings).
import { HttpError } from "../errors.ts";
import { cached, LIFE } from "./cache.ts";
import * as p from "./provider.ts";
import type { Match } from "./provider.ts";

const notFound = () => new HttpError(404, "not_found", "Not found.");

function validId(id: string) {
  if (!/^\d{1,10}$/.test(id)) throw notFound();
  return String(Number(id));
}

// An unknown id is cached as null, so a made-up id costs one provider request ever. Other errors still throw.
const orNull = <T>(promise: Promise<T>) => promise.catch((e) => (e instanceof p.NotFound ? null : Promise.reject(e)));

// Caps provider lookups of ids we don't list ourselves (cache misses only), so trying ids can't drain the Sportmonks allowance.
// ponytail: per process, resets on restart.
const UNLISTED_PER_HOUR = 100;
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

export const getCurrentMatches = () => cached("live", () => p.fetchLive(), LIFE.live);
export const getMatches = () => cached("matches", () => p.fetchMatches(), LIFE.tenMinutes);
export const getTeams = () => cached("teams", () => p.fetchTeams(), LIFE.days);
export const getRankings = () => cached("rankings", () => p.fetchRankings(), LIFE.days);
export const getLeagues = () => cached("leagues", () => p.fetchLeagues(), LIFE.days);

// A season (= series) we list ourselves: in the current match window or a featured league.
async function isListedSeason(id: string) {
  const [matches, leagues] = await Promise.all([getMatches().catch(() => []), getLeagues().catch(() => [])]);
  return matches.some((m) => m.series_id === id) || leagues.some((l) => l.seasonId === id);
}
const isListedTeam = async (id: string) => (await getTeams().catch(() => [])).some((t) => t.id === id);

// A whole season's scorecards: up to 10 provider requests, so unlisted seasons count against the hourly cap.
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

// Team Form on the match page. A team missing from the teams list is allowed (it comes from match data) but counted.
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

// Sorted ids: IND-WI and WI-IND share one cache entry.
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

// Built from the cached match list: no extra provider request.
export async function getSeriesList() {
  const bySeries = Map.groupBy(await getMatches(), (m) => m.series_id);
  return [...bySeries].map(([id, ms]) => p.seriesFromMatches(id, ms)).sort((a, b) => a.startDate.localeCompare(b.startDate));
}

export async function getMatchDetail(id: string) {
  const key = validId(id);
  const detail = await cached(
    `match:${key}`,
    async () => {
      const listed = (await Promise.all([getMatches(), getCurrentMatches()].map((l) => l.catch(() => [])))).flat();
      if (!listed.some((m) => m.id === key)) checkUnlisted();
      return orNull(p.fetchMatchDetail(key));
    },
    (d) => (!d || d.match.matchEnded ? LIFE.days : d.match.matchStarted ? LIFE.liveMatch : LIFE.tenMinutes),
  );
  if (!detail) throw notFound();
  return detail;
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
