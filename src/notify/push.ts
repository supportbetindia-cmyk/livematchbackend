// Sends push notifications through Expo's push service (which talks to Apple and Google for us).
// https://docs.expo.dev/push-notifications/sending-notifications/
import type { Db } from "../db.ts";

export type PushMessage = { to: string; title: string; body: string; data?: Record<string, string> };
export type SendPush = (messages: PushMessage[]) => Promise<void>;

const ENDPOINT = "https://exp.host/--/api/v2/push/send";

// Real sender: batches of 100 (Expo's limit). Tokens Expo reports as no longer registered (app uninstalled,
// notifications revoked) are deleted so we stop sending to them.
// ponytail: tickets only; add a receipts check if delivery failures ever need tracking.
export function createExpoPush(db: Db, log: (msg: string) => void, accessToken?: string): SendPush {
  return async (messages) => {
    for (let i = 0; i < messages.length; i += 100) {
      const batch = messages.slice(i, i + 100);
      try {
        const res = await fetch(ENDPOINT, {
          method: "POST",
          headers: {
            accept: "application/json",
            "content-type": "application/json",
            ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
          },
          body: JSON.stringify(batch.map((m) => ({ ...m, sound: "default", priority: "high", channelId: "default" }))),
        });
        const body = (await res.json().catch(() => null)) as { data?: { status: string; details?: { error?: string } }[] } | null;
        if (!res.ok || !body?.data) {
          log(`push: Expo answered ${res.status}`);
          continue;
        }
        const gone = batch.filter((_, j) => body.data![j]?.details?.error === "DeviceNotRegistered").map((m) => m.to);
        if (gone.length) await db.query("DELETE FROM push_devices WHERE token = ANY($1)", [gone]);
      } catch (e) {
        log(`push: send failed: ${(e as Error).message}`);
      }
    }
  };
}

// Claims an alert key; true only the first time, so each alert goes out once.
export async function claim(db: Db, key: string) {
  const res = await db.query("INSERT INTO push_events (key) VALUES ($1) ON CONFLICT DO NOTHING", [key]);
  return res.rowCount === 1;
}
