import type { CountryCode } from "libphonenumber-js";
import type { WhatsAppConfig } from "./auth/senders.ts";
import type { SocialConfig } from "./auth/social.ts";

export type Config = {
  social?: SocialConfig; // Google / Facebook / Apple sign-in; each provider stays off until its ids are set
  whatsapp?: WhatsAppConfig; // WhatsApp code delivery via CPXBOAT; off (codes only logged) until the key is set
  port: number;
  databaseUrl: string;
  dbPoolMax: number;
  jwtSecret: string;
  otpSecret: string;
  corsOrigins: string[];
  defaultCountry: CountryCode;
  otpDelivery: "console";
  internalApiKey?: string; // our own website servers send it in x-internal-key to skip the per-IP rate limit
};

// Read and validate all settings once at startup, so a bad deploy fails immediately
// instead of on the first login.
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const required = (name: string) => {
    const value = env[name]?.trim();
    if (!value) throw new Error(`Missing required env var ${name}`);
    return value;
  };
  const secret = (name: string) => {
    const value = required(name);
    if (value.length < 32) throw new Error(`${name} must be at least 32 characters (use: openssl rand -hex 32)`);
    return value;
  };

  const jwtSecret = secret("JWT_SECRET");
  const otpSecret = secret("OTP_SECRET");
  if (jwtSecret === otpSecret) throw new Error("JWT_SECRET and OTP_SECRET must be different");

  // Cricket data. provider.ts reads the token from process.env itself; checked here only so a misconfigured
  // deploy fails at startup instead of on the first request.
  required("SPORTMONKS_API_TOKEN");

  // Only console delivery exists until the email/SMS providers are added.
  const otpDelivery = env.OTP_DELIVERY ?? "console";
  if (otpDelivery !== "console") throw new Error(`Unsupported OTP_DELIVERY "${otpDelivery}"`);

  // Optional. A website server sends all its visitors' requests from one IP, which the per-IP limit would throttle.
  const internalApiKey = env.INTERNAL_API_KEY?.trim() ? secret("INTERNAL_API_KEY") : undefined;

  // Social sign-in (all optional): a provider's endpoint answers 503 "not set up" until its ids are here.
  const list = (name: string) => (env[name] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const facebookAppId = env.FACEBOOK_APP_ID?.trim() || undefined;
  const facebookAppSecret = env.FACEBOOK_APP_SECRET?.trim() || undefined;
  if (!facebookAppId !== !facebookAppSecret) throw new Error("Set both FACEBOOK_APP_ID and FACEBOOK_APP_SECRET, or neither");

  // WhatsApp codes via CPXBOAT (optional): the API key and the approved Authentication template's name.
  const cpxboatKey = env.CPXBOAT_API_KEY?.trim();
  const whatsapp = cpxboatKey
    ? {
        apiKey: cpxboatKey,
        template: required("CPXBOAT_WHATSAPP_TEMPLATE"),
        language: env.CPXBOAT_WHATSAPP_LANGUAGE?.trim() || "en",
        sender: env.CPXBOAT_SENDER_NUMBER?.trim() || undefined,
      }
    : undefined;

  return {
    whatsapp,
    social: { googleClientIds: list("GOOGLE_CLIENT_IDS"), appleAudiences: list("APPLE_AUDIENCES"), facebookAppId, facebookAppSecret },
    internalApiKey,
    port: Number(env.PORT ?? 3000),
    databaseUrl: required("DATABASE_URL"),
    dbPoolMax: Number(env.DB_POOL_MAX ?? 10),
    jwtSecret,
    otpSecret,
    corsOrigins: required("CORS_ORIGINS").split(",").map((o) => o.trim()).filter(Boolean),
    defaultCountry: (env.DEFAULT_COUNTRY ?? "IN") as CountryCode,
    otpDelivery,
  };
}
