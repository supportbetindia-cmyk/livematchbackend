import type { BallEvent, LineupPlayer, LiveNow, Match, MatchDetail, MatchInfo, Scorecard, Series } from "../types.ts";
import { ballLabel, ballRuns, partnershipsFromBalls, wicketsAndPartnerships } from "./cricket.ts";
import type { SmBatting, SmFixture, SmLineupPlayer, SmPlayer } from "./types.ts";

// Turns raw Sportmonks fixtures into our Match / scorecard / commentary shapes.

// Sportmonks statuses (docs): NS, 1st–4th Innings, Innings Break, Lunch, Tea Break, Dinner, Stump Day N, Int., Delayed, Postp., Finished, Aban., Cancl.
const NOT_STARTED = ["NS", "Postp.", "Delayed"];
const ENDED = ["Finished", "Aban.", "Cancl."];

export const playerId = (p?: SmPlayer) => (p?.id ? String(p.id) : undefined);
const format = (type: string) => (/test|4day/i.test(type) ? "test" : /odi|list a/i.test(type) ? "odi" : "t20");
const seriesTitle = (f: SmFixture) => [f.league?.name, f.season?.name].filter(Boolean).join(" ");
const maxOvers = (f: SmFixture) =>
  Number(f.rpc_overs) || (/t10/i.test(f.type) ? 10 : /t20/i.test(f.type) ? 20 : /odi|list a/i.test(f.type) ? 50 : undefined);

// Each innings, labelled "Team Inning N" (N counts that team's innings, so a Test reads "Australia Inning 2").
function innings(f: SmFixture) {
  const name = (id: number) => (id === f.localteam.id ? f.localteam.name : f.visitorteam.name);
  const count = new Map<number, number>();
  return [...(f.runs ?? [])]
    .sort((a, b) => a.inning - b.inning)
    .map((r) => {
      const n = (count.get(r.team_id) ?? 0) + 1;
      count.set(r.team_id, n);
      return { teamId: r.team_id, label: `${name(r.team_id)} Inning ${n}`, run: r };
    });
}

// Scoreboard "S2" is the match's 2nd innings. Matching by number (not list position) stays right when an innings has no rows yet.
const inningsFor = (inns: ReturnType<typeof innings>, board: string) => inns.find((i) => `S${i.run.inning}` === board);

const sortedBoards = (rows: { scoreboard: string }[]) =>
  [...new Set(rows.map((r) => r.scoreboard))].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)) || a.localeCompare(b));

function toNow(f: SmFixture): LiveNow | undefined {
  const board = sortedBoards(f.batting ?? []).at(-1);
  const batters = (f.batting ?? [])
    .filter((b) => b.scoreboard === board && b.active)
    .sort((a, b) => a.sort - b.sort)
    .map((b) => ({ id: playerId(b.batsman), name: b.batsman?.fullname ?? "", r: b.score, b: b.ball, fours: b.four_x, sixes: b.six_x }));
  const bw = (f.bowling ?? []).find((b) => b.scoreboard === board && b.active);
  const bowler = bw && { id: playerId(bw.bowler), name: bw.bowler?.fullname ?? "", o: bw.overs, m: bw.medians, r: bw.runs, w: bw.wickets };
  return batters.length || bowler ? { batters, ...(bowler && { bowler }) } : undefined;
}

export function toMatch(f: SmFixture): Match {
  const started = !NOT_STARTED.includes(f.status);
  const ended = ENDED.includes(f.status);
  const now = started && !ended ? toNow(f) : undefined;
  return {
    id: String(f.id),
    name: `${f.localteam.name} vs ${f.visitorteam.name}${f.round ? `, ${f.round}` : ""}`,
    matchType: format(f.type),
    status: f.note || f.status,
    venue: [f.venue?.name, f.venue?.city].filter(Boolean).join(", "),
    date: f.starting_at.slice(0, 10),
    dateTimeGMT: f.starting_at.slice(0, 19),
    teams: [f.localteam.name, f.visitorteam.name],
    teamInfo: [f.localteam, f.visitorteam].map((t) => ({ id: String(t.id), name: t.name, shortname: t.code, img: t.image_path })),
    score: innings(f).map(({ label, run }) => ({ r: run.score, w: run.wickets, o: run.overs, inning: label })),
    series_id: String(f.season_id),
    seriesName: seriesTitle(f) || undefined,
    matchStarted: started,
    matchEnded: ended,
    winnerId: f.winner_team_id ? String(f.winner_team_id) : undefined,
    maxOvers: maxOvers(f),
    target: Number(f.rpc_target) || undefined,
    ...(now && { now }),
  };
}

export function dismissal(b: SmBatting) {
  const how = b.result?.name?.toLowerCase() ?? "";
  const bowler = b.bowler?.fullname ?? "?";
  const fielder = b.catchstump?.fullname;
  if (!how) return b.active ? "batting" : "not out";
  if (how.includes("catch")) return fielder && fielder === bowler ? `c & b ${bowler}` : `c ${fielder ?? "?"} b ${bowler}`;
  if (how.includes("bowled")) return `b ${bowler}`;
  if (how.includes("lbw")) return `lbw b ${bowler}`;
  if (how.includes("stump")) return `st ${fielder ?? "?"} b ${bowler}`;
  if (how.includes("run out")) return `run out (${b.runoutby?.fullname ?? fielder ?? ""})`;
  return b.result?.name ?? "";
}

function lastOver(f: SmFixture): MatchInfo["lastOver"] {
  const balls = [...(f.balls ?? [])].sort((a, b) => a.id - b.id);
  const last = balls.at(-1);
  if (!last) return undefined;
  const over = Math.floor(last.ball);
  return { over: over + 1, balls: balls.filter((b) => b.scoreboard === last.scoreboard && Math.floor(b.ball) === over).map((b) => ballLabel(b.score)) };
}

export function toCommentary(f: SmFixture): BallEvent[] {
  const name = new Map<number, string>();
  for (const b of f.batting ?? []) if (b.batsman?.id) name.set(b.batsman.id, b.batsman.fullname);
  for (const b of f.bowling ?? []) if (b.bowler?.id) name.set(b.bowler.id, b.bowler.fullname);
  const inns = innings(f);
  return [...(f.balls ?? [])]
    .sort((a, b) => a.id - b.id)
    .map((b) => ({
      inning: inningsFor(inns, b.scoreboard)?.label ?? b.scoreboard,
      over: Math.floor(b.ball) + 1,
      label: ballLabel(b.score),
      runs: ballRuns(b.score),
      wicket: b.score.is_wicket,
      batsman: b.batsman_id ? name.get(b.batsman_id) : undefined,
      bowler: b.bowler_id ? name.get(b.bowler_id) : undefined,
    }));
}

export function toScorecard(f: SmFixture): Scorecard {
  const inns = innings(f);
  return sortedBoards(f.batting ?? []).map((board) => {
    const inning = inningsFor(inns, board);
    const batRows = (f.batting ?? []).filter((b) => b.scoreboard === board).sort((a, b) => a.sort - b.sort);
    const { fow, partnerships } = wicketsAndPartnerships(batRows, inning && { score: inning.run.score, overs: inning.run.overs });
    const ballRows = (f.balls ?? []).filter((b) => b.scoreboard === board).sort((a, b) => a.id - b.id);
    return {
      inning: inning?.label ?? board,
      fow,
      partnerships: partnershipsFromBalls(ballRows, batRows) ?? partnerships,
      batting: batRows.map((b) => ({
        batsman: { name: b.batsman?.fullname ?? "", id: playerId(b.batsman) },
        "dismissal-text": dismissal(b),
        r: b.score, b: b.ball, "4s": b.four_x, "6s": b.six_x, sr: b.rate,
      })),
      bowling: (f.bowling ?? [])
        .filter((b) => b.scoreboard === board)
        .sort((a, b) => a.sort - b.sort)
        .map((b) => ({ bowler: { name: b.bowler?.fullname ?? "", id: playerId(b.bowler) }, o: b.overs, m: b.medians, r: b.runs, w: b.wickets, eco: b.rate })),
    };
  });
}

export function toInfo(f: SmFixture): MatchInfo {
  const teamName = (id?: number | null) => (id === f.localteam.id ? f.localteam.name : id === f.visitorteam.id ? f.visitorteam.name : undefined);
  const tossTeam = teamName(f.toss_won_team_id);
  const mom = f.manofmatch;
  const player = (p: SmLineupPlayer): LineupPlayer =>
    ({ id: String(p.id), name: p.fullname, img: p.image_path, role: p.position?.name, captain: !!p.lineup?.captain, keeper: !!p.lineup?.wicketkeeper });
  return {
    toss: tossTeam && f.elected ? { team: tossTeam, elected: f.elected } : undefined,
    playerOfMatch: mom && { id: String(mom.id), name: mom.fullname, img: mom.image_path },
    lineups: [f.localteam, f.visitorteam]
      .map((t) => {
        const squad = (f.lineup ?? []).filter((p) => p.lineup?.team_id === t.id);
        return { team: t.name, players: squad.filter((p) => !p.lineup?.substitution).map(player), bench: squad.filter((p) => p.lineup?.substitution).map(player) };
      })
      .filter((l) => l.players.length > 0),
    lastOver: lastOver(f),
  };
}

export const toMatchDetail = (f: SmFixture): MatchDetail => ({ match: toMatch(f), scorecard: toScorecard(f), info: toInfo(f), commentary: toCommentary(f) });

export function seriesFromMatches(id: string, ms: Match[]): Series {
  const dates = ms.map((m) => m.date).sort();
  const n = (fmt: string) => ms.filter((m) => m.matchType === fmt).length;
  return { id, name: ms[0]?.seriesName ?? `Series ${id}`, startDate: dates[0] ?? "", endDate: dates.at(-1) ?? "", test: n("test"), odi: n("odi"), t20: n("t20"), matches: ms.length };
}

export const shortName = (m: Match, name: string) => m.teamInfo?.find((t) => t.name === name)?.shortname || name;
export const matchTitle = (m: Match) => {
  const detail = m.name.split(", ").slice(1).join(", ");
  return m.teams.map((n) => shortName(m, n)).join(" vs ") + (detail ? `, ${detail}` : "");
};
