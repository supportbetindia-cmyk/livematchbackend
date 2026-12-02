import { createHash } from "node:crypto";

export type CloudinaryConfig = { cloudName: string; apiKey: string; apiSecret: string };

export const FOLDER = "livematch";

export function signUpload(c: CloudinaryConfig, now = Date.now()) {
  const timestamp = Math.floor(now / 1000);
  const signature = createHash("sha1").update(`colors=true&folder=${FOLDER}&timestamp=${timestamp}${c.apiSecret}`).digest("hex");
  return { cloudName: c.cloudName, apiKey: c.apiKey, folder: FOLDER, colors: true, timestamp, signature };
}
