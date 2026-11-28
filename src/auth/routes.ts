import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Config } from "../config.ts";
import type { Db } from "../db.ts";
import { HttpError } from "../errors.ts";
import { normalizeIdentifier, type Channel } from "./identifiers.ts";
import { OTP_TTL_SECONDS, RESEND_COOLDOWN_SECONDS, requestOtp, verifyOtp, type SendOtp } from "./otp.ts";
import type { SocialBody, Verifiers } from "./social.ts";
import { createSession, refreshSession, revokeSession, signingKey, verifyAccessToken } from "./tokens.ts";
import { findOrCreateSocialUser, getUser, upsertVerifiedUser } from "./users.ts";

export type AuthOptions = { db: Db; config: Config; send: SendOtp; verifiers: Verifiers };

const channel = { type: "string", enum: ["email", "sms", "whatsapp"] } as const;
const identifier = { type: "string", minLength: 3, maxLength: 254 } as const;
const refreshBody = {
  type: "object",
  required: ["refreshToken"],
  properties: { refreshToken: { type: "string", maxLength: 200 } },
} as const;
// Stricter per-IP limit on the endpoints that send or check codes (on top of the global limit).
const strict = { rateLimit: { max: 10, timeWindow: "1 minute" } };

// Mounted at /v1/auth.
export async function authRoutes(app: FastifyInstance, { db, config, send, verifiers }: AuthOptions) {
  const key = signingKey(config.jwtSecret);
  const meta = (req: FastifyRequest) => ({ ip: req.ip, userAgent: req.headers["user-agent"] });

  // Step 1: send a code to an email or phone.
  app.post<{ Body: { channel: Channel; identifier: string } }>(
    "/otp/request",
    { config: strict, schema: { body: { type: "object", required: ["channel", "identifier"], properties: { channel, identifier } } } },
    async (req, reply) => {
      const id = normalizeIdentifier(req.body.channel, req.body.identifier, config.defaultCountry);
      await requestOtp(db, config.otpSecret, send, req.body.channel, id, req.ip);
      // Same answer whether or not an account exists, so this can't be used to discover accounts.
      return reply.code(202).send({ sent: true, expiresIn: OTP_TTL_SECONDS, resendIn: RESEND_COOLDOWN_SECONDS });
    },
  );

  // Step 2: exchange the code for tokens. Creates the account on first sign-in.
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

  // Sign in with Google / Facebook / Apple. The app sends the provider's token (Google/Apple: idToken; Facebook:
  // accessToken, or idToken from iOS Limited Login; Apple: also the name, which Apple only gives on first sign-in).
  // The account is created on first sign-in. Same response as /otp/verify.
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

  app.get("/me", async (req) => {
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) throw new HttpError(401, "unauthorized", "Sign in first.");
    const { userId } = await verifyAccessToken(key, header.slice(7));
    const user = await getUser(db, userId);
    if (!user) throw new HttpError(401, "unauthorized", "Sign in again.");
    return { user };
  });
}
