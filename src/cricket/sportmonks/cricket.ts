import type { Partnership, PlayerStat, Scorecard } from "../types.ts";
import type { SmBall, SmBallScore, SmBatting } from "./types.ts";

// Cricket arithmetic on Sportmonks data. Pure functions, unit-tested in test/cricket-math.test.ts.

// 12.3 overs = 12 * 6 + 3 = 75 balls.
export const oversToBalls = (overs: number) => Math.floor(overs) * 6 + Math.round((overs % 1) * 10);

// Wides have ball: false. No-balls have ball: true with noball set, but don't count towards the over.
export const isWide = (s: SmBallScore) => !s.ball && !s.noball;
export const countsInOver = (s: SmBallScore) => s.ball && !s.noball;
export const facedByBatter = (s: SmBallScore) => !isWide(s); // a no-ball counts as a ball faced, a wide doesn't
export const ballRuns = (s: SmBallScore) => s.runs + (s.bye || 0) + (s.leg_bye || 0); // runs already includes wide/no-ball runs

export function ballLabel(s: SmBallScore) {
  if (s.is_wicket) return "W";
  if (s.noball) return s.runs > 1 ? `nb+${s.runs - 1}` : "nb";
  if (!s.ball) return s.runs > 1 ? `${s.runs}wd` : "wd";
  if (s.leg_bye) return `${s.leg_bye}lb`;
  if (s.bye) return `${s.bye}b`;
  return String(s.runs);
}

const pair = (a: string, b: string): Partnership["batsmen"] => [{ name: a, runs: 0, balls: 0 }, { name: b, runs: 0, balls: 0 }];

// Fall of wickets, plus partnerships worked out from it when there is no ball-by-ball data.
export function wicketsAndPartnerships(rows: SmBatting[], total?: { score: number; overs: number }) {
  const order = [...rows].sort((a, b) => a.sort - b.sort);
  const name = (b: SmBatting) => b.batsman?.fullname ?? "";
  const out = order
    .filter((b) => (b.fow_balls ?? 0) > 0)
    .sort((a, b) => (a.fow_balls ?? 0) - (b.fow_balls ?? 0) || (a.fow_score ?? 0) - (b.fow_score ?? 0));
  const crease = order.slice(0, 2);
  let next = 2;
  let prev = { score: 0, balls: 0 };
  const fow: NonNullable<Scorecard[number]["fow"]> = [];
  const partnerships: Partnership[] = [];
  for (const b of out) {
    const at = { score: b.fow_score ?? 0, balls: oversToBalls(b.fow_balls ?? 0) };
    fow.push({ wicket: fow.length + 1, score: at.score, over: b.fow_balls ?? 0, name: name(b) });
    partnerships.push({ runs: at.score - prev.score, balls: at.balls - prev.balls, batsmen: pair(name(crease[0] ?? b), name(crease[1] ?? b)) });
    const i = crease.indexOf(b);
    crease.splice(i < 0 ? 0 : i, 1);
    if (order[next]) crease.push(order[next++]);
    prev = at;
  }
  if (total && crease.length === 2 && total.score > prev.score) {
    partnerships.push({ runs: total.score - prev.score, balls: oversToBalls(total.overs) - prev.balls, batsmen: pair(name(crease[0]), name(crease[1])) });
  }
  return { fow, partnerships };
}

// Partnerships from ball-by-ball data, with each batter's share. Null when the balls don't say who was at the crease.
export function partnershipsFromBalls(balls: SmBall[], batting: SmBatting[]): Partnership[] | null {
  const atCrease = (b: SmBall): [number, number] | null =>
    b.batsman_one_on_creeze_id && b.batsman_two_on_creeze_id ? [b.batsman_one_on_creeze_id, b.batsman_two_on_creeze_id] : null;
  if (!balls.length || !balls.every(atCrease)) return null;

  const nameOf = new Map<number, string>();
  const orderOf = new Map<number, number>();
  for (const b of batting) {
    if (b.batsman?.id) {
      nameOf.set(b.batsman.id, b.batsman.fullname);
      orderOf.set(b.batsman.id, b.sort);
    }
  }
  type Current = { key: string; ids: number[]; tally: Map<number, { runs: number; balls: number }>; runs: number; balls: number };
  const result: Partnership[] = [];
  let cur: Current | null = null;
  const close = (c: Current | null) => {
    if (!c) return;
    const batsmen = c.ids
      .map((id) => ({ name: nameOf.get(id) ?? "", runs: c.tally.get(id)?.runs ?? 0, balls: c.tally.get(id)?.balls ?? 0, order: orderOf.get(id) ?? 99 }))
      .sort((x, y) => x.order - y.order)
      .map(({ name, runs, balls }) => ({ name, runs, balls }));
    result.push({ runs: c.runs, balls: c.balls, batsmen });
  };
  for (const b of balls) {
    const ids = atCrease(b) ?? [0, 0];
    const key = [...ids].sort((x, y) => x - y).join("-");
    if (!cur || cur.key !== key) {
      close(cur);
      cur = { key, ids, tally: new Map(), runs: 0, balls: 0 };
    }
    cur.runs += ballRuns(b.score);
    if (countsInOver(b.score)) cur.balls++;
    if (b.batsman_id) {
      const t = cur.tally.get(b.batsman_id) ?? { runs: 0, balls: 0 };
      t.runs += b.score.runs - (b.score.noball && b.score.runs > 0 ? 1 : 0) - (isWide(b.score) ? b.score.runs : 0);
      if (facedByBatter(b.score)) t.balls++;
      cur.tally.set(b.batsman_id, t);
    }
  }
  close(cur);
  return result;
}

// Averages and rates for the stats pages. Null when the figure isn't defined (e.g. no dismissals yet).
export const derived = {
  battingAvg: (p: PlayerStat) => (p.innings - p.notOuts > 0 ? p.runs / (p.innings - p.notOuts) : null),
  strikeRate: (p: PlayerStat) => (p.balls ? (p.runs / p.balls) * 100 : null),
  overs: (p: PlayerStat) => `${Math.floor(p.ballsBowled / 6)}${p.ballsBowled % 6 ? `.${p.ballsBowled % 6}` : ""}`,
  economy: (p: PlayerStat) => (p.ballsBowled ? (p.conceded / p.ballsBowled) * 6 : null),
  bowlingAvg: (p: PlayerStat) => (p.wickets ? p.conceded / p.wickets : null),
  bowlingSR: (p: PlayerStat) => (p.wickets ? p.ballsBowled / p.wickets : null),
};
