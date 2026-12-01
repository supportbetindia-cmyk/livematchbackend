import Parser from "rss-parser";
import { cached, LIFE } from "./cache.ts";

export type NewsItem = {
  title: string;
  link: string;
  date: string;
  excerpt?: string;
  image?: string;
  source: string;
  author?: string;
  ours?: boolean;
};
export type Article = { title: string; body?: unknown[]; publishedAt: string; image?: string; author?: string; excerpt?: string; metaTitle?: string; metaDescription?: string };

const FEEDS = [
  { source: "ESPNcricinfo", url: "https://www.espncricinfo.com/rss/content/story/feeds/0.xml" },
  { source: "BBC Sport", url: "https://feeds.bbci.co.uk/sport/cricket/rss.xml" },
];

function webUrl(u?: string) {
  try {
    return u && /^https?:$/.test(new URL(u).protocol) ? u : undefined;
  } catch {
    return undefined;
  }
}

type Media = { $?: { url?: string } };
const parser = new Parser<object, { media?: Media; thumb?: Media; cover?: string }>({
  customFields: { item: [["media:content", "media"], ["media:thumbnail", "thumb"], ["coverImages", "cover"]] },
});

const largerImage = (u?: string) => u?.replace(/^http:\/\//, "https://").replace(/(ichef\.bbci\.co\.uk\/ace\/standard\/)\d+\//, "$1976/");

function getFeed(source: string, url: string): Promise<NewsItem[]> {
  return cached(
    `feed:${url}`,
    async () => {

      const res = await fetch(url, { headers: { "user-agent": "Mozilla/5.0 LiveScore" }, signal: AbortSignal.timeout(5000) });
      if (!res.ok) throw new Error(`${source} feed: HTTP ${res.status}`);
      const feed = await parser.parseString(await res.text());
      return feed.items.flatMap((i) => {
        const link = webUrl(i.link);
        if (!link) return [];
        return [
          {
            title: i.title ?? "",
            link,
            date: i.isoDate ?? i.pubDate ?? "",
            excerpt: i.contentSnippet?.slice(0, 200),
            image: webUrl(largerImage(i.enclosure?.url ?? i.media?.$?.url ?? i.thumb?.$?.url ?? i.cover)),
            source,
          },
        ];
      });
    },
    LIFE.tenMinutes,
  );
}

async function getRss(): Promise<NewsItem[]> {
  const feeds = await Promise.all(FEEDS.map(({ source, url }) => getFeed(source, url).catch(() => [])));
  return feeds.flat();
}

const projectId = process.env.SANITY_PROJECT_ID;
const dataset = process.env.SANITY_DATASET ?? "production";

async function sanity<T>(query: string, params: Record<string, string>): Promise<T | null> {
  if (!projectId) return null;
  const qs = new URLSearchParams({ query });
  for (const [k, v] of Object.entries(params)) qs.set(`$${k}`, JSON.stringify(v));
  const res = await fetch(`https://${projectId}.api.sanity.io/v2025-01-01/data/query/${dataset}?${qs}`, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`Sanity: HTTP ${res.status}`);
  const body = await res.text();
  try {
    return (JSON.parse(body) as { result: T }).result;
  } catch {
    throw new Error("Sanity: empty or non-JSON response");
  }
}

const t = (field: string) => `coalesce(${field}[$lang], ${field}.en)`;

function getOurArticles(lang: string): Promise<NewsItem[]> {
  return cached(
    `articles:${lang}`,
    async () => {
      const rows = await sanity<{ title: string; slug: string; publishedAt: string; excerpt?: string; image?: string; author?: string }[]>(
        `*[_type == "article" && defined(slug.current)] | order(publishedAt desc)[0...30]{
          "title": ${t("title")}, "slug": slug.current, publishedAt, author,
          "excerpt": ${t("excerpt")}, "image": image.asset->url }`,
        { lang },
      );
      return (rows ?? []).map((r) => ({
        title: r.title,
        link: `/${lang}/news/${r.slug}`,
        date: r.publishedAt,
        excerpt: r.excerpt,
        image: r.image,
        source: process.env.SITE_NAME?.trim() || "LiveScore",
        author: r.author,
        ours: true,
      }));
    },
    LIFE.tenMinutes,
  );
}

export async function getNews(lang: string): Promise<NewsItem[]> {
  const [ours, rss] = await Promise.all([getOurArticles(lang).catch(() => []), getRss()]);
  return [...ours, ...rss].sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
}

export function getArticle(slug: string, lang: string) {
  return cached(
    `article:${lang}:${slug}`,
    () =>
      sanity<Article>(
        `*[_type == "article" && slug.current == $slug][0]{
          "title": ${t("title")}, "excerpt": ${t("excerpt")}, publishedAt, author, "image": image.asset->url,
          "metaTitle": coalesce(seo[$lang].title, seo.en.title), "metaDescription": coalesce(seo[$lang].description, seo.en.description),
          "body": ${t("body")}[]{ ..., _type == "image" => { "url": asset->url } } }`,
        { slug, lang },
      ),
    LIFE.tenMinutes,
  );
}
