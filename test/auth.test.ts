import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { buildApp } from "../src/app.ts";
import { startTestDb, testConfig } from "./setup.ts";
import type { Db } from "../src/db.ts";

const PORT = 54329;
const config = testConfig(PORT);

const sent: { channel: string; to: string; code: string }[] = [];
let stopDb: () => Promise<void>;
let db: Db;
let app: Awaited<ReturnType<typeof buildApp>>;

before(async () => {
  ({ db, stop: stopDb } = await startTestDb(PORT));
  app = await buildApp({ config, db, logger: false, send: async (channel, to, code) => void sent.push({ channel, to, code }) });
});

after(async () => {
  await app.close();
  await stopDb();
});

const client = (ip: string) => ({
  post: (url: string, payload: object) => app.inject({ method: "POST", url, payload, remoteAddress: ip }),
  me: (token?: string) =>
    app.inject({ method: "GET", url: "/v1/auth/me", remoteAddress: ip, headers: token ? { authorization: `Bearer ${token}` } : {} }),
});
const lastCode = () => sent.at(-1)!.code;
const wrongCode = () => (lastCode() === "000000" ? "000001" : "000000");

async function signIn(ip: string, channel: string, identifier: string) {
  const c = client(ip);
  const req = await c.post("/v1/auth/otp/request", { channel, identifier });
  assert.equal(req.statusCode, 202, req.body);
  const res = await c.post("/v1/auth/otp/verify", { channel, identifier, code: lastCode() });
  assert.equal(res.statusCode, 200, res.body);
  return res.json();
}

test("email sign-in: normalizes, enforces cooldown, rejects wrong and reused codes", async () => {
  const c = client("10.0.0.1");
  assert.equal((await c.post("/v1/auth/otp/request", { channel: "email", identifier: "not-an-email" })).statusCode, 400);

  const req = await c.post("/v1/auth/otp/request", { channel: "email", identifier: "  Fan@Example.COM " });
  assert.equal(req.statusCode, 202, req.body);
  assert.equal(sent.at(-1)!.to, "fan@example.com");

  const again = await c.post("/v1/auth/otp/request", { channel: "email", identifier: "fan@example.com" });
  assert.equal(again.statusCode, 429);
  assert.equal(again.json().error.code, "otp_cooldown");

  const wrong = await c.post("/v1/auth/otp/verify", { channel: "email", identifier: "fan@example.com", code: wrongCode() });
  assert.equal(wrong.json().error.code, "otp_incorrect");

  const ok = await c.post("/v1/auth/otp/verify", { channel: "email", identifier: "FAN@example.com", code: lastCode() });
  assert.equal(ok.statusCode, 200, ok.body);
  const body = ok.json();
  assert.equal(body.user.email, "fan@example.com");
  assert.ok(body.accessToken && body.refreshToken);

  const reused = await c.post("/v1/auth/otp/verify", { channel: "email", identifier: "fan@example.com", code: lastCode() });
  assert.equal(reused.json().error.code, "otp_invalid");

  const me = await c.me(body.accessToken);
  assert.equal(me.statusCode, 200, me.body);
  assert.equal(me.json().user.email, "fan@example.com");
  assert.equal((await c.me()).statusCode, 401);
  assert.equal((await c.me("not-a-token")).statusCode, 401);
});

test("phone sign-in normalizes to E.164; same account on next sign-in", async () => {
  const first = await signIn("10.0.0.2", "sms", "98765 43210");
  assert.equal(first.user.phone, "+919876543210");
  await db.query("UPDATE otp_challenges SET created_at = now() - interval '2 minutes' WHERE identifier = '+919876543210'");
  const second = await signIn("10.0.0.2", "sms", "+91 98765-43210");
  assert.equal(second.user.id, first.user.id);
});

test("refresh rotates; replaying an old refresh token revokes the session", async () => {
  const c = client("10.0.0.3");
  const { refreshToken: first } = await signIn("10.0.0.3", "email", "rotate@example.com");

  const r1 = await c.post("/v1/auth/refresh", { refreshToken: first });
  assert.equal(r1.statusCode, 200, r1.body);
  const second = r1.json().refreshToken;
  assert.notEqual(second, first);

  const replay = await c.post("/v1/auth/refresh", { refreshToken: first });
  assert.equal(replay.statusCode, 401);
  assert.equal(replay.json().error.code, "session_revoked");

  assert.equal((await c.post("/v1/auth/refresh", { refreshToken: second })).statusCode, 401);
});

test("logout ends the session", async () => {
  const c = client("10.0.0.4");
  const { refreshToken } = await signIn("10.0.0.4", "email", "logout@example.com");
  assert.equal((await c.post("/v1/auth/logout", { refreshToken })).statusCode, 204);
  assert.equal((await c.post("/v1/auth/refresh", { refreshToken })).statusCode, 401);
});

test("a code locks after 5 wrong attempts", async () => {
  const c = client("10.0.0.5");
  await c.post("/v1/auth/otp/request", { channel: "email", identifier: "lock@example.com" });
  const good = lastCode();
  for (let i = 1; i <= 4; i++) {
    const r = await c.post("/v1/auth/otp/verify", { channel: "email", identifier: "lock@example.com", code: wrongCode() });
    assert.equal(r.json().error.code, "otp_incorrect");
  }
  const fifth = await c.post("/v1/auth/otp/verify", { channel: "email", identifier: "lock@example.com", code: wrongCode() });
  assert.equal(fifth.json().error.code, "otp_locked");
  const afterLock = await c.post("/v1/auth/otp/verify", { channel: "email", identifier: "lock@example.com", code: good });
  assert.equal(afterLock.json().error.code, "otp_invalid");
});

test("WhatsApp sign-in: phone normalized, and the same number by SMS is the same account", async () => {
  const viaWhatsApp = await signIn("10.0.0.6", "whatsapp", "98765 11111");
  assert.equal(viaWhatsApp.user.phone, "+919876511111");
  assert.equal(sent.at(-1)!.channel, "whatsapp");
  await db.query("UPDATE otp_challenges SET created_at = now() - interval '2 minutes' WHERE identifier = '+919876511111'");
  const viaSms = await signIn("10.0.0.6", "sms", "+91 98765 11111");
  assert.equal(viaSms.user.id, viaWhatsApp.user.id);
});

test("deleting the account signs out everywhere and removes the user", async () => {
  const first = await signIn("10.0.0.7", "whatsapp", "98765 22222");
  await db.query("UPDATE otp_challenges SET created_at = now() - interval '2 minutes' WHERE identifier = '+919876522222'");
  const second = await signIn("10.0.0.7", "whatsapp", "98765 22222");
  const c = client("10.0.0.7");

  const del = await app.inject({ method: "DELETE", url: "/v1/auth/me", remoteAddress: "10.0.0.7", headers: { authorization: `Bearer ${first.accessToken}` } });
  assert.equal(del.statusCode, 204);
  assert.equal((await c.me(first.accessToken)).statusCode, 401);
  assert.equal((await c.post("/v1/auth/refresh", { refreshToken: second.refreshToken })).statusCode, 401);
  const left = await db.query("SELECT count(*)::int AS n FROM users WHERE phone = '+919876522222'");
  assert.equal(left.rows[0].n, 0);
  const codes = await db.query("SELECT count(*)::int AS n FROM otp_challenges WHERE identifier = '+919876522222'");
  assert.equal(codes.rows[0].n, 0);
  assert.equal((await app.inject({ method: "DELETE", url: "/v1/auth/me", remoteAddress: "10.0.0.7" })).statusCode, 401);
});

test("with Turnstile on, a code request without the check is refused before anything is sent", async () => {
  const guarded = await buildApp({ config: { ...config, turnstileSecret: "test-secret" }, db, logger: false, send: async (channel, to, code) => void sent.push({ channel, to, code }) });
  const before = sent.length;
  const res = await guarded.inject({ method: "POST", url: "/v1/auth/otp/request", payload: { channel: "whatsapp", identifier: "+919000000001" }, remoteAddress: "10.0.9.9" });
  await guarded.close();
  assert.equal(res.statusCode, 400);
  assert.equal(res.json().error.code, "captcha_required");
  assert.equal(sent.length, before);
});
