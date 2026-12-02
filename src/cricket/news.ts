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

export async function getRss(): Promise<NewsItem[]> {
  const feeds = await Promise.all(FEEDS.map(({ source, url }) => getFeed(source, url).catch(() => [])));
  return feeds.flat();
}
