import { parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js";
import { HttpError } from "../errors.ts";

export type Channel = "email" | "sms" | "whatsapp"; // sms and whatsapp both verify a phone number

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;


export function normalizeIdentifier(channel: Channel, raw: string, defaultCountry: CountryCode): string {
  if (channel === "email") {
    const email = raw.trim().toLowerCase();
    if (email.length <= 254 && EMAIL.test(email)) return email;
    throw new HttpError(400, "invalid_email", "Enter a valid email address.");
  }
  const phone = parsePhoneNumberFromString(raw.trim(), defaultCountry);
  if (phone?.isValid()) return phone.number;
  throw new HttpError(400, "invalid_phone", "Enter a valid phone number.");
}
