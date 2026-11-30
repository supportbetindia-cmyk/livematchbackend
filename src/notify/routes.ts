import type { FastifyInstance } from "fastify";
import { viewerOf } from "../auth/viewer.ts";
import type { Db } from "../db.ts";

export type Prefs = { start?: boolean; wickets?: boolean; results?: boolean; predictions?: boolean };
type DeviceBody = { token: string; platform: "ios" | "android"; lang?: "en" | "hi"; teams?: string[]; prefs?: Prefs };

const token = { type: "string", pattern: "^Expo(nent)?PushToken\\[[A-Za-z0-9_-]{10,200}\\]$" } as const;
const flag = { type: "boolean" } as const;
const strict = { rateLimit: { max: 30, timeWindow: "1 minute" } };

// Mounted at /v1. The app calls PUT whenever its follows, settings, language or sign-in change.
export async function deviceRoutes(app: FastifyInstance, { db, jwtSecret }: { db: Db; jwtSecret: string }) {
  const { viewer } = viewerOf(jwtSecret);

  app.put<{ Body: DeviceBody }>(
    "/devices",
    {
      config: strict,
      schema: {
        body: {
          type: "object",
          required: ["token", "platform"],
          additionalProperties: false,
          properties: {
            token,
            platform: { type: "string", enum: ["ios", "android"] },
            lang: { type: "string", enum: ["en", "hi"] },
            teams: { type: "array", maxItems: 200, items: { type: "string", pattern: "^[0-9]{1,12}$" } },
            prefs: { type: "object", additionalProperties: false, properties: { start: flag, wickets: flag, results: flag, predictions: flag } },
          },
        },
      },
    },
    async (req) => {
      const b = req.body;
      // Signed in: the device belongs to that account. Signed out: it belongs to no one (e.g. after sign-out).
      const userId = (await viewer(req)) ?? null;
      await db.query(
        `INSERT INTO push_devices (token, user_id, platform, lang, teams, prefs) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (token) DO UPDATE SET user_id = $2, platform = $3, lang = $4, teams = $5, prefs = $6, updated_at = now()`,
        [b.token, userId, b.platform, b.lang ?? "en", [...new Set(b.teams ?? [])], b.prefs ?? {}],
      );
      return { ok: true };
    },
  );

  // Turn notifications off on this device entirely.
  app.delete<{ Body: { token: string } }>(
    "/devices",
    { config: strict, schema: { body: { type: "object", required: ["token"], additionalProperties: false, properties: { token } } } },
    async (req) => {
      await db.query("DELETE FROM push_devices WHERE token = $1", [req.body.token]);
      return { ok: true };
    },
  );
}
