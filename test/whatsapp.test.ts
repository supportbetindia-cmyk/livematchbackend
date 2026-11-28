import assert from "node:assert/strict";
import { test } from "node:test";
import type { FastifyBaseLogger } from "fastify";
import { createSender, type WhatsAppConfig } from "../src/auth/senders.ts";

const cfg: WhatsAppConfig = { apiKey: "test-key", template: "livematch_otp", language: "en" };

function setup(respond: () => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const logs: { level: string; obj: Record<string, unknown>; msg: string }[] = [];
  const log = {
    warn: (obj: Record<string, unknown>, msg: string) => logs.push({ level: "warn", obj, msg }),
    error: (obj: Record<string, unknown>, msg: string) => logs.push({ level: "error", obj, msg }),
  } as unknown as FastifyBaseLogger;
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return respond();
  }) as unknown as typeof fetch;
  return { send: createSender(log, cfg, fetchImpl), calls, logs };
}

test("sends the code through CPXBOAT in WhatsApp's authentication-template format", async () => {
  const { send, calls, logs } = setup(() => new Response("{}", { status: 200 }));
  await send("whatsapp", "+919876543210", "482913");

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://www.cpxboat.com/developer-api/v1/whatsapp/campaigns/send");
  assert.equal(calls[0].init.method, "POST");
  assert.equal((calls[0].init.headers as Record<string, string>)["x-api-key"], "test-key");
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), {
    phoneNumber: "919876543210",
    template: {
      name: "livematch_otp",
      language: { code: "en" },
      components: [
        { type: "body", parameters: [{ type: "text", text: "482913" }] },
        { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: "482913" }] },
      ],
    },
  });
  assert.equal(logs.length, 0); // a real send never writes the code to the log
});

test("an empty wallet or any refusal is a clean 503 for the user and a clear log line for the owner", async () => {
  const empty = setup(() => new Response(JSON.stringify({ message: "Insufficient wallet balance" }), { status: 402 }));
  await assert.rejects(empty.send("whatsapp", "+919876543210", "111111"), (e: { status?: number; code?: string; retryAfter?: number }) =>
    e.status === 503 && e.code === "otp_delivery_unavailable" && e.retryAfter === 60);
  assert.match(empty.logs[0].msg, /wallet is empty/);
  assert.equal(empty.logs[0].obj.message, "Insufficient wallet balance");
  assert.ok(!JSON.stringify(empty.logs).includes("111111"), "the code must not be logged");

  const refused = setup(() => new Response(JSON.stringify({ message: "Template not approved" }), { status: 400 }));
  await assert.rejects(refused.send("whatsapp", "+919876543210", "222222"), (e: { code?: string }) => e.code === "otp_delivery_unavailable");
  assert.match(refused.logs[0].msg, /refused/);

  const down = setup(() => Promise.reject(new Error("ECONNREFUSED")));
  await assert.rejects(down.send("whatsapp", "+919876543210", "333333"), (e: { code?: string }) => e.code === "otp_delivery_unavailable");
  assert.match(down.logs[0].msg, /unreachable/);
});

test("other channels, or WhatsApp without a key, only log the code", async () => {
  const { send, calls, logs } = setup(() => new Response("{}"));
  await send("email", "fan@example.com", "444444");
  assert.equal(calls.length, 0);
  assert.equal(logs[0].level, "warn");

  const logs2: unknown[] = [];
  const noKey = createSender({ warn: (...a: unknown[]) => logs2.push(a) } as unknown as FastifyBaseLogger);
  await noKey("whatsapp", "+919876543210", "555555");
  assert.equal(logs2.length, 1);
});
