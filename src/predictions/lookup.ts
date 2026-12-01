import { getMatchDetail } from "../cricket/data.ts";
import { matchTitle } from "../cricket/provider.ts";
import { HttpError } from "../errors.ts";
import type { LookupMatch } from "./predictions.ts";

export const matchLookup: LookupMatch = async (id) => {
  try {
    const { match: m } = await getMatchDetail(id);
    return {
      started: m.matchStarted,
      ended: m.matchEnded,
      startsAt: new Date(m.dateTimeGMT.endsWith("Z") ? m.dateTimeGMT : `${m.dateTimeGMT}Z`),
      teamIds: (m.teamInfo ?? []).map((t) => String(t.id)),
      winnerId: m.winnerId,
      title: matchTitle(m),
    };
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) return null;
    throw e;
  }
};
