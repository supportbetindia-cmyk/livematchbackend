import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { tx, type Db } from "../db.ts";
import { HttpError } from "../errors.ts";
import type { Channel } from "./identifiers.ts";

export const OTP_TTL_SECONDS = 5 * 60;
export const RESEND_COOLDOWN_SECONDS = 60;
const MAX_ATTEMPTS = 5;
const MAX_SENDS_PER_IDENTIFIER_PER_HOUR = 5;
const MAX_SENDS_PER_IP_PER_HOUR = 20;

export type SendOtp = (channel: Channel, to: string, code: string) => Promise<void>;

// The code is bound to its channel + identifier, so a code for one address can't be used for another.
const hashCode = (secret: string, channel: Channel, identifier: string, code: string) =>
  createHmac("sha256", secret).update(`${channel}:${identifier}:${code}`).digest("hex");

const sameHex = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));

// Creates a new 6-digit code and sends it. Throws 429 when the identifier or IP is over its limits.
// ponytail: limits are read-then-insert, so two simultaneous requests can both slip past the cooldown;
// harmless here (one extra code), use an advisory lock per identifier if that ever matters.
export async function requestOtp(db: Db, otpSecret: string, send: SendOtp, channel: Channel, identifier: string, ip: string) {
  const { rows: [usage] } = await db.query<{ per_identifier: number; per_ip: number; since_last: number | null }>(
    `SELECT count(*) FILTER (WHERE identifier = $1)::int AS per_identifier,
            count(*) FILTER (WHERE ip = $2)::int        AS per_ip,
            extract(epoch FROM now() - max(created_at) FILTER (WHERE identifier = $1))::int AS since_last
       FROM otp_challenges
      WHERE created_at > now() - interval '1 hour' AND (identifier = $1 OR ip = $2)`,
    [identifier, ip],
  );
  if (usage.since_last !== null && usage.since_last < RESEND_COOLDOWN_SECONDS) {
    const wait = RESEND_COOLDOWN_SECONDS - usage.since_last;
    throw new HttpError(429, "otp_cooldown", `Wait ${wait}s before requesting another code.`, wait);
  }
  if (usage.per_identifier >= MAX_SENDS_PER_IDENTIFIER_PER_HOUR || usage.per_ip >= MAX_SENDS_PER_IP_PER_HOUR) {
    throw new HttpError(429, "otp_rate_limited", "Too many codes requested. Try again later.", 3600);
  }

  const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
  await tx(db, async (client) => {
    // A new code replaces any earlier one for this identifier.
    await client.query("UPDATE otp_challenges SET consumed_at = now() WHERE identifier = $1 AND consumed_at IS NULL", [identifier]);
    await client.query(
      `INSERT INTO otp_challenges (channel, identifier, code_hash, expires_at, ip)
       VALUES ($1, $2, $3, now() + make_interval(secs => $4), $5)`,
      [channel, identifier, hashCode(otpSecret, channel, identifier, code), OTP_TTL_SECONDS, ip],
    );
  });
  await send(channel, identifier, code);
}

// Checks a code. A correct code is used up; every wrong guess counts, and the code locks after MAX_ATTEMPTS.
export async function verifyOtp(db: Db, otpSecret: string, channel: Channel, identifier: string, code: string) {
  // The transaction returns an outcome instead of throwing, so a wrong guess's attempt count is committed.
  const outcome = await tx(db, async (client) => {
    const { rows: [challenge] } = await client.query<{ id: string; code_hash: string; attempts: number }>(
      `SELECT id, code_hash, attempts FROM otp_challenges
        WHERE channel = $1 AND identifier = $2 AND consumed_at IS NULL AND expires_at > now()
        ORDER BY created_at DESC LIMIT 1
        FOR UPDATE`,
      [channel, identifier],
    );
    if (!challenge) return "missing";
    if (sameHex(challenge.code_hash, hashCode(otpSecret, channel, identifier, code))) {
      await client.query("UPDATE otp_challenges SET consumed_at = now() WHERE id = $1", [challenge.id]);
      return "ok";
    }
    const attempts = challenge.attempts + 1;
    await client.query(
      "UPDATE otp_challenges SET attempts = $2::int, consumed_at = CASE WHEN $2::int >= $3::int THEN now() END WHERE id = $1",
      [challenge.id, attempts, MAX_ATTEMPTS],
    );
    return attempts >= MAX_ATTEMPTS ? "locked" : "wrong";
  });

  if (outcome === "missing") throw new HttpError(400, "otp_invalid", "This code is invalid or has expired. Request a new one.");
  if (outcome === "locked") throw new HttpError(400, "otp_locked", "Too many wrong attempts. Request a new code.");
  if (outcome === "wrong") throw new HttpError(400, "otp_incorrect", "Incorrect code.");
}
