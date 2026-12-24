import type { RequestSource } from "./limits.ts";
import { NotFound, SportmonksError, smAll, smList, smOne } from "./sportmonks/client.ts";
import { seriesFromMatches, toMatch, toMatchDetail } from "./sportmonks/mappers.ts";
import { toPlayerProfile } from "./sportmonks/player.ts";
import { seasonStats } from "./sportmonks/stats.ts";
import { hasTeams, type SmFixture, type SmLeague, type SmPlayerProfile, type SmRanking, type SmStanding, type SmTeam } from "./sportmonks/types.ts";
import type { League, MatchDetail, PlayerProfile, PlayerStat, PointsRow, Ranking, Team } from "./types.ts";


export * from "./types.ts";
export { MAX_PAGES, NotFound, SportmonksError } from "./sportmonks/client.ts";
export { matchTitle, seriesFromMatches, shortName, toCommentary } from "./sportmonks/mappers.ts";
export { ballLabel, derived, partnershipsFromBalls, wicketsAndPartnerships } from "./sportmonks/cricket.ts";

const BASIC = "localteam,visitorteam,runs,venue,league,season";
const LIVE = `${BASIC},batting.batsman,bowling.bowler`;
const SCORECARD = `${BASIC},batting.batsman,batting.result,batting.catchstump,batting.bowler,batting.runoutby,bowling.bowler,lineup,manofmatch,balls`;
const SEASON_STATS = "localteam,visitorteam,season,batting.batsman,batting.result,bowling.bowler";

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);


function showable(fixtures: unknown[], path: string): SmFixture[] {
  const ok = fixtures.filter(hasTeams);
  if (ok.length < fixtures.length) console.warn(`Sportmonks ${path}: skipped ${fixtures.length - ok.length} fixture(s) without teams`);
  return ok;
}

export const fetchLive = async (source: RequestSource = "web") => showable(await smList("livescores", { include: LIVE }, source), "livescores").map(toMatch);

export async function fetchMatches() {
  const fixtures = await smAll<SmFixture>("fixtures", { "filter[starts_between]": `${day(-4)},${day(21)}`, include: BASIC, sort: "starting_at" });
  return showable(fixtures, "fixtures").map(toMatch);
}

export async function fetchMatchDetail(id: string, source: RequestSource = "web"): Promise<MatchDetail> {
  const f = await smOne<unknown>(`fixtures/${id}`, { include: SCORECARD }, source);
  if (!hasTeams(f)) throw new SportmonksError("bad_response", `Sportmonks fixtures/${id}: fixture has no teams`);
  return toMatchDetail(f);
}

export async function fetchSeries(id: string) {
  const matchList = showable(await smAll<SmFixture>("fixtures", { "filter[season_id]": id, include: BASIC }), "fixtures").map(toMatch);
  return { info: seriesFromMatches(id, matchList), matchList };
}

export async function fetchPointsTable(id: string): Promise<PointsRow[]> {
  // A season without standings is "no table"; any other failure (rate limit, network) must surface, not be cached as empty.
  const rows = await smList<SmStanding>(`standings/season/${id}`, { include: "team" }).catch((e) => (e instanceof NotFound ? [] : Promise.reject(e)));
  return rows
    .flatMap((r) => (r.team ? [{ ...r, team: r.team }] : [])) // Sportmonks sometimes sends a row without its team
    .sort((a, b) => a.position - b.position)
    .map((r) => ({ teamname: r.team.name, shortname: r.team.code, img: r.team.image_path, matches: r.played, wins: r.won, loss: r.lost, nr: r.no_result ?? 0, points: r.points, nrr: r.netto_run_rate }));
}

export async function fetchTeams(): Promise<Team[]> {
  return (await smList<SmTeam>("teams")).map((t) => ({ id: String(t.id), name: t.name, genericFlag: t.image_path, national: !!t.national_team }));
}

// A team's latest fixtures: home and away come from two filtered requests, merged newest first.
async function teamFixtures(id: string, perPage: number, params: Record<string, string> = {}) {
  const side = (key: string) => smList<SmFixture>("fixtures", { [`filter[${key}]`]: id, include: BASIC, sort: "-starting_at", per_page: String(perPage), ...params });
  const [home, away] = await Promise.all([side("localteam_id"), side("visitorteam_id")]);
  return showable([...home, ...away], "fixtures")
    .sort((a, b) => b.starting_at.localeCompare(a.starting_at))
    .slice(0, perPage)
    .map(toMatch);
}

export const fetchTeamResults = (id: string) => teamFixtures(id, 10, { "filter[starts_between]": `${day(-365)},${day(1)}` });

export async function fetchTeamMatches(id: string) {
  const latest = await teamFixtures(id, 12);
  return [...latest.filter((m) => !m.matchStarted).reverse(), ...latest.filter((m) => m.matchStarted)];
}

export async function fetchHeadToHead(a: string, b: string) {
  const side = (home: string, away: string) =>
    smList<SmFixture>("fixtures", { "filter[localteam_id]": home, "filter[visitorteam_id]": away, include: BASIC, sort: "-starting_at", per_page: "15" });
  const [ab, ba] = await Promise.all([side(a, b), side(b, a)]);
  return showable([...ab, ...ba], "fixtures").sort((x, y) => y.starting_at.localeCompare(x.starting_at)).map(toMatch);
}

export async function fetchRankings(): Promise<Ranking[]> {
  return (await smList<SmRanking>("team-rankings")).map((r) => ({
    format: r.type,
    gender: r.gender,
    teams: (r.team ?? []).map((t) => ({ position: t.ranking.position, name: t.name, img: t.image_path, matches: t.ranking.matches, points: t.ranking.points, rating: t.ranking.rating })),
  }));
}

export async function fetchPlayer(id: string): Promise<PlayerProfile> {
  return toPlayerProfile(await smOne<SmPlayerProfile>(`players/${id}`, { include: "career.season,teams,country" }));
}

export async function fetchLeagues(): Promise<League[]> {
  return (await smList<SmLeague>("leagues")).map((l) => ({ id: String(l.id), name: l.name, code: l.code, seasonId: String(l.season_id), img: l.image_path }));
}

export async function fetchSeasonStats(seasonId: string): Promise<{ season: string; players: PlayerStat[] }> {
  const fixtures = await smAll<SmFixture>("fixtures", { "filter[season_id]": seasonId, include: SEASON_STATS });
  return seasonStats(showable(fixtures, "fixtures"));
}
