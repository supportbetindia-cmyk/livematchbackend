import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import { timingSafeEqual } from "node:crypto";
import Fastify, { type FastifyError, type FastifyRequest, type FastifyServerOptions } from "fastify";
import type { SendOtp } from "./auth/otp.ts";
import { authRoutes } from "./auth/routes.ts";
import { createSender } from "./auth/senders.ts";
import { createVerifiers, type Verifiers } from "./auth/social.ts";
import type { Config } from "./config.ts";
import type { LiveHub } from "./cricket/live.ts";
import { cricketRoutes } from "./cricket/routes.ts";
import type { Db } from "./db.ts";
import { HttpError } from "./errors.ts";
import { matchLookup } from "./predictions/lookup.ts";
import type { LookupMatch } from "./predictions/predictions.ts";
import { contentRoutes } from "./content/routes.ts";
import type { SendPush } from "./notify/push.ts";
import { deviceRoutes } from "./notify/routes.ts";
import { predictionRoutes } from "./predictions/routes.ts";

type Options = {
  config: Config;
  db: Db;
  send?: SendOtp;
  logger?: FastifyServerOptions["logger"];
  live?: LiveHub;
  verifiers?: Verifiers;
  lookupMatch?: LookupMatch;
  push?: SendPush;
};

export async function buildApp({ config, db, send, live, verifiers, lookupMatch, push, logger = { redact: ["req.headers.authorization", 'req.headers["x-internal-key"]'] } }: Options) {
 
  const app = Fastify({ logger, trustProxy: true, bodyLimit: 16 * 1024 });

  await app.register(helmet);
  await app.register(cors, { origin: config.corsOrigins });

  
  const internalKey = config.internalApiKey ? Buffer.from(config.internalApiKey) : undefined;
  const isInternal = (req: FastifyRequest) => {
    const sent = req.headers["x-internal-key"];
    if (!internalKey || typeof sent !== "string") return false;
    const given = Buffer.from(sent);
    return given.length === internalKey.length && timingSafeEqual(given, internalKey);
  };
  await app.register(rateLimit, { max: 600, timeWindow: "1 minute", allowList: (req) => isInternal(req) });

  
  app.setErrorHandler<FastifyError>((err, req, reply) => {
    if (err instanceof HttpError) {
      if (err.retryAfter) reply.header("retry-after", err.retryAfter);
      return reply.code(err.status).send({ error: { code: err.code, message: err.message } });
    }
    if (err.validation) return reply.code(400).send({ error: { code: "invalid_request", message: err.message } });
    if (err.statusCode && err.statusCode < 500) {
      const code = err.statusCode === 429 ? "rate_limited" : "request_error";
      return reply.code(err.statusCode).send({ error: { code, message: err.message } });
    }
    req.log.error(err);
    return reply.code(500).send({ error: { code: "internal", message: "Something went wrong." } });
  });

  app.get("/health", async () => {
    await db.query("SELECT 1");
    return { ok: true };
  });

  await app.register(authRoutes, {
    prefix: "/v1/auth",
    db,
    config,
    send: send ?? createSender(app.log, config.whatsapp),
    verifiers: verifiers ?? createVerifiers(config.social ?? {}),
  });
  await app.register(cricketRoutes, { prefix: "/v1", live });
  await app.register(contentRoutes, { prefix: "/v1", db, jwtSecret: config.jwtSecret, cloudinary: config.cloudinary, push, siteName: config.siteName, defaultCountry: config.defaultCountry });
  await app.register(deviceRoutes, { prefix: "/v1", db, jwtSecret: config.jwtSecret });
  await app.register(predictionRoutes, { prefix: "/v1", db, jwtSecret: config.jwtSecret, lookup: lookupMatch ?? matchLookup });

  return app;
}
