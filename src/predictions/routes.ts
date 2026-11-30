import type { FastifyInstance, FastifyRequest } from "fastify";
import { signingKey, verifyAccessToken } from "../auth/tokens.ts";
import type { Db } from "../db.ts";
import { HttpError } from "../errors.ts";
import { leaderboard, type LookupMatch, matchPicks, myPredictions, type Period, predictWinner } from "./predictions.ts";

export type PredictionOptions = { db: Db; jwtSecret: string; lookup: LookupMatch };

const matchId = { type: "string", pattern: "^[0-9]{1,12}$" } as const;

// Mounted at /v1.
export async function predictionRoutes(app: FastifyInstance, { db, jwtSecret, lookup }: PredictionOptions) {
  const key = signingKey(jwtSecret);
  // The signed-in user, or undefined for anonymous requests (an invalid token is still an error).
  const viewer = async (req: FastifyRequest) => {
    const header = req.headers.authorization;
    if (!header) return undefined;
    if (!header.startsWith("Bearer ")) throw new HttpError(401, "unauthorized", "Sign in first.");
    return (await verifyAccessToken(key, header.slice(7))).userId;
  };
  const signedIn = async (req: FastifyRequest) => {
    const id = await viewer(req);
    if (!id) throw new HttpError(401, "unauthorized", "Sign in to predict.");
    return id;
  };

  app.post<{ Body: { matchId: string; pick: string } }>(
    "/predictions",
    {
      config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
      schema: { body: { type: "object", required: ["matchId", "pick"], properties: { matchId, pick: matchId }, additionalProperties: false } },
    },
    async (req) => predictWinner(db, lookup, await signedIn(req), req.body.matchId, req.body.pick),
  );

  app.get<{ Params: { id: string } }>("/predictions/match/:id", { schema: { params: { type: "object", properties: { id: matchId } } } }, async (req) =>
    matchPicks(db, req.params.id, await viewer(req)),
  );

  app.get("/predictions/me", async (req) => myPredictions(db, await signedIn(req)));

  app.get<{ Querystring: { period?: Period } }>(
    "/leaderboard",
    { schema: { querystring: { type: "object", properties: { period: { type: "string", enum: ["week", "month", "all"] } } } } },
    async (req) => leaderboard(db, req.query.period ?? "week", await viewer(req)),
  );
}
