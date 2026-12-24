import type { PlayerStat } from "../types.ts";
import { oversToBalls } from "./cricket.ts";
import { playerId } from "./mappers.ts";
import type { SmFixture, SmPlayer } from "./types.ts";

// Season batting and bowling totals per player, from a season's fixtures (with batting.batsman, batting.result, bowling.bowler).

type Tally = PlayerStat & { fixtures: Set<number> };

const empty = (): Omit<PlayerStat, "id" | "name" | "img" | "team" | "teamImg"> => ({
  matches: 0, innings: 0, notOuts: 0, runs: 0, balls: 0, highest: 0, highestNotOut: false, hundreds: 0, fifties: 0, fours: 0, sixes: 0,
  bowlInnings: 0, ballsBowled: 0, conceded: 0, wickets: 0, bestW: 0, bestR: 0,
});

export function seasonStats(fixtures: SmFixture[]): { season: string; players: PlayerStat[] } {
  const players = new Map<string, Tally>();

  // Keyed by Sportmonks player id, so two players with the same name stay separate. Players with neither id nor name are skipped.
  const tally = (p: SmPlayer | undefined, teamId: number, f: SmFixture): Tally | null => {
    const key = p?.id ? `id:${p.id}` : p?.fullname ? `name:${p.fullname}` : null;
    if (!key || !p) return null;
    let s = players.get(key);
    if (!s) {
      const t = teamId === f.localteam.id ? f.localteam : f.visitorteam;
      s = { ...empty(), id: playerId(p), name: p.fullname, img: p.image_path, team: t.code, teamImg: t.image_path, fixtures: new Set() };
      players.set(key, s);
    }
    s.fixtures.add(f.id);
    return s;
  };

  for (const f of fixtures) {
    for (const b of f.batting ?? []) {
      const s = tally(b.batsman, b.team_id, f);
      if (!s) continue;
      const out = b.result?.out ?? !!b.result?.is_wicket;
      s.innings++;
      if (!out) s.notOuts++;
      s.runs += b.score;
      s.balls += b.ball;
      s.fours += b.four_x;
      s.sixes += b.six_x;
      if (b.score >= 100) s.hundreds++;
      else if (b.score >= 50) s.fifties++;
      if (b.score > s.highest || (b.score === s.highest && !out)) [s.highest, s.highestNotOut] = [b.score, !out];
    }
    for (const b of f.bowling ?? []) {
      const s = tally(b.bowler, b.team_id, f);
      if (!s) continue;
      s.bowlInnings++;
      s.ballsBowled += oversToBalls(b.overs);
      s.conceded += b.runs;
      s.wickets += b.wickets;
      // Best figures: most wickets, then fewest runs. The first spell always sets them (else a wicketless bowler shows 0/0).
      if (s.bowlInnings === 1 || b.wickets > s.bestW || (b.wickets === s.bestW && b.runs < s.bestR)) [s.bestW, s.bestR] = [b.wickets, b.runs];
    }
  }

  const list = [...players.values()].map(({ fixtures: played, ...p }) => ({ ...p, matches: played.size }));
  return { season: fixtures[0]?.season?.name ?? "", players: list };
}
