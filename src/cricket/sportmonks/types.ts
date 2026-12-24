// Raw Sportmonks Cricket v2 shapes: only the fields we read, as they arrive (checked against real responses).

export type SmTeam = { id: number; name: string; code: string; image_path?: string; national_team?: boolean };
export type SmRun = { team_id: number; inning: number; score: number; wickets: number; overs: number };
export type SmPlayer = { id?: number; fullname: string; image_path?: string };

export type SmBatting = {
  team_id: number; scoreboard: string; sort: number; active: boolean; score: number; ball: number; four_x: number; six_x: number; rate: number;
  fow_score?: number; fow_balls?: number;
  batsman?: SmPlayer; result?: { name: string; is_wicket?: boolean; out?: boolean }; catchstump?: SmPlayer; bowler?: SmPlayer; runoutby?: SmPlayer;
};
export type SmBowling = { team_id: number; scoreboard: string; sort: number; active: boolean; overs: number; medians: number; runs: number; wickets: number; rate: number; bowler?: SmPlayer };

// `ball` is false for wides; no-balls arrive with ball: true AND noball: 1. `runs` already includes wide and no-ball runs.
export type SmBallScore = { runs: number; bye: number; leg_bye: number; noball: number; is_wicket: boolean; ball: boolean };
export type SmBall = {
  id: number; ball: number; scoreboard: string; batsman_id?: number; bowler_id?: number;
  batsman_one_on_creeze_id?: number; batsman_two_on_creeze_id?: number;
  score: SmBallScore;
};

export type SmLineupPlayer = SmPlayer & { id: number; position?: { name: string }; lineup?: { team_id: number; captain: boolean; wicketkeeper: boolean; substitution: boolean } };

export type SmFixture = {
  id: number;
  season_id: number;
  round?: string;
  type: string;
  status: string;
  note?: string;
  starting_at: string;
  localteam: SmTeam;
  visitorteam: SmTeam;
  runs?: SmRun[];
  venue?: { name: string; city?: string };
  league?: { name: string };
  season?: { name: string };
  batting?: SmBatting[];
  bowling?: SmBowling[];
  balls?: SmBall[];
  rpc_overs?: number | string | null;
  rpc_target?: number | string | null;
  toss_won_team_id?: number | null;
  winner_team_id?: number | null;
  elected?: string | null;
  manofmatch?: SmPlayer & { id: number };
  lineup?: SmLineupPlayer[];
};

export type SmBatCareer = { matches: number; innings: number; runs_scored: number; not_outs: number; highest_inning_score: number; balls_faced: number; four_x: number; six_x: number; hundreds: number; fifties: number };
export type SmBowlCareer = { matches: number; innings: number; overs: number; runs: number; wickets: number; four_wickets: number; five_wickets: number };
export type SmPlayerProfile = SmPlayer & {
  id: number; dateofbirth?: string; battingstyle?: string | null; bowlingstyle?: string | null;
  position?: { name: string };
  country?: { name: string; image_path?: string };
  teams?: (SmTeam & { in_squad?: { season_id: number } })[];
  career?: { type: string; season_id: number; season?: { name: string }; batting?: SmBatCareer; bowling?: SmBowlCareer }[];
};

export type SmStanding = { position: number; played: number; won: number; lost: number; no_result?: number; points: number; netto_run_rate?: number; team: SmTeam | null };
export type SmRanking = { type: "TEST" | "ODI" | "T20I"; gender: "men" | "women"; team?: (SmTeam & { ranking: { position: number; matches: number; points: number; rating: number } })[] };
export type SmLeague = { id: number; name: string; code: string; season_id: number; image_path?: string };

// A fixture we can show needs both teams; Sportmonks occasionally sends one without them.
export const hasTeams = (f: unknown): f is SmFixture => {
  const x = f as Partial<SmFixture> | null;
  return !!x && typeof x.id === "number" && !!x.localteam?.name && !!x.visitorteam?.name && typeof x.starting_at === "string";
};
