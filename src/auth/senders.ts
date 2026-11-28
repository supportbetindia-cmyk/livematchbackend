import type { FastifyBaseLogger } from "fastify";
import { HttpError } from "../errors.ts";
import type { SendOtp } from "./otp.ts";

// WhatsApp delivery through CPXBOAT (developer API, key in the x-api-key header).
export type WhatsAppConfig = { apiKey: string; template: string; language: string; sender?: string };
const CPXBOAT_SEND = "https://www.cpxboat.com/developer-api/v1/whatsapp/campaigns/send";

// How codes reach people. WhatsApp codes go through CPXBOAT once it's configured. Everything else (and WhatsApp
// before that) is only written to the server log — fine for testing, never for real users.
export function createSender(log: FastifyBaseLogger, whatsapp?: WhatsAppConfig, fetchImpl: typeof fetch = fetch): SendOtp {
  return async (channel, to, code) => {
    if (channel === "whatsapp" && whatsapp) return sendWhatsApp(whatsapp, to, code, log, fetchImpl);
    log.warn({ channel, to, code }, "OTP not sent — console delivery is on");
  };
}

async function sendWhatsApp(cfg: WhatsAppConfig, to: string, code: string, log: FastifyBaseLogger, fetchImpl: typeof fetch) {
  const unavailable = () =>
    new HttpError(503, "otp_delivery_unavailable", "We couldn't send the code right now. Please try again in a few minutes.", 60);
  let res: Response;
  try {
    res = await fetchImpl(CPXBOAT_SEND, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": cfg.apiKey },
      body: JSON.stringify({
        phoneNumber: to.replace(/^\+/, ""), // CPXBOAT wants the country code without "+", e.g. 919876543210
        ...(cfg.sender && { senderPhoneNumber: cfg.sender }),
        // WhatsApp's template format. An Authentication template with a "Copy code" button takes the code twice:
        // in the message body and as the button's parameter.
        template: {
          name: cfg.template,
          language: { code: cfg.language },
          components: [
            { type: "body", parameters: [{ type: "text", text: code }] },
            { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: code }] },
          ],
        },
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (err) {
    log.error({ err }, "WhatsApp code not sent: CPXBOAT unreachable");
    throw unavailable();
  }
  if (res.ok) return;
  // CPXBOAT errors are { message } with a status: 402 wallet empty, 400 e.g. template not approved, 429 too many.
  const message = await res.json().then((body: { message?: string }) => body?.message, () => undefined);
  log.error(
    { status: res.status, message },
    res.status === 402 ? "WhatsApp code not sent: CPXBOAT wallet is empty — top it up" : "WhatsApp code not sent: CPXBOAT refused it",
  );
  throw unavailable();
}
