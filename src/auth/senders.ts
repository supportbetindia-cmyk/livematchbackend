import type { FastifyBaseLogger } from "fastify";
import type { SendOtp } from "./otp.ts";

// How codes reach people. Until the email/SMS providers are added, codes are only written to the
// server log (OTP_DELIVERY=console) — never use that with real users.
export function createSender(log: FastifyBaseLogger): SendOtp {
  return async (channel, to, code) => {
    log.warn({ channel, to, code }, "OTP not sent — console delivery is on");
  };
}
