import type { FastifyRequest } from "fastify";
import { HttpError } from "../errors.ts";
import { signingKey, verifyAccessToken } from "./tokens.ts";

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
