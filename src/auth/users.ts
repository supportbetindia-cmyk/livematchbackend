import { tx, type Db } from "../db.ts";
import type { Channel } from "./identifiers.ts";
import type { SocialProfile } from "./social.ts";

export type User = { id: string; email: string | null; phone: string | null; name: string | null; avatarUrl: string | null; createdAt: Date };

const COLUMNS = `id, email, phone, name, avatar_url AS "avatarUrl", created_at AS "createdAt"`;

// Finds the account for a just-verified email/phone, creating it on first sign-in.
// The column comes from this fixed map, never from user input.
const UPSERT_PHONE = `INSERT INTO users (phone, phone_verified_at) VALUES ($1, now())
        ON CONFLICT (phone) DO UPDATE SET phone_verified_at = coalesce(users.phone_verified_at, now()), updated_at = now()
        RETURNING ${COLUMNS}`;
const UPSERT: Record<Channel, string> = {
  email: `INSERT INTO users (email, email_verified_at) VALUES ($1, now())
          ON CONFLICT (email) DO UPDATE SET email_verified_at = coalesce(users.email_verified_at, now()), updated_at = now()
          RETURNING ${COLUMNS}`,
  sms: UPSERT_PHONE,
  whatsapp: UPSERT_PHONE, // same number by SMS or WhatsApp = same account
};

export async function upsertVerifiedUser(db: Db, channel: Channel, identifier: string): Promise<User> {
  return (await db.query<User>(UPSERT[channel], [identifier])).rows[0];
}

// The account behind a verified Google / Facebook / Apple sign-in:
// 1. already linked to this provider account -> that user;
// 2. else, a provider-VERIFIED email that already has an account -> link to it (same person);
// 3. else a new user. Unverified emails (Facebook) are kept on the link only, never used to join accounts.
export async function findOrCreateSocialUser(db: Db, p: SocialProfile): Promise<User> {
  return tx(db, async (client) => {
    // Serializes simultaneous first sign-ins of the same provider account, so it can't become two users.
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${p.provider}:${p.subject}`]);

    const linked = await client.query<{ user_id: string }>(
      "SELECT user_id FROM user_identities WHERE provider = $1 AND provider_user_id = $2",
      [p.provider, p.subject],
    );
    let userId = linked.rows[0]?.user_id;

    if (!userId) {
      const verifiedEmail = p.emailVerified && p.email ? p.email.toLowerCase() : null;
      if (verifiedEmail) {
        userId = (await client.query<{ id: string }>("SELECT id FROM users WHERE email = $1", [verifiedEmail])).rows[0]?.id;
      }
      userId ??= (
        await client.query<{ id: string }>(
          `INSERT INTO users (email, email_verified_at, name, avatar_url)
           VALUES ($1::text, CASE WHEN $1::text IS NULL THEN NULL ELSE now() END, $2, $3) RETURNING id`,
          [verifiedEmail, p.name, p.avatarUrl],
        )
      ).rows[0].id;
      await client.query(
        "INSERT INTO user_identities (provider, provider_user_id, user_id, email) VALUES ($1, $2, $3, $4)",
        [p.provider, p.subject, userId, p.email],
      );
    }

    // Fill in a missing name/photo from the provider; never overwrite what the account already has.
    const { rows } = await client.query<User>(
      `UPDATE users SET name = coalesce(name, $2), avatar_url = coalesce(avatar_url, $3), updated_at = now()
        WHERE id = $1 RETURNING ${COLUMNS}`,
      [userId, p.name, p.avatarUrl],
    );
    return rows[0];
  });
}

export async function getUser(db: Db, id: string): Promise<User | undefined> {
  return (await db.query<User>(`SELECT ${COLUMNS} FROM users WHERE id = $1`, [id])).rows[0];
}
