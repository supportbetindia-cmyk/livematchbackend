import type { CountryCode } from "libphonenumber-js";

export type Config = {
  port: number;
  databaseUrl: string;
  dbPoolMax: number;
  jwtSecret: string;
  otpSecret: string;
  corsOrigins: string[];
  defaultCountry: CountryCode;
  otpDelivery: "console";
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

  // Only console delivery exists until the email/SMS providers are added.
  const otpDelivery = env.OTP_DELIVERY ?? "console";
  if (otpDelivery !== "console") throw new Error(`Unsupported OTP_DELIVERY "${otpDelivery}"`);

  return {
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
