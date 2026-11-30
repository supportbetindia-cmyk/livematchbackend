// Match predictions (phase 1: who wins). Free to play: points come only from correct picks and can't be bought
// or exchanged for anything of money value, which keeps this a game and not betting.
import type { Db } from "../db.ts";
import { HttpError } from "../errors.ts";

export const WINNER_POINTS = 10;

// What predictions need to know about a match. Comes from the cricket data cache (see routes.ts).
export type MatchFacts = { started: boolean; ended: boolean; startsAt: Date; teamIds: string[]; winnerId?: string; title?: string };
export type Settled = { user_id: string; match_id: string; correct: boolean | null; points: number; title?: string };
export type LookupMatch = (matchId: string) => Promise<MatchFacts | null>;

// Pick (or change) the winner of a match. Locked once the match starts.
export async function predictWinner(db: Db, lookup: LookupMatch, userId: string, matchId: string, pick: string, now = new Date()) {
  const m = await lookup(matchId);
  if (!m) throw new HttpError(404, "match_not_found", "Match not found.");
  if (m.started || m.ended || m.startsAt <= now) throw new HttpError(409, "predictions_closed", "Predictions closed when the match started.");
  if (!m.teamIds.includes(pick)) throw new HttpError(400, "invalid_pick", "Pick one of the two teams.");
  await db.query(
    `INSERT INTO predictions (user_id, match_id, kind, pick) VALUES ($1, $2, 'winner', $3)
     ON CONFLICT (user_id, match_id, kind) DO UPDATE SET pick = EXCLUDED.pick, updated_at = now()
     WHERE predictions.settled_at IS NULL`,
    [userId, matchId, pick],
  );
  return { matchId, pick };
}

// Award points for every finished match that still has open predictions. Safe to run repeatedly.
// A finished match without a winner (no result, tie, abandoned) settles as void: no points either way.
export async function settle(db: Db, lookup: LookupMatch): Promise<Settled[]> {
  const open = await db.query<{ match_id: string }>("SELECT DISTINCT match_id FROM predictions WHERE settled_at IS NULL");
  const settled: Settled[] = [];
  for (const { match_id } of open.rows) {
    const m = await lookup(match_id).catch(() => null);
    if (!m?.ended) continue;
    const res = await db.query<Settled>(
      `UPDATE predictions SET settled_at = now(),
         correct = CASE WHEN $2::text IS NULL THEN NULL ELSE pick = $2 END,
         points  = CASE WHEN $2::text IS NOT NULL AND pick = $2 THEN $3 ELSE 0 END
       WHERE match_id = $1 AND settled_at IS NULL
       RETURNING user_id, match_id, correct, points`,
      [match_id, m.winnerId ?? null, WINNER_POINTS],
    );
    settled.push(...res.rows.map((r) => ({ ...r, title: m.title })));
  }
  return settled;
}

// How everyone picked a match, plus this user's pick and outcome.
export async function matchPicks(db: Db, matchId: string, userId?: string) {
  const counts = await db.query<{ pick: string; n: string }>(
    "SELECT pick, count(*) AS n FROM predictions WHERE match_id = $1 AND kind = 'winner' GROUP BY pick",
    [matchId],
  );
  const crowd = Object.fromEntries(counts.rows.map((r) => [r.pick, Number(r.n)]));
  const mine = userId
    ? (
        await db.query<{ pick: string; correct: boolean | null; points: number; settled_at: Date | null }>(
          "SELECT pick, correct, points, settled_at FROM predictions WHERE user_id = $1 AND match_id = $2 AND kind = 'winner'",
          [userId, matchId],
        )
      ).rows[0]
    : undefined;
  return {
    crowd,
    total: Object.values(crowd).reduce((a, b) => a + b, 0),
    mine: mine ? { pick: mine.pick, settled: !!mine.settled_at, correct: mine.correct, points: mine.points } : null,
  };
}

type Stats = { points: number; correct: number; settled: number; predicted: number; bestStreak: number; streak: number };

// Badges are earned from your record, so they never need storing or backfilling.
export const BADGES: { id: string; earned: (s: Stats) => boolean }[] = [
  { id: "first_pick", earned: (s) => s.predicted >= 1 },
  { id: "first_win", earned: (s) => s.correct >= 1 },
  { id: "sharp_eye", earned: (s) => s.correct >= 5 },
  { id: "oracle", earned: (s) => s.correct >= 25 },
  { id: "on_fire", earned: (s) => s.bestStreak >= 3 },
  { id: "unstoppable", earned: (s) => s.bestStreak >= 5 },
  { id: "century", earned: (s) => s.points >= 100 },
  { id: "legend", earned: (s) => s.points >= 500 },
];

// A user's record: totals, streaks, badges, and recent picks (newest first).
export async function myPredictions(db: Db, userId: string) {
  const rows = (
    await db.query<{ match_id: string; pick: string; correct: boolean | null; points: number; created_at: Date; settled_at: Date | null }>(
      "SELECT match_id, pick, correct, points, created_at, settled_at FROM predictions WHERE user_id = $1 ORDER BY created_at DESC",
      [userId],
    )
  ).rows;

  // Streaks run over decided picks in the order they settled (void matches don't break or extend them).
  const decided = rows.filter((r) => r.settled_at && r.correct !== null).sort((a, b) => +a.settled_at! - +b.settled_at!);
  let run = 0;
  let bestStreak = 0;
  for (const r of decided) {
    run = r.correct ? run + 1 : 0;
    bestStreak = Math.max(bestStreak, run);
  }
  const stats: Stats = {
    points: rows.reduce((n, r) => n + r.points, 0),
    correct: rows.filter((r) => r.correct).length,
    settled: rows.filter((r) => r.settled_at).length,
    predicted: rows.length,
    bestStreak,
    streak: run,
  };
  return {
    ...stats,
    badges: BADGES.map((b) => ({ id: b.id, earned: b.earned(stats) })),
    predictions: rows.slice(0, 50).map((r) => ({
      matchId: r.match_id,
      pick: r.pick,
      settled: !!r.settled_at,
      correct: r.correct,
      points: r.points,
      createdAt: r.created_at,
    })),
  };
}

export type Period = "week" | "month" | "all";

// Top 50 by points for this week / month (India time) or all time, plus the asking user's own rank.
// Names: the account name, else "Player" + a short code from the user id (never phone or email).
export async function leaderboard(db: Db, period: Period, userId?: string) {
  const since =
    period === "all" ? null : `date_trunc('${period}', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'`;
  const rows = (
    await db.query<{ user_id: string; name: string; points: number; wins: number; rank: number }>(
      `WITH totals AS (
         SELECT p.user_id, sum(p.points)::int AS points, (count(*) FILTER (WHERE p.correct))::int AS wins
         FROM predictions p
         WHERE p.settled_at IS NOT NULL ${since ? `AND p.settled_at >= ${since}` : ""}
         GROUP BY p.user_id
         HAVING sum(p.points) > 0
       ), ranked AS (
         SELECT t.*, (rank() OVER (ORDER BY t.points DESC, t.wins DESC))::int AS rank,
                coalesce(nullif(trim(u.name), ''), 'Player ' || upper(substr(replace(u.id::text, '-', ''), 1, 5))) AS name
         FROM totals t JOIN users u ON u.id = t.user_id
       )
       SELECT * FROM ranked WHERE rank <= 50 OR user_id = $1 ORDER BY rank, name`,
      [userId ?? null],
    )
  ).rows;
  const row = (r: (typeof rows)[number]) => ({ rank: r.rank, name: r.name, points: r.points, wins: r.wins, me: r.user_id === userId });
  return {
    period,
    top: rows.filter((r) => r.rank <= 50).map(row),
    me: rows.find((r) => r.user_id === userId) ? row(rows.find((r) => r.user_id === userId)!) : null,
  };
}
