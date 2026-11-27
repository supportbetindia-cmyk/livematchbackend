import { createHash, randomBytes } from "node:crypto";
import { jwtVerify, SignJWT } from "jose";
import type { Db } from "../db.ts";
import { HttpError } from "../errors.ts";

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
const SESSION_TTL_DAYS = 60; // sliding: every refresh pushes it out again, so active users stay signed in
const ISSUER = "api.livematch.co";
const AUDIENCE = "livescore";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Tokens = { accessToken: string; refreshToken: string; expiresIn: number };
export type ClientMeta = { ip: string; userAgent?: string };

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const newSecret = () => randomBytes(32).toString("base64url");
const unauthorized = (code: string, message: string) => new HttpError(401, code, message);

export const signingKey = (secret: string) => new TextEncoder().encode(secret);

// Access token: short-lived JWT sent with every request. Refresh token: "<sessionId>.<secret>",
// where only sha256(secret) is stored.
async function issue(key: Uint8Array, userId: string, sessionId: string, secret: string): Promise<Tokens> {
  const accessToken = await new SignJWT({ sid: sessionId })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TOKEN_TTL_SECONDS}s`)
    .sign(key);
  return { accessToken, refreshToken: `${sessionId}.${secret}`, expiresIn: ACCESS_TOKEN_TTL_SECONDS };
}

function parseRefreshToken(token: string): [sessionId: string, secret: string] | null {
  const [sessionId, secret, ...rest] = token.split(".");
  return rest.length === 0 && sessionId && secret && UUID.test(sessionId) ? [sessionId, secret] : null;
}

export async function createSession(db: Db, key: Uint8Array, userId: string, meta: ClientMeta): Promise<Tokens> {
  const secret = newSecret();
  const { rows: [session] } = await db.query<{ id: string }>(
    `INSERT INTO sessions (user_id, refresh_token_hash, user_agent, ip, expires_at)
     VALUES ($1, $2, $3, $4, now() + make_interval(days => $5)) RETURNING id`,
    [userId, sha256(secret), meta.userAgent ?? null, meta.ip, SESSION_TTL_DAYS],
  );
  return issue(key, userId, session.id, secret);
}

// Swaps a refresh token for a new pair (rotation). Each refresh token works once: presenting an
// already-used one means it was copied, so the whole session is revoked and that device must sign in again.
// Clients must therefore never run two refreshes at once — share one in-flight refresh.
export async function refreshSession(db: Db, key: Uint8Array, refreshToken: string, meta: ClientMeta): Promise<Tokens> {
  const parsed = parseRefreshToken(refreshToken);
  if (!parsed) throw unauthorized("session_invalid", "Sign in again.");
  const [sessionId, secret] = parsed;

  const { rows: [session] } = await db.query<{ user_id: string }>(
    "SELECT user_id FROM sessions WHERE id = $1 AND revoked_at IS NULL AND expires_at > now()",
    [sessionId],
  );
  if (!session) throw unauthorized("session_expired", "Your session has ended. Sign in again.");

  const next = newSecret();
  // Compare-and-swap on the current hash: a stale token (or the loser of a race) updates nothing.
  const { rowCount } = await db.query(
    `UPDATE sessions
        SET refresh_token_hash = $3, last_used_at = now(), ip = $4, user_agent = coalesce($5, user_agent),
            expires_at = now() + make_interval(days => $6)
      WHERE id = $1 AND refresh_token_hash = $2 AND revoked_at IS NULL`,
    [sessionId, sha256(secret), sha256(next), meta.ip, meta.userAgent ?? null, SESSION_TTL_DAYS],
  );
  if (rowCount !== 1) {
    await db.query("UPDATE sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL", [sessionId]);
    throw unauthorized("session_revoked", "This session was ended for security. Sign in again.");
  }
  return issue(key, session.user_id, sessionId, next);
}

// Logout. Only the current refresh token can end its session; anything else is a no-op.
export async function revokeSession(db: Db, refreshToken: string) {
  const parsed = parseRefreshToken(refreshToken);
  if (!parsed) return;
  await db.query(
    "UPDATE sessions SET revoked_at = now() WHERE id = $1 AND refresh_token_hash = $2 AND revoked_at IS NULL",
    [parsed[0], sha256(parsed[1])],
  );
}

// Stateless check (no DB hit): an access token from a revoked session keeps working until it expires,
// at most ACCESS_TOKEN_TTL_SECONDS later.
export async function verifyAccessToken(key: Uint8Array, token: string) {
  try {
    const { payload } = await jwtVerify(token, key, { issuer: ISSUER, audience: AUDIENCE, algorithms: ["HS256"] });
    if (typeof payload.sub !== "string" || typeof payload.sid !== "string") throw new Error("missing claims");
    return { userId: payload.sub, sessionId: payload.sid };
  } catch {
    throw unauthorized("token_invalid", "Your session has expired.");
  }
}
