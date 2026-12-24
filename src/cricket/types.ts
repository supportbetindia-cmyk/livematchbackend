// Our own cricket shapes, returned by the API to the website and the app. Nothing here is Sportmonks-specific.

export type Score = { r: number; w: number; o: number; inning: string };
export type TeamInfo = { id?: string; name: string; shortname?: string; img?: string };
export type Match = {
  id: string;
  name: string;
  matchType: string;
  status: string;
  venue: string;
  date: string;
  dateTimeGMT: string;
  teams: string[];
  teamInfo?: TeamInfo[];
  score?: Score[];
  series_id: string;
  matchStarted: boolean;
  matchEnded: boolean;
  seriesName?: string;
  winnerId?: string;
  maxOvers?: number;
  target?: number;
  now?: LiveNow;
};

export type LiveNow = {
  batters: { id?: string; name: string; r: number; b: number; fours: number; sixes: number }[];
  bowler?: { id?: string; name: string; o: number; m: number; r: number; w: number };
};
export type Series = { id: string; name: string; startDate: string; endDate: string; odi: number; t20: number; test: number; matches: number };
export type Team = { id: string; name: string; genericFlag?: string; national: boolean };
export type PointsRow = { teamname: string; shortname?: string; img?: string; matches: number; wins: number; loss: number; nr?: number; points?: number; nrr?: number };
export type Scorecard = {
  inning: string;
  batting: { batsman: { name: string; id?: string }; "dismissal-text"?: string; r: number; b: number; "4s": number; "6s": number; sr: number }[];
  bowling: { bowler: { name: string; id?: string }; o: number; m: number; r: number; w: number; eco: number }[];
  fow?: { wicket: number; score: number; over: number; name: string }[];
  partnerships?: Partnership[];
}[];

export type Partnership = { runs: number; balls: number; batsmen: { name: string; runs: number; balls: number }[] };
export type LineupPlayer = { id: string; name: string; img?: string; role?: string; captain: boolean; keeper: boolean };
export type MatchInfo = {
  toss?: { team: string; elected: string };
  playerOfMatch?: { id: string; name: string; img?: string };
  lineups: { team: string; players: LineupPlayer[]; bench: LineupPlayer[] }[];
  lastOver?: { over: number; balls: string[] };
};

export type BallEvent = {
  inning: string;
  over: number;
  label: string;
  runs: number;
  wicket: boolean;
  batsman?: string;
  bowler?: string;
};
export type MatchDetail = { match: Match; scorecard: Scorecard; info: MatchInfo; commentary: BallEvent[] };
export type Ranking = { format: "TEST" | "ODI" | "T20I"; gender: "men" | "women"; teams: { position: number; name: string; img?: string; matches: number; points: number; rating: number }[] };
export type League = { id: string; name: string; code: string; seasonId: string; img?: string };
export type PlayerStat = {
  id?: string; name: string; img?: string; team?: string; teamImg?: string; matches: number;
  innings: number; notOuts: number; runs: number; balls: number; highest: number; highestNotOut: boolean; hundreds: number; fifties: number; fours: number; sixes: number;
  bowlInnings: number; ballsBowled: number; conceded: number; wickets: number; bestW: number; bestR: number;
};

export type CareerFormat = "Test" | "ODI" | "T20I" | "T20";
export type BatCareer = { matches: number; innings: number; notOuts: number; runs: number; balls: number; highest: number; hundreds: number; fifties: number; fours: number; sixes: number };
export type BowlCareer = { matches: number; innings: number; balls: number; runs: number; wickets: number; fourW: number; fiveW: number };
export type PlayerProfile = {
  id: string;
  name: string;
  img?: string;
  dob?: string;
  age?: number;
  role?: string;
  battingStyle?: string;
  bowlingStyle?: string;
  country?: { name: string; img?: string };
  teams: { id: string; name: string; img?: string; from?: string; to?: string; national: boolean }[];
  formats: { format: CareerFormat; bat: BatCareer; bowl: BowlCareer }[];
  seasons: { format: CareerFormat; season: string; bat?: BatCareer; bowl?: BowlCareer }[];
};
