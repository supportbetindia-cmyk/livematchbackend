import type { FastifyRequest } from "fastify";
import { HttpError } from "../errors.ts";
import { signingKey, verifyAccessToken } from "./tokens.ts";

// For routes that work signed out but know the user when a token is sent. An invalid token is still an error,
// so an expired session gets refreshed instead of silently acting anonymous.
export function viewerOf(jwtSecret: string) {
  const key = signingKey(jwtSecret);
  const viewer = async (req: FastifyRequest): Promise<string | undefined> => {
    const header = req.headers.authorization;
    if (!header) return undefined;
    if (!header.startsWith("Bearer ")) throw new HttpError(401, "unauthorized", "Sign in first.");
    return (await verifyAccessToken(key, header.slice(7))).userId;
  };
  const signedIn = async (req: FastifyRequest, message = "Sign in first.") => {
    const id = await viewer(req);
    if (!id) throw new HttpError(401, "unauthorized", message);
    return id;
  };
  return { viewer, signedIn };
}
