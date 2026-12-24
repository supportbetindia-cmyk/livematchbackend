import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Config } from "../config.ts";
import type { Db } from "../db.ts";
import { HttpError } from "../errors.ts";
import { normalizeIdentifier, type Channel } from "./identifiers.ts";
import { OTP_TTL_SECONDS, RESEND_COOLDOWN_SECONDS, requestOtp, verifyOtp, type SendOtp } from "./otp.ts";
import type { SocialBody, Verifiers } from "./social.ts";
import { createSession, refreshSession, revokeSession, signingKey } from "./tokens.ts";
import { findOrCreateSocialUser, getUser, upsertVerifiedUser } from "./users.ts";
import { viewerOf } from "./viewer.ts";

export type AuthOptions = { db: Db; config: Config; send: SendOtp; verifiers: Verifiers };

const channel = { type: "string", enum: ["email", "sms", "whatsapp"] } as const;
const identifier = { type: "string", minLength: 3, maxLength: 254 } as const;
const refreshBody = {
  type: "object",
  required: ["refreshToken"],
  properties: { refreshToken: { type: "string", maxLength: 200 } },
} as const;
const strict = { rateLimit: { max: 10, timeWindow: "1 minute" } };

async function humanCheck(secret: string, token: string | undefined, ip: string) {
  if (!token) throw new HttpError(400, "captcha_required", "Please complete the check first.");
  const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    body: new URLSearchParams({ secret, response: token, remoteip: ip }),
  }).catch(() => null);
  const data = (await res?.json().catch(() => null)) as { success?: boolean } | null;
  if (!data?.success) throw new HttpError(400, "captcha_failed", "The check didn't pass. Please try again.");
}

export async function authRoutes(app: FastifyInstance, { db, config, send, verifiers }: AuthOptions) {
  const key = signingKey(config.jwtSecret);
  const { signedIn } = viewerOf(config.jwtSecret);
  const meta = (req: FastifyRequest) => ({ ip: req.ip, userAgent: req.headers["user-agent"] });

  app.post<{ Body: { channel: Channel; identifier: string; captcha?: string } }>(
    "/otp/request",
    {
      config: strict,
      schema: { body: { type: "object", required: ["channel", "identifier"], properties: { channel, identifier, captcha: { type: "string", maxLength: 2048 } } } },
    },
    async (req, reply) => {
      if (config.turnstileSecret) await humanCheck(config.turnstileSecret, req.body.captcha, req.ip);
      const id = normalizeIdentifier(req.body.channel, req.body.identifier, config.defaultCountry);
      await requestOtp(db, config.otpSecret, send, req.body.channel, id, req.ip);
      return reply.code(202).send({ sent: true, expiresIn: OTP_TTL_SECONDS, resendIn: RESEND_COOLDOWN_SECONDS });
    },
  );

  app.post<{ Body: { channel: Channel; identifier: string; code: string } }>(
    "/otp/verify",
    {
      config: strict,
      schema: {
        body: {
          type: "object",
          required: ["channel", "identifier", "code"],
          properties: { channel, identifier, code: { type: "string", pattern: "^[0-9]{6}$" } },
        },
      },
    },
    async (req) => {
      const id = normalizeIdentifier(req.body.channel, req.body.identifier, config.defaultCountry);
      await verifyOtp(db, config.otpSecret, req.body.channel, id, req.body.code);
      const user = await upsertVerifiedUser(db, req.body.channel, id);
      return { ...(await createSession(db, key, user.id, meta(req))), user };
    },
  );

  const socialBody = {
    type: "object",
    properties: {
      idToken: { type: "string", minLength: 1, maxLength: 8192 },
      accessToken: { type: "string", minLength: 1, maxLength: 4096 },
      name: { type: "string", maxLength: 100 },
    },
  } as const;
  for (const provider of ["google", "facebook", "apple"] as const) {
    app.post<{ Body: SocialBody }>(`/${provider}`, { config: strict, schema: { body: socialBody } }, async (req) => {
      const profile = await verifiers[provider](req.body);
      const user = await findOrCreateSocialUser(db, profile);
      return { ...(await createSession(db, key, user.id, meta(req))), user };
    });
  }

  app.post<{ Body: { refreshToken: string } }>("/refresh", { schema: { body: refreshBody } }, async (req) =>
    refreshSession(db, key, req.body.refreshToken, meta(req)),
  );

  app.post<{ Body: { refreshToken: string } }>("/logout", { schema: { body: refreshBody } }, async (req, reply) => {
    await revokeSession(db, req.body.refreshToken);
    return reply.code(204).send();
  });

  
  app.delete("/me", { config: strict }, async (req, reply) => {
    const userId = await signedIn(req);
    const user = await getUser(db, userId);
    if (user) {
      const ids = [user.phone, user.email].filter(Boolean);
      if (ids.length) await db.query("DELETE FROM otp_challenges WHERE identifier = ANY($1)", [ids]);
      await db.query("DELETE FROM users WHERE id = $1", [userId]);
    }
    return reply.code(204).send();
  });

  app.get("/me", async (req) => {
    const userId = await signedIn(req);
    const user = await getUser(db, userId);
    if (!user) throw new HttpError(401, "unauthorized", "Sign in again.");
    return { user };
  });
}
