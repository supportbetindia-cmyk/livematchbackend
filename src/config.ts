import type { CountryCode } from "libphonenumber-js";
import type { WhatsAppConfig } from "./auth/senders.ts";
import type { SocialConfig } from "./auth/social.ts";
import type { CloudinaryConfig } from "./content/cloudinary.ts";

export type Config = {
  social?: SocialConfig;
  whatsapp?: WhatsAppConfig;
  port: number;
  databaseUrl: string;
  dbPoolMax: number;
  jwtSecret: string;
  otpSecret: string;
  corsOrigins: string[];
  defaultCountry: CountryCode;
  otpDelivery: "console";
  internalApiKey?: string;
  cloudinary?: CloudinaryConfig;
  siteName?: string;
  turnstileSecret?: string;
  currentsApiKey?: string;
};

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

  required("SPORTMONKS_API_TOKEN");

  const otpDelivery = env.OTP_DELIVERY ?? "console";
  if (otpDelivery !== "console") throw new Error(`Unsupported OTP_DELIVERY "${otpDelivery}"`);

  const internalApiKey = env.INTERNAL_API_KEY?.trim() ? secret("INTERNAL_API_KEY") : undefined;

  const list = (name: string) => (env[name] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const facebookAppId = env.FACEBOOK_APP_ID?.trim() || undefined;
  const facebookAppSecret = env.FACEBOOK_APP_SECRET?.trim() || undefined;
  if (!facebookAppId !== !facebookAppSecret) throw new Error("Set both FACEBOOK_APP_ID and FACEBOOK_APP_SECRET, or neither");

  const cpxboatKey = env.CPXBOAT_API_KEY?.trim();
  const whatsapp = cpxboatKey
    ? {
        apiKey: cpxboatKey,
        template: required("CPXBOAT_WHATSAPP_TEMPLATE"),
        language: env.CPXBOAT_WHATSAPP_LANGUAGE?.trim() || "en",
        sender: env.CPXBOAT_SENDER_NUMBER?.trim() || undefined,
      }
    : undefined;

  const cloudName = env.CLOUDINARY_CLOUD_NAME?.trim();
  const cloudinary = cloudName
    ? { cloudName, apiKey: required("CLOUDINARY_API_KEY"), apiSecret: required("CLOUDINARY_API_SECRET") }
    : undefined;

  return {
    whatsapp,
    cloudinary,
    siteName: env.SITE_NAME?.trim() || undefined,
    turnstileSecret: env.TURNSTILE_SECRET?.trim() || undefined,
    currentsApiKey: env.CURRENTS_API_KEY?.trim() || undefined,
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
