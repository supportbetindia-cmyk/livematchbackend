import type { BatCareer, BowlCareer, CareerFormat, PlayerProfile } from "../types.ts";
import { oversToBalls } from "./cricket.ts";
import type { SmBatCareer, SmBowlCareer, SmPlayerProfile } from "./types.ts";



const FORMAT_ORDER: CareerFormat[] = ["Test", "ODI", "T20I", "T20"];
const careerFormat = (type: string): CareerFormat | null =>
  /^test/i.test(type) ? "Test" : type === "ODI" ? "ODI" : type === "T20I" ? "T20I" : type === "T20" ? "T20" : null;

export function ageOn(dob: string, now: Date) {
  const b = new Date(dob);
  if (Number.isNaN(b.getTime())) return undefined;
  return now.getFullYear() - b.getFullYear() - (now < new Date(now.getFullYear(), b.getMonth(), b.getDate()) ? 1 : 0);
}

const bat = (b?: SmBatCareer): BatCareer | undefined =>
  b && {
    matches: b.matches ?? 0, innings: b.innings ?? 0, notOuts: b.not_outs ?? 0, runs: b.runs_scored ?? 0, balls: b.balls_faced ?? 0,
    highest: b.highest_inning_score ?? 0, hundreds: b.hundreds ?? 0, fifties: b.fifties ?? 0, fours: b.four_x ?? 0, sixes: b.six_x ?? 0,
  };
const bowl = (b?: SmBowlCareer): BowlCareer | undefined =>
  b && { matches: b.matches ?? 0, innings: b.innings ?? 0, balls: oversToBalls(b.overs ?? 0), runs: b.runs ?? 0, wickets: b.wickets ?? 0, fourW: b.four_wickets ?? 0, fiveW: b.five_wickets ?? 0 };

export function toPlayerProfile(p: SmPlayerProfile, now = new Date()): PlayerProfile {
  const seasons: PlayerProfile["seasons"] = (p.career ?? [])
    .flatMap((c) => {
      const format = careerFormat(c.type);
      return format ? [{ format, season: c.season?.name ?? "", bat: bat(c.batting), bowl: bowl(c.bowling) }] : [];
    })
    .sort((a, b) => b.season.localeCompare(a.season) || FORMAT_ORDER.indexOf(a.format) - FORMAT_ORDER.indexOf(b.format));

  const formats = FORMAT_ORDER.map((format) => {
    const rows = seasons.filter((s) => s.format === format);
    const sumBat = (k: keyof BatCareer) => rows.reduce((n, r) => n + (r.bat?.[k] ?? 0), 0);
    const sumBowl = (k: keyof BowlCareer) => rows.reduce((n, r) => n + (r.bowl?.[k] ?? 0), 0);
    const matches = rows.reduce((n, r) => n + Math.max(r.bat?.matches ?? 0, r.bowl?.matches ?? 0), 0);
    return {
      format,
      bat: {
        matches, innings: sumBat("innings"), notOuts: sumBat("notOuts"), runs: sumBat("runs"), balls: sumBat("balls"),
        highest: Math.max(0, ...rows.map((r) => r.bat?.highest ?? 0)), hundreds: sumBat("hundreds"), fifties: sumBat("fifties"), fours: sumBat("fours"), sixes: sumBat("sixes"),
      },
      bowl: { matches, innings: sumBowl("innings"), balls: sumBowl("balls"), runs: sumBowl("runs"), wickets: sumBowl("wickets"), fourW: sumBowl("fourW"), fiveW: sumBowl("fiveW") },
    };
  }).filter((f) => f.bat.matches > 0);

  const seasonName = new Map((p.career ?? []).map((c) => [c.season_id, c.season?.name ?? ""]));
  const year = (sid?: number) => (sid === undefined ? undefined : seasonName.get(sid)?.slice(0, 4) || undefined);
  const teams = [...Map.groupBy(p.teams ?? [], (t) => t.id)]
    .map(([, ts]) => {
      const years = ts.flatMap((t) => year(t.in_squad?.season_id) ?? []).sort();
      const t = ts[0];
      return { id: String(t.id), name: t.name, img: t.image_path, national: !!t.national_team, from: years[0], to: years.at(-1) };
    })
    .sort((a, b) => Number(b.national) - Number(a.national) || (b.to ?? "").localeCompare(a.to ?? ""));

  return {
    id: String(p.id),
    name: p.fullname,
    img: p.image_path,
    dob: p.dateofbirth,
    age: p.dateofbirth ? ageOn(p.dateofbirth, now) : undefined,
    role: p.position?.name,
    battingStyle: p.battingstyle ?? undefined,
    bowlingStyle: p.bowlingstyle ?? undefined,
    country: p.country && { name: p.country.name, img: p.country.image_path },
    teams,
    formats,
    seasons,
  };
}
