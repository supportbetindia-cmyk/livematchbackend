// Turns live-score changes and settled predictions into push alerts for the devices that asked for them:
// match started, wicket, and result for followed teams; prediction outcome for the user who picked.
import type { Match } from "../cricket/provider.ts";
import type { Db } from "../db.ts";
import type { Settled } from "../predictions/predictions.ts";
import { claim, type PushMessage, type SendPush } from "./push.ts";
import type { Prefs } from "./routes.ts";

type Lang = "en" | "hi";
const TEXT = {
  en: {
    started: (title: string) => `🏏 ${title} has started`,
    startedBody: "Tap to follow it live.",
    wicket: (score: string) => `WICKET! ${score}`,
    result: (title: string) => `Result: ${title}`,
    won: (points: number) => `✅ Your pick was right! +${points} points`,
    lost: "❌ Your pick didn't come off this time",
  },
  hi: {
    started: (title: string) => `🏏 ${title} शुरू हो गया`,
    startedBody: "लाइव देखने के लिए टैप करें।",
    wicket: (score: string) => `विकेट! ${score}`,
    result: (title: string) => `परिणाम: ${title}`,
    won: (points: number) => `✅ आपका अनुमान सही रहा! +${points} अंक`,
    lost: "❌ इस बार आपका अनुमान सही नहीं रहा",
  },
} satisfies Record<Lang, unknown>;

type Device = { token: string; lang: Lang };
type Seen = { started: boolean; ended: boolean; wickets: Record<string, number> };

const short = (m: Match, name: string) => m.teamInfo?.find((t) => t.name === name)?.shortname || name;
const title = (m: Match) => `${m.teams.map((n) => short(m, n)).join(" vs ")}${m.name.includes(", ") ? `, ${m.name.split(", ").slice(1).join(", ")}` : ""}`;
const url = (m: Pick<Match, "id">) => `/match/${m.id}`;

export function createNotifier(db: Db, send: SendPush, log: (msg: string) => void = () => {}) {
  // What we last saw per match in this process. A match seen for the first time is only recorded (no wicket
  // alerts for wickets that fell before we started watching); start/result alerts rely on push_events instead.
  const seen = new Map<string, Seen>();

  // Devices following either team that haven't turned this kind of alert off.
  async function followers(m: Match, kind: keyof Prefs): Promise<Device[]> {
    const teams = (m.teamInfo ?? []).map((t) => String(t.id)).filter(Boolean);
    if (!teams.length) return [];
    const { rows } = await db.query<Device>(
      `SELECT token, lang FROM push_devices WHERE teams && $1::text[] AND coalesce((prefs ->> $2)::boolean, true)`,
      [teams, kind],
    );
    return rows;
  }

  async function alert(key: string, m: Match, kind: keyof Prefs, make: (lang: Lang) => Omit<PushMessage, "to">) {
    if (!(await claim(db, key))) return 0; // claimed even with no followers, so late followers don't get stale alerts
    const devices = await followers(m, kind);
    if (!devices.length) return 0;
    await send(devices.map((d) => ({ to: d.token, ...make(d.lang), data: { url: url(m) } })));
    log(`push: ${key} -> ${devices.length} device(s)`);
    return devices.length;
  }

  // Called with every live poll.
  async function onLive(matches: Match[]) {
    for (const m of matches) {
      if (!m.matchStarted) continue;
      const wickets = Object.fromEntries((m.score ?? []).map((s) => [s.inning, s.w]));
      const before = seen.get(m.id);
      seen.set(m.id, { started: true, ended: m.matchEnded, wickets });
      try {
        if (!before && !m.matchEnded) await alert(`start:${m.id}`, m, "start", (l) => ({ title: TEXT[l].started(title(m)), body: TEXT[l].startedBody }));
        if (before && !m.matchEnded) {
          for (const s of m.score ?? []) {
            const was = before.wickets[s.inning] ?? 0;
            if (s.w > was && s.w <= 10) {
              const score = `${short(m, s.inning.split(" Inning")[0])} ${s.r}-${s.w} (${s.o})`;
              await alert(`wkt:${m.id}:${s.inning}:${s.w}`, m, "wickets", (l) => ({ title: TEXT[l].wicket(score), body: title(m) }));
            }
          }
        }
        if (m.matchEnded && !before?.ended && m.status) await alert(`end:${m.id}`, m, "results", (l) => ({ title: TEXT[l].result(title(m)), body: m.status }));
      } catch (e) {
        log(`push: ${m.id} failed: ${(e as Error).message}`);
      }
    }
    // Forget matches that are no longer in the live list.
    const ids = new Set(matches.map((m) => m.id));
    for (const id of seen.keys()) if (!ids.has(id)) seen.delete(id);
  }

  // Called with what settle() just decided. Void matches (correct = null) get no alert.
  async function onSettled(results: Settled[]) {
    for (const r of results) {
      if (r.correct === null) continue;
      const { rows } = await db.query<Device>(
        "SELECT token, lang FROM push_devices WHERE user_id = $1 AND coalesce((prefs ->> 'predictions')::boolean, true)",
        [r.user_id],
      );
      if (!rows.length || !(await claim(db, `pred:${r.user_id}:${r.match_id}`))) continue;
      await send(
        rows.map((d) => ({
          to: d.token,
          title: r.correct ? TEXT[d.lang].won(r.points) : TEXT[d.lang].lost,
          body: r.title ?? "",
          data: { url: url({ id: r.match_id }) },
        })),
      );
    }
  }

  return { onLive, onSettled, title };
}

export type Notifier = ReturnType<typeof createNotifier>;
