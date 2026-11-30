import { getMatchDetail } from "../cricket/data.ts";
import { HttpError } from "../errors.ts";
import type { LookupMatch } from "./predictions.ts";

// Match facts for predictions, from the same cache the apps read (no extra Sportmonks calls for finished matches).
export const matchLookup: LookupMatch = async (id) => {
  try {
    const { match: m } = await getMatchDetail(id);
    return {
      started: m.matchStarted,
      ended: m.matchEnded,
      startsAt: new Date(m.dateTimeGMT.endsWith("Z") ? m.dateTimeGMT : `${m.dateTimeGMT}Z`),
      teamIds: (m.teamInfo ?? []).map((t) => String(t.id)),
      winnerId: m.winnerId,
      title: `${m.teams.map((n) => m.teamInfo?.find((t) => t.name === n)?.shortname || n).join(" vs ")}${m.name.includes(", ") ? `, ${m.name.split(", ").slice(1).join(", ")}` : ""}`,
    };
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) return null;
    throw e;
  }
};
