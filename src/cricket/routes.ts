import type { FastifyError, FastifyInstance } from "fastify";
import { HttpError } from "../errors.ts";
import type { ServerResponse } from "node:http";
import * as data from "./data.ts";
import type { LiveHub, Send } from "./live.ts";
import { getArticle, getNews } from "./news.ts";

const LANGS = ["en", "hi"];
const langOf = (query: { lang?: string }) => (query.lang && LANGS.includes(query.lang) ? query.lang : "en");
const notFound = () => new HttpError(404, "not_found", "Not found.");

type ById = { Params: { id: string } };

// Mounted at /v1. Same paths and response shapes as the website's /api/v1, so clients only change the base URL.
export async function cricketRoutes(app: FastifyInstance, { live }: { live?: LiveHub }) {
  // Provider trouble (outage, timeout, request budget used up) becomes a 503 that clients treat as "try again".
  // Anything already meant for the client goes on to the app's error handler unchanged.
  app.setErrorHandler<FastifyError>((err, req) => {
    if (err instanceof HttpError || err.validation || (err.statusCode && err.statusCode < 500)) throw err;
    req.log.error({ err }, "cricket data request failed");
    throw new HttpError(503, "data_unavailable", "Cricket data is temporarily unavailable. Try again shortly.", 30);
  });

  app.get("/matches", async () => {
    const [live, all] = await Promise.all([data.getCurrentMatches(), data.getMatches()]);
    return { live, upcoming: data.upcoming(all), recent: all.filter((m) => m.matchEnded) };
  });

  app.get<ById>("/match/:id", async (req) => data.getMatchDetail(req.params.id));

  app.get("/series", async () => data.getSeriesList());

  app.get<ById>("/series/:id", async (req) => {
    const [matches, pointsTable] = await Promise.all([data.getSeries(req.params.id), data.getPointsTable(req.params.id)]);
    return { matches, pointsTable };
  });

  app.get("/teams", async () => data.getTeams());

  app.get<ById>("/teams/:id", async (req) => {
    const [matches, teams] = await Promise.all([data.getTeamMatches(req.params.id), data.getTeams()]);
    return { team: teams.find((t) => t.id === String(Number(req.params.id))) ?? null, matches };
  });

  app.get<ById>("/players/:id", async (req) => data.getPlayer(req.params.id));

  app.get("/rankings", async () => data.getRankings());

  // ?season=<seasonId> picks a league; otherwise the featured one (IPL, then T20I, then the first).
  app.get<{ Querystring: { season?: string } }>("/stats", async (req) => {
    const leagues = await data.getLeagues();
    const requested = req.query.season;
    const featured = leagues.find((l) => l.code === "IPL") ?? leagues.find((l) => l.code === "T20I") ?? leagues[0];
    const seasonId = requested && leagues.some((l) => l.seasonId === requested) ? requested : featured?.seasonId;
    const players = seasonId ? (await data.getSeasonStats(seasonId)).players : [];
    return { leagues, seasonId: seasonId ?? null, players };
  });

  // Live scores as Server-Sent Events: the current state on connect, then each change.
  // Browsers reconnect by themselves (EventSource) and get a fresh snapshot.
  const streams = new Set<ServerResponse>();
  // preClose, not onClose: onClose runs only after the server has stopped, and the server waits for these
  // open streams, so ending them there would deadlock every shutdown.
  app.addHook("preClose", async () => {
    for (const res of streams) res.end();
  });
  app.get("/live/stream", (req, reply) => {
    if (!live) throw new HttpError(503, "live_unavailable", "Live updates are not running.");
    reply.hijack();
    const res = reply.raw;
    // CORS and security headers the plugins already set on the reply.
    for (const [name, value] of Object.entries(reply.getHeaders())) if (value !== undefined) res.setHeader(name, value);
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache, no-transform",
      "x-accel-buffering": "no",
    });
    const send: Send = (event, payload) => void res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
    const unsubscribe = live.subscribe(send);
    const heartbeat = setInterval(() => res.write(": ping\n\n"), 25_000); // keeps proxies from closing it
    streams.add(res);
    req.raw.on("close", () => {
      clearInterval(heartbeat);
      unsubscribe();
      streams.delete(res);
    });
  });

  // --- Used by the websites (their pages need these pieces separately) ---
  app.get("/fixtures", async () => data.getMatches()); // every match in the -4..+21 day window
  app.get("/live", async () => data.getCurrentMatches());
  app.get("/leagues", async () => data.getLeagues());
  app.get<ById>("/seasons/:id/stats", async (req) => data.getSeasonStats(req.params.id)); // { season, players }
  app.get<ById>("/teams/:id/results", async (req) => data.getRecentMatches(req.params.id));
  app.get<{ Params: { a: string; b: string } }>("/h2h/:a/:b", async (req) => data.getHeadToHead(req.params.a, req.params.b));

  app.get<{ Querystring: { lang?: string } }>("/news", async (req) => getNews(langOf(req.query)));

  app.get<{ Params: { slug: string }; Querystring: { lang?: string } }>("/news/:slug", async (req) => {
    if (!/^[a-z0-9-]{1,120}$/i.test(req.params.slug)) throw notFound();
    const article = await getArticle(req.params.slug, langOf(req.query));
    if (!article) throw notFound();
    return article;
  });
}
