import { createHmac } from "node:crypto";
import { createRemoteJWKSet, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from "jose";
import { HttpError } from "../errors.ts";

export type Provider = "google" | "facebook" | "apple";

export type SocialProfile = {
  provider: Provider;
  subject: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
  avatarUrl: string | null;
};

export type SocialBody = { idToken?: string; accessToken?: string; name?: string };
export type Verifiers = Record<Provider, (body: SocialBody) => Promise<SocialProfile>>;

export type SocialConfig = {
  googleClientIds?: string[];
  appleAudiences?: string[];
  facebookAppId?: string;
  facebookAppSecret?: string;
};

const invalid = () => new HttpError(401, "social_token_invalid", "Sign-in failed. Please try again.");
const notConfigured = (name: string) => new HttpError(503, "social_not_configured", `${name} sign-in isn't set up yet.`);
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const isTrue = (v: unknown) => v === true || v === "true";

export async function verifyIdToken(token: string, keys: JWTVerifyGetKey, issuer: string[], audience: string[]): Promise<JWTPayload & { sub: string }> {
  try {
    const { payload } = await jwtVerify(token, keys, { issuer, audience, algorithms: ["RS256"] });
    if (!text(payload.sub)) throw new Error("missing sub");
    return payload as JWTPayload & { sub: string };
  } catch {
    throw invalid();
  }
}

type Keys = Partial<Record<"google" | "apple" | "facebook", JWTVerifyGetKey>>;

export function createVerifiers(config: SocialConfig, { keys = {}, fetchImpl = fetch }: { keys?: Keys; fetchImpl?: typeof fetch } = {}): Verifiers {
  const google = keys.google ?? createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));
  const apple = keys.apple ?? createRemoteJWKSet(new URL("https://appleid.apple.com/auth/keys"));
  const facebook = keys.facebook ?? createRemoteJWKSet(new URL("https://limited.facebook.com/.well-known/oauth/openid/jwks/"));

  const getJson = async (url: string) => {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(10_000) });
    return (await res.json().catch(() => ({}))) as Record<string, any>;
  };

  return {
    async google({ idToken }) {
      if (!config.googleClientIds?.length) throw notConfigured("Google");
      if (!idToken) throw invalid();
      const p = await verifyIdToken(idToken, google, ["https://accounts.google.com", "accounts.google.com"], config.googleClientIds);
      return { provider: "google", subject: p.sub, email: text(p.email), emailVerified: isTrue(p.email_verified), name: text(p.name), avatarUrl: text(p.picture) };
    },

    async apple({ idToken, name }) {
      if (!config.appleAudiences?.length) throw notConfigured("Apple");
      if (!idToken) throw invalid();
      const p = await verifyIdToken(idToken, apple, ["https://appleid.apple.com"], config.appleAudiences);
      return { provider: "apple", subject: p.sub, email: text(p.email), emailVerified: isTrue(p.email_verified), name: text(name), avatarUrl: null };
    },

    async facebook({ idToken, accessToken }) {
      const appId = config.facebookAppId;
      if (!appId || !config.facebookAppSecret) throw notConfigured("Facebook");

      if (idToken) {
        const p = await verifyIdToken(idToken, facebook, ["https://www.facebook.com", "https://limited.facebook.com"], [appId]);
        return { provider: "facebook", subject: p.sub, email: text(p.email), emailVerified: false, name: text(p.name), avatarUrl: text(p.picture) };
      }
      if (!accessToken) throw invalid();

      const q = (params: Record<string, string>) => new URLSearchParams(params).toString();
      const debug = await getJson(`https://graph.facebook.com/debug_token?${q({ input_token: accessToken, access_token: `${appId}|${config.facebookAppSecret}` })}`);
      if (!debug.data?.is_valid || String(debug.data.app_id) !== appId || !debug.data.user_id) throw invalid();

      const proof = createHmac("sha256", config.facebookAppSecret).update(accessToken).digest("hex");
      const me = await getJson(`https://graph.facebook.com/me?${q({ fields: "id,name,email,picture.type(large)", access_token: accessToken, appsecret_proof: proof })}`);
      if (String(me.id) !== String(debug.data.user_id)) throw invalid();
      return { provider: "facebook", subject: String(me.id), email: text(me.email), emailVerified: false, name: text(me.name), avatarUrl: text(me.picture?.data?.url) };
    },
  };
}
