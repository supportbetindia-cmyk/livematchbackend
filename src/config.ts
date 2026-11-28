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

  return {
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
