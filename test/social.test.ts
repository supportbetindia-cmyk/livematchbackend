import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTPayload } from "jose";
import { buildApp } from "../src/app.ts";
import { startTestDb, testConfig } from "./setup.ts";
import { createVerifiers, type SocialProfile, type Verifiers } from "../src/auth/social.ts";
import { upsertVerifiedUser } from "../src/auth/users.ts";
import type { Db } from "../src/db.ts";
import { HttpError } from "../src/errors.ts";

const { publicKey, privateKey } = await generateKeyPair("RS256");
const keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" }] });
const sign = (claims: JWTPayload, { iss = "https://accounts.google.com", aud = "our-client", exp = "5m" as string | number } = {}) =>
  new SignJWT(claims).setProtectedHeader({ alg: "RS256", kid: "k1" }).setIssuer(iss).setAudience(aud).setIssuedAt().setExpirationTime(exp).sign(privateKey);

const fakeFacebook: typeof fetch = async (input) => {
  const url = new URL(String(input));
  const token = url.searchParams.get(url.pathname === "/debug_token" ? "input_token" : "access_token");
  const body =
    url.pathname === "/debug_token"
      ? { data: { is_valid: token !== "fb-expired", app_id: token === "fb-other-app" ? "999" : "123", user_id: "55" } }
      : { id: token === "fb-wrong-user" ? "66" : "55", name: "Fb Fan", email: "fan@example.com", picture: { data: { url: "https://img/fb.jpg" } } };
  return new Response(JSON.stringify(body));
};

const verifiers = createVerifiers(
  { googleClientIds: ["our-client"], appleAudiences: ["co.livematch.app"], facebookAppId: "123", facebookAppSecret: "secret" },
  { keys: { google: keys, apple: keys, facebook: keys }, fetchImpl: fakeFacebook },
);
const rejects = (p: Promise<unknown>, code: string) => assert.rejects(p, (e: { code?: string }) => e.code === code);

test("Google: accepts our app's token, rejects other apps, wrong issuers and expired tokens", async () => {
  const ok = await verifiers.google({ idToken: await sign({ sub: "g1", email: "Fan@Example.com", email_verified: true, name: "Fan", picture: "https://img/g.jpg" }) });
  assert.deepEqual(ok, { provider: "google", subject: "g1", email: "Fan@Example.com", emailVerified: true, name: "Fan", avatarUrl: "https://img/g.jpg" });

  await rejects(verifiers.google({ idToken: await sign({ sub: "g1" }, { aud: "someone-elses-app" }) }), "social_token_invalid");
  await rejects(verifiers.google({ idToken: await sign({ sub: "g1" }, { iss: "https://evil.example" }) }), "social_token_invalid");
  await rejects(verifiers.google({ idToken: await sign({ sub: "g1" }, { exp: Math.floor(Date.now() / 1000) - 60 }) }), "social_token_invalid");
  await rejects(verifiers.google({ idToken: "not-a-jwt" }), "social_token_invalid");
  await rejects(verifiers.google({}), "social_token_invalid");
});

test("Apple: string booleans, name comes from the app", async () => {
  const p = await verifiers.apple({
    idToken: await sign({ sub: "a1", email: "x@privaterelay.appleid.com", email_verified: "true" }, { iss: "https://appleid.apple.com", aud: "co.livematch.app" }),
    name: "Apple Fan",
  });
  assert.equal(p.emailVerified, true);
  assert.equal(p.name, "Apple Fan");
  await rejects(verifiers.apple({ idToken: await sign({ sub: "a1" }, { iss: "https://appleid.apple.com", aud: "other.bundle" }) }), "social_token_invalid");
});

test("Facebook: access token must belong to our app and match the profile; emails never count as verified", async () => {
  const p = await verifiers.facebook({ accessToken: "fb-ok" });
  assert.deepEqual(p, { provider: "facebook", subject: "55", email: "fan@example.com", emailVerified: false, name: "Fb Fan", avatarUrl: "https://img/fb.jpg" });
  await rejects(verifiers.facebook({ accessToken: "fb-other-app" }), "social_token_invalid");
  await rejects(verifiers.facebook({ accessToken: "fb-expired" }), "social_token_invalid");
  await rejects(verifiers.facebook({ accessToken: "fb-wrong-user" }), "social_token_invalid");

  const limited = await verifiers.facebook({ idToken: await sign({ sub: "55", name: "Fb Fan" }, { iss: "https://www.facebook.com", aud: "123" }) });
  assert.equal(limited.subject, "55");
  assert.equal(limited.emailVerified, false);
});

test("a provider without ids answers 503 not set up", async () => {
  const off = createVerifiers({});
  await rejects(off.google({ idToken: "x" }), "social_not_configured");
  await rejects(off.facebook({ accessToken: "x" }), "social_not_configured");
  await rejects(off.apple({ idToken: "x" }), "social_not_configured");
});

const PORT = 54339;
const config = testConfig(PORT);
const fake = (provider: SocialProfile["provider"]) => async (body: { idToken?: string; accessToken?: string; name?: string }) => {
  const token = body.idToken ?? body.accessToken ?? "";
  if (token === "bad") throw new HttpError(401, "social_token_invalid", "Sign-in failed. Please try again.");
  return { provider, avatarUrl: null, name: body.name ?? null, email: null, emailVerified: false, ...JSON.parse(token) } as SocialProfile;
};
const fakes: Verifiers = { google: fake("google"), facebook: fake("facebook"), apple: fake("apple") };

let stopDb: () => Promise<void>;
let db: Db;
let app: Awaited<ReturnType<typeof buildApp>>;

before(async () => {
  ({ db, stop: stopDb } = await startTestDb(PORT));
  app = await buildApp({ config, db, logger: false, verifiers: fakes });
});
after(async () => {
  await app.close();
  await stopDb();
});

let ip = 0;
const signIn = async (provider: string, profile: object, extra: object = {}) => {
  const res = await app.inject({ method: "POST", url: `/v1/auth/${provider}`, payload: { idToken: JSON.stringify(profile), ...extra }, remoteAddress: `10.1.0.${++ip}` });
  assert.equal(res.statusCode, 200, res.body);
  return res.json();
};

test("first sign-in creates the account; signing in again returns the same one", async () => {
  const first = await signIn("google", { subject: "g-100", email: "new@example.com", emailVerified: true, name: "New Fan", avatarUrl: "https://img/a.jpg" });
  assert.equal(first.user.email, "new@example.com");
  assert.equal(first.user.avatarUrl, "https://img/a.jpg");
  assert.ok(first.accessToken && first.refreshToken);

  const again = await signIn("google", { subject: "g-100", email: "new@example.com", emailVerified: true });
  assert.equal(again.user.id, first.user.id);

  const me = await app.inject({ method: "GET", url: "/v1/auth/me", headers: { authorization: `Bearer ${again.accessToken}` } });
  assert.equal(me.json().user.name, "New Fan");
});

test("a provider-verified email joins the existing account; a Facebook email does not", async () => {
  const existing = await upsertVerifiedUser(db, "email", "shared@example.com");

  const google = await signIn("google", { subject: "g-200", email: "Shared@Example.com", emailVerified: true });
  assert.equal(google.user.id, existing.id);

  const facebook = await signIn("facebook", { subject: "fb-200", email: "shared@example.com", emailVerified: false, name: "Fb" });
  assert.notEqual(facebook.user.id, existing.id);
  assert.equal(facebook.user.email, null);
});

test("Apple's name is kept from the first sign-in; later sign-ins without it don't erase it", async () => {
  const first = await signIn("apple", { subject: "a-300" }, { name: "Apple Fan" });
  assert.equal(first.user.name, "Apple Fan");
  const later = await signIn("apple", { subject: "a-300" });
  assert.equal(later.user.id, first.user.id);
  assert.equal(later.user.name, "Apple Fan");
});

test("a rejected provider token is a 401 and creates nothing", async () => {
  const before = (await db.query("SELECT count(*)::int AS n FROM users")).rows[0].n;
  const res = await app.inject({ method: "POST", url: "/v1/auth/google", payload: { idToken: "bad" }, remoteAddress: "10.1.0.250" });
  assert.equal(res.statusCode, 401);
  assert.equal(res.json().error.code, "social_token_invalid");
  assert.equal((await db.query("SELECT count(*)::int AS n FROM users")).rows[0].n, before);
});
