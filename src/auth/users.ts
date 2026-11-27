import type { Db } from "../db.ts";
import type { Channel } from "./identifiers.ts";

export type User = { id: string; email: string | null; phone: string | null; name: string | null; createdAt: Date };

const COLUMNS = `id, email, phone, name, created_at AS "createdAt"`;

// Finds the account for a just-verified email/phone, creating it on first sign-in.
// The column comes from this fixed map, never from user input.
const UPSERT: Record<Channel, string> = {
  email: `INSERT INTO users (email, email_verified_at) VALUES ($1, now())
          ON CONFLICT (email) DO UPDATE SET email_verified_at = coalesce(users.email_verified_at, now()), updated_at = now()
          RETURNING ${COLUMNS}`,
  sms: `INSERT INTO users (phone, phone_verified_at) VALUES ($1, now())
        ON CONFLICT (phone) DO UPDATE SET phone_verified_at = coalesce(users.phone_verified_at, now()), updated_at = now()
        RETURNING ${COLUMNS}`,
};

export async function upsertVerifiedUser(db: Db, channel: Channel, identifier: string): Promise<User> {
  return (await db.query<User>(UPSERT[channel], [identifier])).rows[0];
}

export async function getUser(db: Db, id: string): Promise<User | undefined> {
  return (await db.query<User>(`SELECT ${COLUMNS} FROM users WHERE id = $1`, [id])).rows[0];
}
