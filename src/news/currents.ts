export type NewsLang = "en" | "hi";
export type NewsRow = { id: string; lang: NewsLang; title: string; excerpt: string | null; link: string; image: string | null; source: string; author: string | null; publishedAt: Date };

const ENDPOINT = "https://api.currentsapi.services/v2/search";
const PAGE_SIZE = "20"; // the free plan's maximum
const QUERY: Record<NewsLang, string> = { en: "cricket OR IPL", hi: "क्रिकेट OR आईपीएल" };

function webUrl(u: unknown) {
  try {
    const url = new URL(String(u));
    return /^https?:$/.test(url.protocol) ? url : null;
  } catch {
    return null;
  }
}
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

// One Currents item in our shape, or null if it has no id, title, link or date.
function toRow(item: Record<string, unknown>, lang: NewsLang): NewsRow | null {
  const id = text(item.id);
  const title = text(item.title);
  const url = webUrl(item.url);
  const publishedAt = new Date(String(item.published));
  if (!id || !title || !url || Number.isNaN(+publishedAt)) return null;
  return {
    id,
    lang,
    title,
    excerpt: text(item.description),
    link: url.href,
    image: webUrl(item.image)?.href.replace(/^http:/, "https:") ?? null,
    source: url.hostname.replace(/^www\./, ""), // source.name is a feed name such as "India Today | Latest Stories"
    author: text(item.author),
    publishedAt,
  };
}

// The latest cricket headlines in one language. Costs one request of the daily allowance (free plan: 250).
export async function fetchCurrents(apiKey: string, lang: NewsLang, fetchImpl: typeof fetch = fetch): Promise<NewsRow[]> {
  const res = await fetchImpl(`${ENDPOINT}?${new URLSearchParams({ language: lang, query: QUERY[lang], page_size: PAGE_SIZE })}`, {
    headers: { authorization: `Bearer ${apiKey}`, "user-agent": "news-client/1.0" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Currents (${lang}): ${res.status === 429 ? "daily limit reached" : `HTTP ${res.status}`}`);
  const body = (await res.json()) as { news?: unknown };
  if (!Array.isArray(body.news)) throw new Error(`Currents (${lang}): response has no news`);
  return body.news.flatMap((n) => toRow(n, lang) ?? []);
}
